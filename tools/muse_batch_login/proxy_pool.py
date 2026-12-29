#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
proxy_pool.py —— 从 Clash 订阅拉取节点，通过本地 verge-mihomo 启动多端口独立 HTTP 代理池。
不修改用户正在运行的 Clash Verge 主配置（7897 端口），使用独立临时目录和端口段（默认 19100+）。
"""
from __future__ import annotations

import concurrent.futures
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml
from curl_cffi import requests as cf_requests

DEFAULT_MIHOMO_CANDIDATES = [
    r"D:\Program Files\Clash Verge\verge-mihomo.exe",
    r"C:\Program Files\Clash Verge\verge-mihomo.exe",
    r"C:\Program Files (x86)\Clash Verge\verge-mihomo.exe",
]

# 默认排除不适合 Meta/Muse 登录的节点（香港、信息提示节点等）
EXCLUDE_NAME_RE = re.compile(
    r"(剩余流量|套餐到期|官网|网址|建议|禁止|群|频道|香港|HK\b|HKT|Hong\s*Kong)",
    re.I,
)


@dataclass
class ProxyNode:
    index: int
    name: str
    ptype: str
    server: str
    port: int
    local_port: int
    raw: dict[str, Any]
    exit_ip: str = ""
    latency_ms: int = -1
    healthy: bool = False

    @property
    def local_url(self) -> str:
        return f"http://127.0.0.1:{self.local_port}"

    @property
    def server_addr(self) -> str:
        return f"{self.server}:{self.port}"


def find_mihomo_exe(explicit: str | None = None) -> str:
    if explicit and Path(explicit).is_file():
        return explicit
    env_path = os.environ.get("MIHOMO_EXE", "").strip()
    if env_path and Path(env_path).is_file():
        return env_path
    for p in DEFAULT_MIHOMO_CANDIDATES:
        if Path(p).is_file():
            return p
    found = shutil.which("verge-mihomo") or shutil.which("mihomo")
    if found:
        return found
    raise FileNotFoundError(
        "未找到 verge-mihomo.exe，请通过 --mihomo 或环境变量 MIHOMO_EXE 指定路径"
    )


def fetch_subscription_proxies(
    sub_url: str,
    include_regex: str | None = None,
    exclude_regex: str | None = None,
    base_port: int = 19100,
    max_nodes: int = 60,
) -> list[ProxyNode]:
    req = urllib.request.Request(
        sub_url,
        headers={"User-Agent": "clash-verge/v2.0.0"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw_bytes = resp.read()
    data = yaml.safe_load(raw_bytes.decode("utf-8", errors="replace"))
    if not isinstance(data, dict) or not isinstance(data.get("proxies"), list):
        raise ValueError("订阅内容不是有效的 Clash YAML（缺少 proxies 列表）")

    inc_re = re.compile(include_regex, re.I) if include_regex else None
    exc_re = re.compile(exclude_regex, re.I) if exclude_regex else EXCLUDE_NAME_RE

    nodes: list[ProxyNode] = []
    for p in data["proxies"]:
        if not isinstance(p, dict):
            continue
        name = str(p.get("name") or "").strip()
        if not name or not p.get("server") or not p.get("port"):
            continue
        if exc_re and exc_re.search(name):
            continue
        if inc_re and not inc_re.search(name):
            continue
        idx = len(nodes)
        nodes.append(
            ProxyNode(
                index=idx,
                name=name,
                ptype=str(p.get("type") or ""),
                server=str(p.get("server") or ""),
                port=int(p.get("port") or 0),
                local_port=base_port + idx,
                raw=p,
            )
        )
        if len(nodes) >= max_nodes:
            break
    return nodes


def _wait_port(port: int, timeout_s: float = 10.0) -> bool:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.settimeout(0.3)
            if s.connect_ex(("127.0.0.1", port)) == 0:
                return True
        time.sleep(0.15)
    return False


class MihomoPoolManager:
    """管理独立 verge-mihomo 进程，把订阅里的每个节点暴露为独立的本地 HTTP 代理端口。"""

    def __init__(self, mihomo_exe: str, nodes: list[ProxyNode]):
        self.mihomo_exe = mihomo_exe
        self.nodes = nodes
        self._tmpdir: tempfile.TemporaryDirectory[str] | None = None
        self._proc: subprocess.Popen[bytes] | None = None

    def start(self) -> None:
        if not self.nodes:
            raise ValueError("没有可用的代理节点")
        self._tmpdir = tempfile.TemporaryDirectory(prefix="muse-mihomo-")
        tmp_path = Path(self._tmpdir.name)

        listeners = [
            {
                "name": f"in-{n.local_port}",
                "type": "http",
                "port": n.local_port,
                "listen": "127.0.0.1",
                "proxy": n.name,
            }
            for n in self.nodes
        ]
        cfg = {
            "log-level": "warning",
            "allow-lan": False,
            "ipv6": False,
            "mode": "direct",
            "dns": {
                "enable": True,
                "ipv6": False,
                "nameserver": ["223.5.5.5", "119.29.29.29"],
            },
            "proxies": [n.raw for n in self.nodes],
            "listeners": listeners,
        }
        cfg_file = tmp_path / "config.yaml"
        cfg_file.write_text(
            yaml.safe_dump(cfg, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )

        # 复制 GeoIP/ASN 数据库（如果用户 Clash Verge 目录里有，避免启动时外网下载）
        cv_dir = Path(os.environ.get("APPDATA", "")) / "io.github.clash-verge-rev.clash-verge-rev"
        for fn in ("Country.mmdb", "ASN.mmdb", "geoip.dat", "geosite.dat"):
            src = cv_dir / fn
            if src.is_file():
                try:
                    shutil.copy2(src, tmp_path / fn)
                except OSError:
                    pass

        log_fh = open(tmp_path / "mihomo.log", "wb")
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        self._proc = subprocess.Popen(
            [self.mihomo_exe, "-d", str(tmp_path), "-f", str(cfg_file)],
            stdout=log_fh,
            stderr=subprocess.STDOUT,
            creationflags=creationflags,
        )

        first_port = self.nodes[0].local_port
        if not _wait_port(first_port, timeout_s=12.0):
            self.stop()
            raise RuntimeError(f"verge-mihomo 启动超时，端口 {first_port} 未就绪")

    def check_health(self, max_workers: int = 12, timeout_s: float = 10.0) -> list[ProxyNode]:
        def _probe(node: ProxyNode) -> ProxyNode:
            t0 = time.time()
            proxies = {"http": node.local_url, "https": node.local_url}
            try:
                r = cf_requests.get(
                    "https://muse.ai/api/consent/status",
                    proxies=proxies,
                    impersonate="chrome131",
                    timeout=timeout_s,
                )
                if r.status_code == 200:
                    node.latency_ms = int((time.time() - t0) * 1000)
                    node.healthy = True
                    # 顺便获取出口 IP
                    try:
                        ip_r = cf_requests.get(
                            "https://api.ipify.org?format=json",
                            proxies=proxies,
                            impersonate="chrome131",
                            timeout=6.0,
                        )
                        if ip_r.status_code == 200:
                            node.exit_ip = str(ip_r.json().get("ip") or "")
                    except Exception:
                        pass
            except Exception:
                node.healthy = False
            return node

        with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as ex:
            list(ex.map(_probe, self.nodes))

        healthy = [n for n in self.nodes if n.healthy]
        healthy.sort(key=lambda x: x.latency_ms if x.latency_ms >= 0 else 999999)
        return healthy

    def stop(self) -> None:
        if self._proc is not None:
            try:
                self._proc.terminate()
                self._proc.wait(timeout=5)
            except Exception:
                try:
                    self._proc.kill()
                except Exception:
                    pass
            self._proc = None
        if self._tmpdir is not None:
            try:
                self._tmpdir.cleanup()
            except Exception:
                pass
            self._tmpdir = None

    def __enter__(self) -> "MihomoPoolManager":
        self.start()
        return self

    def __exit__(self, *args: Any) -> None:
        self.stop()

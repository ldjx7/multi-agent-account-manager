#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
batch_login.py —— Muse 网页版独立后台批量登录调度器。

功能：
  1. 从 Clash 订阅地址拉取节点，通过本地 verge-mihomo 启动多端口独立 HTTP 代理并自动测活。
  2. 读取待登录邮箱列表（CSV/TXT），支持断点续跑（跳过历史已成功账号）。
  3. 并发调用 muse_web_login + ulife_mail（API 或 IMAP）完成登录、跨站 bootstrap 与 /api/auth/check 校验。
  4. 失败自动换下一个健康代理节点重试（默认最多 2 次）。
  5. 落盘每个账号的 Cookie JSON（可直接导入 power-detect）、proxy_node/proxy_server/exit_ip 台账与失败列表。

默认 dry-run（只拉取节点并测活、打印计划）；加 --execute 才真正执行批量登录。
"""
from __future__ import annotations

import argparse
import concurrent.futures
import csv
import datetime as dt
import json
import os
import random
import sys
import threading
import time
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from muse_web_login import LoginResult, login_muse_account  # noqa: E402
from proxy_pool import (  # noqa: E402
    MihomoPoolManager,
    ProxyNode,
    fetch_subscription_proxies,
    find_mihomo_exe,
)
from ulife_mail import UlifeApiFetcher, UlifeImapFetcher  # noqa: E402

DEFAULT_SUB_URL = ""
DEFAULT_CSV = HERE / "emails.csv"
DEFAULT_OUT = HERE / "output"


def load_dotenv(path: Path) -> None:
    if not path.is_file():
        return
    for line in path.read_text("utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v


def load_emails(csv_path: Path) -> list[str]:
    emails: list[str] = []
    seen: set[str] = set()
    with open(csv_path, "r", encoding="utf-8-sig", newline="") as f:
        sample = f.read(2048)
        f.seek(0)
        if "," in sample:
            reader = csv.DictReader(f)
            if reader.fieldnames and "email" in [c.strip().lower() for c in reader.fieldnames]:
                col = next(c for c in reader.fieldnames if c.strip().lower() == "email")
                for row in reader:
                    em = str(row.get(col) or "").strip().lower()
                    if "@" in em and em not in seen:
                        seen.add(em)
                        emails.append(em)
                return emails
        for line in f:
            em = line.strip().split(",")[0].strip().lower()
            if "@" in em and em not in seen and em != "email":
                seen.add(em)
                emails.append(em)
    return emails


def load_done_emails(results_jsonl: Path) -> set[str]:
    done: set[str] = set()
    if not results_jsonl.is_file():
        return done
    for line in results_jsonl.read_text("utf-8", errors="replace").splitlines():
        if not line.strip():
            continue
        try:
            obj = json.loads(line)
            if obj.get("ok") is True and obj.get("email"):
                done.add(str(obj["email"]).strip().lower())
        except Exception:
            pass
    return done


def build_mail_fetcher(args: argparse.Namespace) -> Any:
    mode = args.mail_mode
    api_email = os.environ.get("ULIFE_API_EMAIL", "").strip()
    api_pass = os.environ.get("ULIFE_API_PASSWORD", "").strip()
    api_tok = os.environ.get("ULIFE_API_TOKEN", "").strip()
    imap_pass = os.environ.get("ULIFE_IMAP_MASTER_PASS", "").strip()
    ssh_host = args.ssh_host.strip()

    if mode == "auto":
        if api_tok or (api_email and api_pass) or ssh_host:
            mode = "api"
        elif imap_pass:
            mode = "imap"
        else:
            raise RuntimeError("缺少取码配置")

    if mode == "api":
        return UlifeApiFetcher(
            base_url=os.environ.get("ULIFE_API_BASE", "https://blog.ulife.vip/api"),
            admin_email=api_email,
            admin_password=api_pass,
            token=api_tok,
            ssh_host=ssh_host,
        )
    return UlifeImapFetcher(
        host=os.environ.get("ULIFE_IMAP_HOST", "mail.ulife.vip"),
        port=int(os.environ.get("ULIFE_IMAP_PORT", "993")),
        master_password=imap_pass,
    )


def main(argv: list[str] | None = None) -> int:
    load_dotenv(HERE / ".env")

    ap = argparse.ArgumentParser(description="Muse 网页版独立后台批量登录工具")
    ap.add_argument("--csv", default=str(DEFAULT_CSV), help="待登录邮箱列表 CSV/TXT")
    ap.add_argument("--sub-url", default=os.environ.get("CLASH_SUB_URL", DEFAULT_SUB_URL), help="Clash 订阅地址")
    ap.add_argument("--include-nodes", default=None, help="只保留名称匹配此正则的节点（例如 日本|新加坡）")
    ap.add_argument("--exclude-nodes", default=None, help="排除名称匹配此正则的节点")
    ap.add_argument("--mihomo", default=None, help="verge-mihomo.exe 路径")
    ap.add_argument("--base-port", type=int, default=19100, help="本地代理起始端口（避免与 7897 冲突）")
    ap.add_argument("--max-nodes", type=int, default=55, help="最多加载的节点数")
    ap.add_argument("--mail-mode", choices=["auto", "api", "imap"], default="auto", help="ulife 取码方式")
    ap.add_argument("--ssh-host", default=os.environ.get("ULIFE_SSH_HOST", "oracle-osaka"), help="用于自动换取 ulife API token 的 SSH 主机别名")
    ap.add_argument("--concurrency", type=int, default=5, help="并发数（建议 <= 健康节点数）")
    ap.add_argument("--limit", type=int, default=0, help="最多处理多少个未登录邮箱（0=全部）")
    ap.add_argument("--max-attempts", type=int, default=2, help="单账号失败换节点最大重试次数")
    ap.add_argument("--otp-timeout", type=float, default=50.0, help="等待邮箱验证码超时秒数")
    ap.add_argument("--out-dir", default=str(DEFAULT_OUT), help="输出目录")
    ap.add_argument("--execute", action="store_true", help="真正执行批量登录（不加则只做节点测活与计划预览）")
    args = ap.parse_args(argv)

    if not args.sub_url.strip():
        print("[错误] 请通过 --sub-url 或环境变量 CLASH_SUB_URL 指定 Clash 订阅地址")
        return 1

    csv_path = Path(args.csv)
    if not csv_path.is_file():
        print(f"[错误] 找不到邮箱列表文件: {csv_path}")
        return 1

    all_emails = load_emails(csv_path)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    cookies_dir = out_dir / "cookies"
    cookies_dir.mkdir(parents=True, exist_ok=True)
    results_jsonl = out_dir / "results.jsonl"

    done_set = load_done_emails(results_jsonl)
    pending = [e for e in all_emails if e not in done_set]
    if args.limit > 0:
        pending = pending[: args.limit]

    print(f"[计划] 总邮箱={len(all_emails)}，已完成={len(done_set)}，本次待跑={len(pending)}")
    if not pending:
        print("[完成] 没有待处理邮箱。")
        return 0

    mihomo_exe = find_mihomo_exe(args.mihomo)
    print(f"[代理] 内核={mihomo_exe}")
    print(f"[代理] 正在拉取订阅节点...")
    nodes = fetch_subscription_proxies(
        args.sub_url,
        include_regex=args.include_nodes,
        exclude_regex=args.exclude_nodes,
        base_port=args.base_port,
        max_nodes=args.max_nodes,
    )
    print(f"[代理] 过滤后节点数={len(nodes)}，准备启动独立 mihomo 进程测活...")

    with MihomoPoolManager(mihomo_exe, nodes) as pool:
        healthy = pool.check_health(max_workers=12, timeout_s=10.0)
        print(f"[代理] 测活完成：可用节点 {len(healthy)}/{len(nodes)}")
        for n in healthy[:10]:
            print(f"       - {n.local_url} | {n.latency_ms}ms | {n.exit_ip or '?'} | {n.name} ({n.server_addr})")
        if len(healthy) > 10:
            print(f"       ... 其余 {len(healthy) - 10} 个健康节点已省略")

        if not healthy:
            print("[错误] 没有可用代理节点能连通 muse.ai，请检查订阅或网络。")
            return 2

        if not args.execute:
            print("\n[Dry-Run] 未传 --execute，仅完成节点测活与计划预览。加上 --execute 即可开始批量登录。")
            return 0

        mail_fetcher = build_mail_fetcher(args)
        write_lock = threading.Lock()
        node_idx_lock = threading.Lock()
        rr_counter = [0]
        stats = {"ok": 0, "fail": 0}

        def pick_node(exclude_ports: set[int]) -> ProxyNode:
            with node_idx_lock:
                for _ in range(len(healthy)):
                    cand = healthy[rr_counter[0] % len(healthy)]
                    rr_counter[0] += 1
                    if cand.local_port not in exclude_ports:
                        return cand
                return healthy[rr_counter[0] % len(healthy)]

        def process_one(idx: int, email_addr: str) -> LoginResult:
            used_ports: set[int] = set()
            last_res: LoginResult | None = None
            for attempt in range(1, args.max_attempts + 1):
                node = pick_node(used_ports)
                used_ports.add(node.local_port)
                # 轻微错峰抖动，避免瞬时同秒请求
                time.sleep(random.uniform(0.2, 1.0))
                res = login_muse_account(
                    email=email_addr,
                    mail_fetcher=mail_fetcher,
                    proxy_local_url=node.local_url,
                    proxy_node=node.name,
                    proxy_server=node.server_addr,
                    exit_ip=node.exit_ip,
                    otp_timeout_s=args.otp_timeout,
                )
                last_res = res
                if res.ok or res.status in ("needs_completion", "two_factor", "admission_invalidated"):
                    break
            assert last_res is not None

            cookie_file_rel = ""
            if last_res.ok and last_res.cookies:
                cf = cookies_dir / f"{email_addr}.json"
                cf.write_text(json.dumps(last_res.cookies, ensure_ascii=False, indent=2), encoding="utf-8")
                cookie_file_rel = str(cf.relative_to(out_dir))

            record = {
                "email": last_res.email,
                "ok": last_res.ok,
                "status": last_res.status,
                "detail": last_res.detail,
                "proxy_node": last_res.proxy_node,
                "proxy_server": last_res.proxy_server,
                "proxy_local_url": last_res.proxy_local_url,
                "exit_ip": last_res.exit_ip,
                "browser_profile": last_res.browser_profile,
                "cookies_file": cookie_file_rel,
                "elapsed_s": last_res.elapsed_s,
                "timestamp": dt.datetime.now().isoformat(timespec="seconds"),
            }
            with write_lock:
                with open(results_jsonl, "a", encoding="utf-8") as f:
                    f.write(json.dumps(record, ensure_ascii=False) + "\n")
                if last_res.ok:
                    stats["ok"] += 1
                else:
                    stats["fail"] += 1
                tag = "OK" if last_res.ok else f"FAIL:{last_res.status}"
                print(
                    f"[{idx + 1}/{len(pending)}] {email_addr} -> {tag} "
                    f"| 节点={last_res.proxy_node} ({last_res.exit_ip}) | {last_res.elapsed_s}s"
                )
            return last_res

        workers = max(1, min(args.concurrency, len(healthy)))
        print(f"\n[执行] 开始批量登录：待跑={len(pending)}，并发={workers}，单号最多尝试={args.max_attempts} 次")
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
            futs = [ex.submit(process_one, i, em) for i, em in enumerate(pending)]
            for fut in concurrent.futures.as_completed(futs):
                fut.result()

    # 汇总生成 summary.csv 和 failed_emails.csv
    _write_summaries(results_jsonl, out_dir)
    print(f"\n[完成] 本次成功={stats['ok']}，失败={stats['fail']}。结果目录：{out_dir}")
    return 0


def _write_summaries(results_jsonl: Path, out_dir: Path) -> None:
    latest: dict[str, dict[str, Any]] = {}
    if results_jsonl.is_file():
        for line in results_jsonl.read_text("utf-8", errors="replace").splitlines():
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
                em = str(obj.get("email") or "").lower()
                if em:
                    latest[em] = obj
            except Exception:
                pass

    summary_csv = out_dir / "summary.csv"
    failed_csv = out_dir / "failed_emails.csv"
    fields = [
        "email", "ok", "status", "detail",
        "proxy_node", "proxy_server", "exit_ip", "proxy_local_url",
        "browser_profile", "cookies_file", "elapsed_s", "timestamp",
    ]
    with open(summary_csv, "w", encoding="utf-8-sig", newline="") as f_all, \
         open(failed_csv, "w", encoding="utf-8-sig", newline="") as f_fail:
        w_all = csv.DictWriter(f_all, fieldnames=fields)
        w_fail = csv.DictWriter(f_fail, fieldnames=fields)
        w_all.writeheader()
        w_fail.writeheader()
        for em in sorted(latest):
            row = {k: latest[em].get(k, "") for k in fields}
            w_all.writerow(row)
            if not latest[em].get("ok"):
                w_fail.writerow(row)


if __name__ == "__main__":
    sys.exit(main())

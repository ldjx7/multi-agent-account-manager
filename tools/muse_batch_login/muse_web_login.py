#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
muse_web_login.py —— muse.ai 网页版纯协议单账号登录器。
流程（基于 https://muse.ai/ 实测探测）：
  1. GET  https://muse.ai/api/consent/status
  2. POST https://muse.ai/api/auth/native/restart          -> csrf_token
  3. POST https://muse.ai/api/auth/native/send-otp         -> 发送 6 位邮箱验证码
  4. 轮询 ulife.vip 取码器拿到 6 位验证码
  5. POST https://muse.ai/api/auth/native/confirm-otp      -> 拿 auth_meta_session.frl_access_token
  6. POST https://auth.meta.com/hatch/session/bootstrap/   -> 跨站建会话并回跳 muse.ai
  7. POST https://muse.ai/api/auth/check                   -> 校验 {"ok": true}
  8. 导出 Cookie（JSON 格式，直接兼容 power-detect 客户端 import_account_cookies）
"""
from __future__ import annotations

import json
import random
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from curl_cffi import requests as cf_requests

MUSE_ORIGIN = "https://muse.ai"
AUTH_META_BOOTSTRAP = "https://auth.meta.com/hatch/session/bootstrap/"

# 每账号独立轮换的真实浏览器 TLS + Header 画像
BROWSER_PROFILES = [
    {
        "impersonate": "chrome131",
        "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "sec_ch_ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        "platform": '"Windows"',
        "lang": "en-US,en;q=0.9",
        "region": "US",
    },
    {
        "impersonate": "chrome124",
        "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "sec_ch_ua": '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
        "platform": '"Windows"',
        "lang": "en-US,en;q=0.9",
        "region": "US",
    },
    {
        "impersonate": "chrome120",
        "ua": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "sec_ch_ua": '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
        "platform": '"macOS"',
        "lang": "en-US,en;q=0.9",
        "region": "US",
    },
    {
        "impersonate": "edge101",
        "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/101.0.4951.64 Safari/537.36 Edg/101.0.1210.53",
        "sec_ch_ua": '" Not A;Brand";v="99", "Chromium";v="101", "Microsoft Edge";v="101"',
        "platform": '"Windows"',
        "lang": "en-US,en;q=0.9",
        "region": "US",
    },
]


@dataclass
class LoginResult:
    email: str
    ok: bool
    status: str  # ok | otp_timeout | invalid_code | checkpoint | needs_completion | two_factor | auth_check_failed | error
    detail: str = ""
    proxy_node: str = ""
    proxy_server: str = ""
    proxy_local_url: str = ""
    exit_ip: str = ""
    browser_profile: str = ""
    cookies: list[dict[str, Any]] = field(default_factory=list)
    cookie_header: str = ""
    elapsed_s: float = 0.0


def _region_from_node_name(node_name: str, fallback: str = "US") -> str:
    if "日本" in node_name or "JP" in node_name.upper():
        return "JP"
    if "新加坡" in node_name or "SG" in node_name.upper():
        return "SG"
    if "台湾" in node_name or "TW" in node_name.upper():
        return "TW"
    if "美国" in node_name or "US" in node_name.upper():
        return "US"
    return fallback


def _export_session_cookies(sess: cf_requests.Session) -> tuple[list[dict[str, Any]], str]:
    """从 curl_cffi Session 提取标准 JSON Cookie 数组和 Cookie Header。"""
    cookies_out: list[dict[str, Any]] = []
    header_pairs: list[str] = []
    seen: set[tuple[str, str, str]] = set()

    jar = getattr(sess.cookies, "jar", sess.cookies)
    for c in jar:
        name = getattr(c, "name", None)
        value = getattr(c, "value", None)
        domain = getattr(c, "domain", None) or "muse.ai"
        path = getattr(c, "path", None) or "/"
        if not name or value is None:
            continue
        key = (domain, path, name)
        if key in seen:
            continue
        seen.add(key)
        expires = getattr(c, "expires", None)
        secure = bool(getattr(c, "secure", True))
        rest = getattr(c, "_rest", {}) or {}
        http_only = any(k.lower() == "httponly" for k in rest.keys())
        item: dict[str, Any] = {
            "name": name,
            "value": value,
            "domain": domain,
            "path": path,
            "secure": secure,
            "httpOnly": http_only,
        }
        if expires:
            item["expires"] = int(expires)
        cookies_out.append(item)
        if "muse.ai" in domain:
            header_pairs.append(f"{name}={value}")

    return cookies_out, "; ".join(header_pairs)


def login_muse_account(
    email: str,
    mail_fetcher: Any,
    proxy_local_url: str,
    proxy_node: str = "",
    proxy_server: str = "",
    exit_ip: str = "",
    otp_timeout_s: float = 50.0,
) -> LoginResult:
    t0 = time.time()
    prof = random.choice(BROWSER_PROFILES)
    waterfall_id = str(uuid.uuid4())
    region = _region_from_node_name(proxy_node, prof["region"])

    res = LoginResult(
        email=email,
        ok=False,
        status="error",
        proxy_node=proxy_node,
        proxy_server=proxy_server,
        proxy_local_url=proxy_local_url,
        exit_ip=exit_ip,
        browser_profile=prof["impersonate"],
    )

    proxies = {"http": proxy_local_url, "https": proxy_local_url} if proxy_local_url else None
    sess = cf_requests.Session(impersonate=prof["impersonate"], proxies=proxies)

    base_headers = {
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": prof["lang"],
        "Origin": MUSE_ORIGIN,
        "Referer": f"{MUSE_ORIGIN}/",
        "User-Agent": prof["ua"],
        "sec-ch-ua": prof["sec_ch_ua"],
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": prof["platform"],
        "sec-fetch-site": "same-origin",
        "sec-fetch-mode": "cors",
        "sec-fetch-dest": "empty",
    }

    try:
        # 1. 访问首页与 consent/status 预热基础 Cookie（datr, ig_did 等）
        sess.get(
            f"{MUSE_ORIGIN}/",
            headers={
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
                "Accept-Language": prof["lang"],
                "User-Agent": prof["ua"],
                "sec-ch-ua": prof["sec_ch_ua"],
                "sec-ch-ua-mobile": "?0",
                "sec-ch-ua-platform": prof["platform"],
                "sec-fetch-site": "none",
                "sec-fetch-mode": "navigate",
                "sec-fetch-user": "?1",
                "sec-fetch-dest": "document",
                "Upgrade-Insecure-Requests": "1",
            },
            timeout=20,
        )
        sess.get(f"{MUSE_ORIGIN}/api/consent/status", headers=base_headers, timeout=15)

        # 2. restart 获取 csrf_token
        restart_headers = {
            **base_headers,
            "Content-Type": "application/json",
            "X-Hatch-Waterfall-Id": waterfall_id,
        }
        r_restart = sess.post(
            f"{MUSE_ORIGIN}/api/auth/native/restart",
            headers=restart_headers,
            json={},
            timeout=20,
        )
        if r_restart.status_code not in (200, 201):
            res.status = f"restart_http_{r_restart.status_code}"
            res.detail = r_restart.text[:300]
            res.elapsed_s = round(time.time() - t0, 2)
            return res

        restart_json = r_restart.json()
        csrf_token = str(restart_json.get("csrf_token") or "")
        if not csrf_token:
            res.status = "missing_csrf"
            res.detail = r_restart.text[:300]
            res.elapsed_s = round(time.time() - t0, 2)
            return res

        native_headers = {
            **base_headers,
            "Content-Type": "application/json",
            "X-Hatch-CSRF-Token": csrf_token,
            "X-Hatch-Waterfall-Id": waterfall_id,
            "X-Hatch-Caa-Reg-Entry-Point": "login_home",
        }

        # 3. 发码前快照已有邮件 UID，随后 send-otp 发送邮箱验证码
        ignore_uids = mail_fetcher.snapshot_uids(email) if hasattr(mail_fetcher, "snapshot_uids") else set()
        sent_ts = time.time()
        r_otp = sess.post(
            f"{MUSE_ORIGIN}/api/auth/native/send-otp",
            headers=native_headers,
            json={"contact_point": email, "region": region},
            timeout=20,
        )
        if r_otp.status_code == 403:
            res.status = "checkpoint"
            res.detail = r_otp.text[:300]
            res.elapsed_s = round(time.time() - t0, 2)
            return res
        if r_otp.status_code not in (200, 201):
            res.status = f"send_otp_http_{r_otp.status_code}"
            res.detail = r_otp.text[:300]
            res.elapsed_s = round(time.time() - t0, 2)
            return res

        # 4. 轮询 ulife 邮箱拿 6 位验证码（严格排除发码前已存在的旧 UID）
        otp_code = mail_fetcher.wait_for_otp(
            email,
            sent_after_ts=sent_ts,
            timeout_s=otp_timeout_s,
            ignore_uids=ignore_uids,
        )
        if not otp_code:
            res.status = "otp_timeout"
            res.detail = f"{otp_timeout_s}s 内未收到验证码邮件"
            res.elapsed_s = round(time.time() - t0, 2)
            return res

        # 5. confirm-otp 提交验证码
        r_conf = sess.post(
            f"{MUSE_ORIGIN}/api/auth/native/confirm-otp",
            headers=native_headers,
            json={
                "otp_code": otp_code,
                "security_key_related_origins": False,
                "remember_device": True,
                "return_to": "/",
                "supports_muse_link_transparency": True,
            },
            timeout=20,
            allow_redirects=True,
        )
        if r_conf.status_code == 400:
            res.status = "invalid_code"
            res.detail = r_conf.text[:300]
            res.elapsed_s = round(time.time() - t0, 2)
            return res
        if r_conf.status_code == 403:
            res.status = "checkpoint"
            res.detail = r_conf.text[:300]
            res.elapsed_s = round(time.time() - t0, 2)
            return res
        if r_conf.status_code not in (200, 201):
            res.status = f"confirm_otp_http_{r_conf.status_code}"
            res.detail = r_conf.text[:300]
            res.elapsed_s = round(time.time() - t0, 2)
            return res

        conf_json: dict[str, Any] = {}
        try:
            conf_json = r_conf.json()
        except Exception:
            pass

        reg_state = str(conf_json.get("registration_state") or "")
        if reg_state in ("completion_required", "ntp_upsell"):
            res.status = "needs_completion"
            res.detail = f"账号处于未完成注册状态 ({reg_state})"
            res.elapsed_s = round(time.time() - t0, 2)
            return res
        if reg_state == "two_factor_required":
            res.status = "two_factor"
            res.detail = "账号开启了二次验证 (2FA)"
            res.elapsed_s = round(time.time() - t0, 2)
            return res

        # 6. 跨站 bootstrap 建会话
        auth_meta = conf_json.get("auth_meta_session") or {}
        frl_token = str(auth_meta.get("frl_access_token") or "")
        if frl_token:
            r_boot = sess.post(
                AUTH_META_BOOTSTRAP,
                headers={
                    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                    "Accept-Language": prof["lang"],
                    "Content-Type": "application/x-www-form-urlencoded",
                    "Origin": MUSE_ORIGIN,
                    "Referer": f"{MUSE_ORIGIN}/",
                    "User-Agent": prof["ua"],
                },
                data={"frl_access_token": frl_token},
                timeout=25,
                allow_redirects=True,
            )
            if r_boot.status_code >= 400:
                res.status = f"bootstrap_http_{r_boot.status_code}"
                res.detail = r_boot.text[:300]
                res.elapsed_s = round(time.time() - t0, 2)
                return res

        # 7. 最终校验 POST /api/auth/check
        r_chk = sess.post(
            f"{MUSE_ORIGIN}/api/auth/check",
            headers={**base_headers, "Content-Type": "application/json"},
            json={},
            timeout=15,
        )
        chk_ok = False
        chk_type = ""
        try:
            chk_json = r_chk.json()
            chk_ok = bool(chk_json.get("ok") is True)
            chk_type = str(chk_json.get("type") or "")
        except Exception:
            pass

        cookies_list, cookie_hdr = _export_session_cookies(sess)
        if not chk_ok or not cookie_hdr:
            res.status = "admission_invalidated" if chk_type == "hatchAdmissionInvalidated" else "auth_check_failed"
            res.detail = f"HTTP {r_chk.status_code}: {r_chk.text[:200]}"
            res.elapsed_s = round(time.time() - t0, 2)
            return res

        res.ok = True
        res.status = "ok"
        res.detail = "登录并校验通过"
        res.cookies = cookies_list
        res.cookie_header = cookie_hdr
        res.elapsed_s = round(time.time() - t0, 2)
        return res

    except Exception as e:
        res.status = "exception"
        res.detail = repr(e)[:300]
        res.elapsed_s = round(time.time() - t0, 2)
        return res
    finally:
        try:
            sess.close()
        except Exception:
            pass

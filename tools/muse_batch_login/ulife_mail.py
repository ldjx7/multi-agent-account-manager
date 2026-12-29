#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ulife_mail.py —— ulife.vip 自动取验证码模块。
支持两种方式（凭据均从环境变量或参数注入，绝不硬编码）：
  1. 博客后台 API（https://blog.ulife.vip/api）：ULIFE_API_EMAIL + ULIFE_API_PASSWORD（或 ULIFE_API_TOKEN）
  2. IMAP 主用户（mail.ulife.vip:993）：ULIFE_IMAP_MASTER_PASS
"""
from __future__ import annotations

import email as py_email
import imaplib
import json
import re
import subprocess
import threading
import time
import urllib.parse
from email.header import decode_header
from email.utils import parsedate_to_datetime
from typing import Any

import requests

# 优先匹配靠近验证码上下文的 6 位数字，回退任意独立 6 位数字
OTP_CONTEXT_RE = re.compile(
    r"(?:code|verification|security\s*code|otp|验证码|安全码)[^\d]{0,40}(\d{6})\b",
    re.I,
)
OTP_PLAIN_RE = re.compile(r"(?<!\d)(\d{6})(?!\d)")
MUSE_SENDER_RE = re.compile(r"(muse|meta|hatch|facebook|noreply|auth)", re.I)


def _extract_otp(text: str) -> str | None:
    if not text:
        return None
    m = OTP_CONTEXT_RE.search(text)
    if m:
        return m.group(1)
    # 过滤掉像年份或常见非验证码数字后取第一个 6 位数字
    for m in OTP_PLAIN_RE.finditer(text):
        code = m.group(1)
        if code.startswith("202") or code == "000000":
            continue
        return code
    return None


def _parse_mail_ts(date_str: str | None) -> float:
    if not date_str:
        return 0.0
    try:
        dt_obj = parsedate_to_datetime(date_str)
        return dt_obj.timestamp()
    except Exception:
        pass
    try:
        from datetime import datetime
        s = date_str.replace("Z", "+00:00")
        return datetime.fromisoformat(s).timestamp()
    except Exception:
        return 0.0


def _decode_mime_str(val: str | None) -> str:
    if not val:
        return ""
    parts = []
    for chunk, enc in decode_header(val):
        if isinstance(chunk, bytes):
            parts.append(chunk.decode(enc or "utf-8", errors="replace"))
        else:
            parts.append(str(chunk))
    return "".join(parts)


class UlifeApiFetcher:
    """通过 https://blog.ulife.vip/api 后台接口拉取收件并提取 6 位验证码。"""

    def __init__(
        self,
        base_url: str = "https://blog.ulife.vip/api",
        admin_email: str = "",
        admin_password: str = "",
        token: str = "",
        ssh_host: str = "oracle-osaka",
    ):
        self.base_url = base_url.rstrip("/")
        self.admin_email = admin_email
        self.admin_password = admin_password
        self._token = token
        self.ssh_host = ssh_host
        self._lock = threading.Lock()
        self._sess = requests.Session()
        # 访问自建邮局后台不走代理，直连最快
        self._sess.trust_env = False

    def _fetch_token_via_ssh(self) -> str:
        """通过本机 SSH 到 oracle-osaka 自动获取内存态 accessToken，无需手动配置密码。"""
        remote_py = (
            "import json, urllib.request\n"
            "env = {}\n"
            "for line in open('/home/ubuntu/projects/x-blog/.env', encoding='utf-8'):\n"
            "    s = line.strip()\n"
            "    if s and not s.startswith('#') and '=' in s:\n"
            "        k, v = s.split('=', 1)\n"
            "        env[k.strip()] = v.strip().strip('\"').strip(\"'\")\n"
            "body = json.dumps({'email': env['SEED_ADMIN_EMAIL'], 'password': env['SEED_ADMIN_PASSWORD']}).encode()\n"
            "req = urllib.request.Request('http://127.0.0.1:13100/api/auth/login', data=body, headers={'Content-Type':'application/json'})\n"
            "resp = json.loads(urllib.request.urlopen(req, timeout=10).read().decode())\n"
            "print(resp.get('accessToken') or resp.get('token') or '')\n"
        )
        p = subprocess.run(
            ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", self.ssh_host, "python3", "-"],
            input=remote_py,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=20,
        )
        if p.returncode != 0:
            raise RuntimeError(f"SSH 自动获取 ulife token 失败: {p.stderr.strip()[:200]}")
        tok = (p.stdout or "").strip().splitlines()[-1].strip() if (p.stdout or "").strip() else ""
        if not tok:
            raise RuntimeError("SSH 自动获取 ulife token 返回为空")
        return tok

    def _ensure_token(self, force_refresh: bool = False) -> str:
        with self._lock:
            if self._token and not force_refresh:
                return self._token
            if self.admin_email and self.admin_password:
                r = self._sess.post(
                    f"{self.base_url}/auth/login",
                    json={"email": self.admin_email, "password": self.admin_password},
                    timeout=15,
                )
                r.raise_for_status()
                tok = r.json().get("accessToken") or r.json().get("token") or ""
                if not tok:
                    raise RuntimeError(f"ulife API 登录未返回 accessToken: {r.text[:200]}")
                self._token = tok
                return self._token
            if self.ssh_host:
                self._token = self._fetch_token_via_ssh()
                return self._token
            raise RuntimeError("缺少 ULIFE_API_EMAIL / ULIFE_API_PASSWORD、ULIFE_API_TOKEN 或 SSH 主机配置")

    def _get_json(self, path: str) -> Any:
        tok = self._ensure_token()
        r = self._sess.get(
            f"{self.base_url}{path}",
            headers={"Authorization": f"Bearer {tok}"},
            timeout=15,
        )
        if r.status_code == 401 and ((self.admin_email and self.admin_password) or self.ssh_host):
            tok = self._ensure_token(force_refresh=True)
            r = self._sess.get(
                f"{self.base_url}{path}",
                headers={"Authorization": f"Bearer {tok}"},
                timeout=15,
            )
        r.raise_for_status()
        return r.json()

    def snapshot_uids(self, target_email: str) -> set[str]:
        """在发码前记录已有邮件 UID，避免重试时读到历史旧验证码。"""
        enc_email = urllib.parse.quote(target_email, safe="@")
        try:
            data = self._get_json(f"/mailboxes/{enc_email}/messages?page=1&pageSize=15")
            items = data.get("messages") or data.get("items") or data.get("data") or []
            if isinstance(data, list):
                items = data
            return {str(it.get("uid") or it.get("id") or "") for it in items if it.get("uid") or it.get("id")}
        except Exception:
            return set()

    def wait_for_otp(
        self,
        target_email: str,
        sent_after_ts: float,
        timeout_s: float = 50.0,
        poll_interval_s: float = 1.5,
        ignore_uids: set[str] | None = None,
    ) -> str | None:
        enc_email = urllib.parse.quote(target_email, safe="@")
        deadline = time.time() + timeout_s
        checked_uids: set[str] = set(ignore_uids or ())

        while time.time() < deadline:
            try:
                data = self._get_json(f"/mailboxes/{enc_email}/messages?page=1&pageSize=15")
                items = data.get("messages") or data.get("items") or data.get("data") or []
                if isinstance(data, list):
                    items = data
                for item in items:
                    uid = str(item.get("uid") or item.get("id") or "")
                    if not uid or uid in checked_uids:
                        continue
                    msg_ts = _parse_mail_ts(item.get("date") or item.get("createdAt"))
                    # 允许 15 秒服务器时钟偏差
                    if msg_ts > 0 and msg_ts < sent_after_ts - 15:
                        checked_uids.add(uid)
                        continue
                    subj = str(item.get("subject") or "")
                    frm = str(item.get("from") or "")
                    if not (MUSE_SENDER_RE.search(subj) or MUSE_SENDER_RE.search(frm) or not subj):
                        checked_uids.add(uid)
                        continue

                    # 先从主题找，找不到再拉取邮件正文
                    code = _extract_otp(subj)
                    if not code:
                        detail = self._get_json(f"/mailboxes/{enc_email}/messages/{uid}")
                        body_parts = [
                            str(detail.get("subject") or ""),
                            str(detail.get("text") or ""),
                            str(detail.get("textBody") or ""),
                            str(detail.get("html") or ""),
                            str(detail.get("htmlBody") or ""),
                            str(detail.get("body") or ""),
                        ]
                        # 剥离简单 HTML 标签再提码
                        joined = re.sub(r"<[^>]+>", " ", "\n".join(body_parts))
                        code = _extract_otp(joined)
                    checked_uids.add(uid)
                    if code:
                        return code
            except Exception:
                pass
            time.sleep(poll_interval_s)
        return None


class UlifeImapFetcher:
    """通过 mail.ulife.vip:993 IMAP 主用户（<email>*master）直连取码。"""

    def __init__(
        self,
        host: str = "mail.ulife.vip",
        port: int = 993,
        master_password: str = "",
    ):
        self.host = host
        self.port = port
        self.master_password = master_password

    def wait_for_otp(
        self,
        target_email: str,
        sent_after_ts: float,
        timeout_s: float = 50.0,
        poll_interval_s: float = 2.0,
        ignore_uids: set[str] | None = None,
    ) -> str | None:
        if not self.master_password:
            raise RuntimeError("缺少 ULIFE_IMAP_MASTER_PASS")
        deadline = time.time() + timeout_s
        seen_uids: set[bytes] = set()

        while time.time() < deadline:
            conn: imaplib.IMAP4_SSL | None = None
            try:
                conn = imaplib.IMAP4_SSL(self.host, self.port, timeout=12)
                conn.login(f"{target_email}*master", self.master_password)
                conn.select("INBOX", readonly=True)
                status, data = conn.search(None, "ALL")
                if status == "OK" and data and data[0]:
                    msg_ids = data[0].split()[-10:]  # 只看最近 10 封
                    for num in reversed(msg_ids):
                        if num in seen_uids:
                            continue
                        st2, msg_data = conn.fetch(num, "(RFC822)")
                        seen_uids.add(num)
                        if st2 != "OK" or not msg_data or not msg_data[0]:
                            continue
                        raw = msg_data[0][1]
                        if not isinstance(raw, bytes):
                            continue
                        msg = py_email.message_from_bytes(raw)
                        msg_ts = _parse_mail_ts(msg.get("Date"))
                        if msg_ts > 0 and msg_ts < sent_after_ts - 15:
                            continue
                        subj = _decode_mime_str(msg.get("Subject"))
                        frm = _decode_mime_str(msg.get("From"))
                        if not (MUSE_SENDER_RE.search(subj) or MUSE_SENDER_RE.search(frm)):
                            continue

                        texts = [subj]
                        if msg.is_multipart():
                            for part in msg.walk():
                                ctype = part.get_content_type()
                                if ctype in ("text/plain", "text/html"):
                                    payload = part.get_payload(decode=True)
                                    if payload:
                                        charset = part.get_content_charset() or "utf-8"
                                        texts.append(payload.decode(charset, errors="replace"))
                        else:
                            payload = msg.get_payload(decode=True)
                            if payload:
                                charset = msg.get_content_charset() or "utf-8"
                                texts.append(payload.decode(charset, errors="replace"))

                        joined = re.sub(r"<[^>]+>", " ", "\n".join(texts))
                        code = _extract_otp(joined)
                        if code:
                            return code
            except Exception:
                pass
            finally:
                if conn is not None:
                    try:
                        conn.logout()
                    except Exception:
                        pass
            time.sleep(poll_interval_s)
        return None

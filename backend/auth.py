"""Autenticação local por sessão HttpOnly e hashing PBKDF2 para o NEXO."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from . import db

COOKIE_NAME = "nexo_session"
PBKDF2_ITERATIONS = 200_000
SESSION_TTL_SECONDS = 7 * 24 * 60 * 60  # 7 dias

# Rate limiting simples em memória por chave (IP): lista de timestamps de falhas
_FAILED_LOGINS: dict[str, list[float]] = {}
MAX_FAILED_ATTEMPTS = 10
WINDOW_SECONDS = 300


def _hash_password(password: str, salt_hex: str) -> str:
    salt_bytes = bytes.fromhex(salt_hex)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_bytes, PBKDF2_ITERATIONS)
    return dk.hex()


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def validate_credentials_input(username: str, password: str) -> tuple[str, str]:
    user = (username or "").strip()
    pwd = password or ""
    if len(user) < 3 or len(user) > 64:
        raise ValueError("O usuário deve ter entre 3 e 64 caracteres.")
    if len(pwd) < 6 or len(pwd) > 128:
        raise ValueError("A senha deve ter entre 6 e 128 caracteres.")
    return user, pwd


def has_configured_users(db_path: Path | str = db.DEFAULT_DB_PATH) -> bool:
    with db.get_conn(db_path) as conn:
        cnt = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    return cnt > 0


def is_auth_required(db_path: Path | str = db.DEFAULT_DB_PATH, remote_mode: bool = False) -> bool:
    return remote_mode or has_configured_users(db_path)


def setup_user(
    username: str,
    password: str,
    db_path: Path | str = db.DEFAULT_DB_PATH,
    allow_replace: bool = False,
) -> dict[str, Any]:
    user, pwd = validate_credentials_input(username, password)
    salt_hex = secrets.token_hex(16)
    pwd_hash = _hash_password(pwd, salt_hex)
    ts = db.now_iso()

    with db.get_conn(db_path) as conn:
        existing = conn.execute("SELECT id, username FROM users ORDER BY id ASC LIMIT 1").fetchone()
        if existing and not allow_replace:
            raise PermissionError("Já existe um usuário configurado. Autentique-se para alterar a senha.")
        if existing:
            conn.execute(
                "UPDATE users SET username = ?, password_hash = ?, salt = ?, updated_at = ? WHERE id = ?",
                (user, pwd_hash, salt_hex, ts, existing["id"]),
            )
            uid = int(existing["id"])
        else:
            cur = conn.execute(
                """
                INSERT INTO users (username, password_hash, salt, role, created_at, updated_at)
                VALUES (?, ?, ?, 'consultor', ?, ?)
                """,
                (user, pwd_hash, salt_hex, ts, ts),
            )
            uid = int(cur.lastrowid)
    return {"id": uid, "username": user, "role": "consultor"}


def _check_rate_limit(rate_key: str) -> None:
    now = time.time()
    attempts = [t for t in _FAILED_LOGINS.get(rate_key, []) if now - t < WINDOW_SECONDS]
    _FAILED_LOGINS[rate_key] = attempts
    if len(attempts) >= MAX_FAILED_ATTEMPTS:
        raise PermissionError("Muitas tentativas de login falhas. Aguarde alguns minutos e tente novamente.")


def _record_failed_attempt(rate_key: str) -> None:
    now = time.time()
    attempts = [t for t in _FAILED_LOGINS.get(rate_key, []) if now - t < WINDOW_SECONDS]
    attempts.append(now)
    _FAILED_LOGINS[rate_key] = attempts


def _clear_failed_attempts(rate_key: str) -> None:
    _FAILED_LOGINS.pop(rate_key, None)


def authenticate_user(
    username: str,
    password: str,
    db_path: Path | str = db.DEFAULT_DB_PATH,
    rate_key: str = "local",
) -> dict[str, Any] | None:
    _check_rate_limit(rate_key)
    user_clean = (username or "").strip()
    pwd = password or ""
    if not user_clean or not pwd:
        _record_failed_attempt(rate_key)
        return None

    with db.get_conn(db_path) as conn:
        row = conn.execute(
            "SELECT id, username, password_hash, salt, role FROM users WHERE username = ?",
            (user_clean,),
        ).fetchone()

    if not row:
        _record_failed_attempt(rate_key)
        return None

    expected_hash = _hash_password(pwd, row["salt"])
    if not hmac.compare_digest(expected_hash, row["password_hash"]):
        _record_failed_attempt(rate_key)
        return None

    _clear_failed_attempts(rate_key)
    return {"id": int(row["id"]), "username": row["username"], "role": row["role"]}


def create_session(
    user_id: int,
    db_path: Path | str = db.DEFAULT_DB_PATH,
    user_agent: str = "",
) -> str:
    token = secrets.token_urlsafe(32)
    token_hash = _hash_token(token)
    now_dt = datetime.now()
    created_at = now_dt.strftime("%Y-%m-%dT%H:%M:%S")
    expires_at = (now_dt + timedelta(seconds=SESSION_TTL_SECONDS)).strftime("%Y-%m-%dT%H:%M:%S")

    with db.get_conn(db_path) as conn:
        conn.execute("DELETE FROM sessions WHERE expires_at < ?", (created_at,))
        conn.execute(
            """
            INSERT INTO sessions (token_hash, user_id, user_agent, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (token_hash, user_id, (user_agent or "")[:200], created_at, expires_at),
        )
    return token


def get_session_user(token: str | None, db_path: Path | str = db.DEFAULT_DB_PATH) -> dict[str, Any] | None:
    if not token:
        return None
    token_hash = _hash_token(token)
    now_str = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
    with db.get_conn(db_path) as conn:
        row = conn.execute(
            """
            SELECT u.id, u.username, u.role, s.expires_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ?
            """,
            (token_hash,),
        ).fetchone()
        if not row:
            return None
        if row["expires_at"] < now_str:
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
            return None
        return {"id": int(row["id"]), "username": row["username"], "role": row["role"]}


def revoke_session(token: str | None, db_path: Path | str = db.DEFAULT_DB_PATH) -> None:
    if not token:
        return
    token_hash = _hash_token(token)
    with db.get_conn(db_path) as conn:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))


def revoke_all_sessions(db_path: Path | str = db.DEFAULT_DB_PATH) -> int:
    with db.get_conn(db_path) as conn:
        cur = conn.execute("DELETE FROM sessions")
        return cur.rowcount


def parse_cookie_header(cookie_header: str | None, name: str = COOKIE_NAME) -> str | None:
    if not cookie_header:
        return None
    for part in cookie_header.split(";"):
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        if k.strip() == name:
            return v.strip()
    return None


def build_session_cookie(token: str, is_https: bool = False, max_age: int = SESSION_TTL_SECONDS) -> str:
    parts = [
        f"{COOKIE_NAME}={token}",
        "HttpOnly",
        "SameSite=Lax",
        "Path=/",
        f"Max-Age={max_age}",
    ]
    if is_https:
        parts.append("Secure")
    return "; ".join(parts)

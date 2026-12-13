"""Camada HTTP/REST e regras de negócio para o NEXO."""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta
from http import HTTPStatus
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from . import assistant_engine, auth, db, finance, reports

MAX_BODY_BYTES = 2 * 1024 * 1024  # 2 MB


class ApiError(Exception):
    def __init__(self, message: str, status: int = HTTPStatus.BAD_REQUEST) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


def _require_str(payload: dict[str, Any], key: str, label: str, max_len: int = 200) -> str:
    val = str(payload.get(key) or "").strip()
    if not val:
        raise ApiError(f"O campo '{label}' é obrigatório.")
    if len(val) > max_len:
        raise ApiError(f"O campo '{label}' excede {max_len} caracteres.")
    return val


def _optional_str(payload: dict[str, Any], key: str, default: str = "") -> str:
    val = payload.get(key)
    return str(val).strip() if val is not None else default


def _to_cents(value: Any, label: str, required: bool = False) -> int:
    if value is None or str(value).strip() == "":
        if required:
            raise ApiError(f"O campo '{label}' é obrigatório.")
        return 0
    try:
        num = float(str(value).replace(",", "."))
    except ValueError as exc:
        raise ApiError(f"Valor inválido em '{label}'.") from exc
    if num < 0:
        raise ApiError(f"O campo '{label}' não pode ser negativo.")
    return int(round(num * 100))


def _check_sensitive_patterns(text: str) -> None:
    """Bloqueio leve de boas práticas contra inserção de sequências de CPF/cartão se desejado;
    aqui mantemos validação de formato sem armazenar documentos."""
    if re.search(r"\b\d{3}\.\d{3}\.\d{3}-\d{2}\b", text or ""):
        raise ApiError(
            "Por conformidade com a LGPD, não registre número de CPF neste ambiente comercial."
        )


def _compute_notifications(conn: Any, settings: dict[str, str]) -> dict[str, Any]:
    now_cmp = datetime.now().strftime("%Y-%m-%dT%H:%M")
    today_prefix = datetime.now().strftime("%Y-%m-%d")
    stale_days = int(settings.get("stale_days_threshold", "5") or 5)

    overdue = [
        dict(r)
        for r in conn.execute(
            """
            SELECT f.id, f.client_id, COALESCE(c.name, 'Geral') AS client_name,
                   f.title, f.scheduled_at, f.priority
            FROM followups f
            LEFT JOIN clients c ON c.id = f.client_id
            WHERE f.completed = 0 AND f.scheduled_at < ?
            ORDER BY f.scheduled_at ASC
            """,
            (now_cmp,),
        ).fetchall()
    ]

    due_today = [
        dict(r)
        for r in conn.execute(
            """
            SELECT f.id, f.client_id, COALESCE(c.name, 'Geral') AS client_name,
                   f.title, f.scheduled_at, f.priority
            FROM followups f
            LEFT JOIN clients c ON c.id = f.client_id
            WHERE f.completed = 0 AND f.scheduled_at >= ? AND substr(f.scheduled_at, 1, 10) = ?
            ORDER BY f.scheduled_at ASC
            """,
            (now_cmp, today_prefix),
        ).fetchall()
    ]

    cutoff_date = (datetime.now() - timedelta(days=stale_days)).strftime("%Y-%m-%d")
    stale_clients = [
        dict(r)
        for r in conn.execute(
            """
            SELECT id, name, stage, product_interest, last_contact_at, created_at
            FROM clients
            WHERE opt_out = 0
              AND stage NOT IN ('Venda concluída', 'Perdido')
              AND substr(COALESCE(NULLIF(last_contact_at, ''), created_at), 1, 10) <= ?
            ORDER BY COALESCE(NULLIF(last_contact_at, ''), created_at) ASC
            """,
            (cutoff_date,),
        ).fetchall()
    ]

    return {
        "total_alerts": len(overdue) + len(due_today) + len(stale_clients),
        "overdue_followups": overdue,
        "today_followups": due_today,
        "stale_clients": stale_clients,
        "stale_days_threshold": stale_days,
    }


def _build_dashboard(conn: Any) -> dict[str, Any]:
    settings = db.get_settings(conn)
    notifications = _compute_notifications(conn, settings)

    clients = [dict(r) for r in conn.execute("SELECT * FROM clients").fetchall()]
    total_clients = len(clients)
    active_leads = sum(1 for c in clients if c["stage"] not in ("Venda concluída", "Perdido"))
    closed_clients = sum(1 for c in clients if c["stage"] == "Venda concluída")
    conversion_rate = round((closed_clients / total_clients) * 100, 1) if total_clients else 0.0

    proposals_count = conn.execute("SELECT COUNT(*) FROM proposals").fetchone()[0]
    official_proposals_count = conn.execute(
        "SELECT COUNT(*) FROM proposals WHERE record_type = 'Proposta oficial'"
    ).fetchone()[0]

    sales_rows = [dict(r) for r in conn.execute("SELECT * FROM sales ORDER BY sale_date DESC").fetchall()]
    total_sales_count = len(sales_rows)

    now = datetime.now()
    today_str = now.strftime("%Y-%m-%d")
    week_start = (now - timedelta(days=now.weekday())).strftime("%Y-%m-%d")
    month_prefix = now.strftime("%Y-%m")

    daily_prod_cents = sum(s["operation_cents"] for s in sales_rows if s["sale_date"] == today_str)
    weekly_prod_cents = sum(s["operation_cents"] for s in sales_rows if s["sale_date"] >= week_start)
    monthly_prod_cents = sum(s["operation_cents"] for s in sales_rows if s["sale_date"].startswith(month_prefix))
    monthly_sales_count = sum(1 for s in sales_rows if s["sale_date"].startswith(month_prefix))
    monthly_expected_comm = sum(s["expected_commission_cents"] for s in sales_rows if s["sale_date"].startswith(month_prefix))
    monthly_received_comm = sum(s["received_commission_cents"] for s in sales_rows if s["sale_date"].startswith(month_prefix))

    stage_counts = {s: 0 for s in db.STAGES}
    for c in clients:
        stage_counts[c["stage"]] = stage_counts.get(c["stage"], 0) + 1
    funnel = [{"stage": s, "count": stage_counts[s]} for s in db.STAGES]

    # Últimos 6 meses de vendas efetivamente concluídas (isolado de simulações)
    monthly_chart: list[dict[str, Any]] = []
    for back in range(5, -1, -1):
        ref = (now.replace(day=15) - timedelta(days=30 * back))
        ym = ref.strftime("%Y-%m")
        m_sales = [s for s in sales_rows if s["sale_date"].startswith(ym)]
        monthly_chart.append(
            {
                "month": ym,
                "label": ref.strftime("%m/%Y"),
                "count": len(m_sales),
                "operation_value": round(sum(s["operation_cents"] for s in m_sales) / 100.0, 2),
                "commission_value": round(sum(s["expected_commission_cents"] for s in m_sales) / 100.0, 2),
            }
        )

    recent_activities = [
        dict(r)
        for r in conn.execute(
            """
            SELECT i.id, i.client_id, COALESCE(c.name, 'Cliente') AS client_name,
                   i.channel, i.summary, i.occurred_at
            FROM interactions i
            LEFT JOIN clients c ON c.id = i.client_id
            ORDER BY i.occurred_at DESC, i.id DESC
            LIMIT 8
            """
        ).fetchall()
    ]

    need_return = [
        dict(r)
        for r in conn.execute(
            """
            SELECT id, name, phone, product_interest, stage, next_followup_at, last_contact_at, opt_out
            FROM clients
            WHERE opt_out = 0
              AND stage NOT IN ('Venda concluída', 'Perdido')
              AND (next_followup_at != '' OR last_contact_at != '')
            ORDER BY CASE WHEN next_followup_at = '' THEN '9999-12-31' ELSE next_followup_at END ASC
            LIMIT 8
            """
        ).fetchall()
    ]

    return {
        "kpis": {
            "total_clients": total_clients,
            "active_leads": active_leads,
            "proposals_count": proposals_count,
            "official_proposals_count": official_proposals_count,
            "sales_count": total_sales_count,
            "conversion_rate_pct": conversion_rate,
            "monthly_production": round(monthly_prod_cents / 100.0, 2),
            "monthly_sales_count": monthly_sales_count,
            "monthly_expected_commission": round(monthly_expected_comm / 100.0, 2),
            "monthly_received_commission": round(monthly_received_comm / 100.0, 2),
        },
        "goals": {
            "daily_goal": round(int(settings["daily_goal_cents"]) / 100.0, 2),
            "daily_actual": round(daily_prod_cents / 100.0, 2),
            "weekly_goal": round(int(settings["weekly_goal_cents"]) / 100.0, 2),
            "weekly_actual": round(weekly_prod_cents / 100.0, 2),
            "monthly_goal": round(int(settings["monthly_goal_cents"]) / 100.0, 2),
            "monthly_actual": round(monthly_prod_cents / 100.0, 2),
            "monthly_deals_goal": int(settings["monthly_deals_goal"]),
            "monthly_deals_actual": monthly_sales_count,
        },
        "funnel": funnel,
        "monthly_sales_chart": monthly_chart,
        "recent_activities": recent_activities,
        "clients_needing_return": need_return,
        "notifications": notifications,
    }


def dispatch(
    method: str,
    raw_path: str,
    body_bytes: bytes = b"",
    db_path: Path | str = db.DEFAULT_DB_PATH,
    headers: dict[str, str] | None = None,
    remote_mode: bool = False,
    is_https: bool = False,
    client_ip: str = "127.0.0.1",
) -> tuple[int, dict[str, str], bytes]:
    parsed = urlparse(raw_path)
    path = parsed.path.rstrip("/") or "/"
    query = parse_qs(parsed.query)
    req_headers = {str(k).lower(): str(v) for k, v in (headers or {}).items()}
    session_token = auth.parse_cookie_header(req_headers.get("cookie"))
    user_agent = req_headers.get("user-agent", "")

    def q1(name: str, default: str = "") -> str:
        vals = query.get(name)
        return vals[0].strip() if vals else default

    def json_resp(
        data: Any,
        status: int = HTTPStatus.OK,
        extra_headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str], bytes]:
        resp_headers = {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"}
        if extra_headers:
            resp_headers.update(extra_headers)
        return (
            int(status),
            resp_headers,
            json.dumps(data, ensure_ascii=False).encode("utf-8"),
        )

    def parse_json_body() -> dict[str, Any]:
        if len(body_bytes) > MAX_BODY_BYTES:
            raise ApiError("Payload excede o limite permitido (2 MB).", HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
        if not body_bytes:
            return {}
        try:
            data = json.loads(body_bytes.decode("utf-8"))
        except Exception as exc:
            raise ApiError("JSON inválido na requisição.") from exc
        if not isinstance(data, dict):
            raise ApiError("O corpo da requisição deve ser um objeto JSON.")
        return data

    try:
        # ROTAS PÚBLICAS DE SAÚDE E AUTENTICAÇÃO
        if method == "GET" and path == "/api/health":
            return json_resp({"status": "ok", "timestamp": db.now_iso(), "remote_mode": remote_mode, "is_https": is_https})

        if method == "GET" and path == "/api/auth/status":
            configured = auth.has_configured_users(db_path)
            required = remote_mode or configured
            session_user = auth.get_session_user(session_token, db_path) if configured else None
            return json_resp(
                {
                    "auth_required": required,
                    "auth_configured": configured,
                    "authenticated": bool(session_user) if required else True,
                    "username": session_user["username"] if session_user else None,
                    "remote_mode": remote_mode,
                    "is_https": is_https,
                }
            )

        if method == "POST" and path == "/api/auth/setup":
            data = parse_json_body()
            configured = auth.has_configured_users(db_path)
            session_user = auth.get_session_user(session_token, db_path) if configured else None
            if configured and not session_user:
                raise ApiError("Já existe senha configurada. Faça login antes de alterar.", HTTPStatus.UNAUTHORIZED)
            username = str(data.get("username") or "").strip()
            password = str(data.get("password") or "")
            if configured:
                current_password = str(data.get("current_password") or "")
                if not current_password:
                    raise ApiError("Informe sua senha atual para confirmar a alteração.", HTTPStatus.BAD_REQUEST)
                try:
                    verified = auth.authenticate_user(
                        session_user["username"],
                        current_password,
                        db_path=db_path,
                        rate_key=client_ip,
                    )
                except PermissionError as exc:
                    raise ApiError(str(exc), HTTPStatus.TOO_MANY_REQUESTS) from exc
                if not verified:
                    raise ApiError("Senha atual incorreta.", HTTPStatus.UNAUTHORIZED)
                if password == current_password:
                    raise ApiError("A nova senha deve ser diferente da senha atual.", HTTPStatus.BAD_REQUEST)
            try:
                user_info = auth.setup_user(username, password, db_path=db_path, allow_replace=bool(session_user))
            except PermissionError as exc:
                raise ApiError(str(exc), HTTPStatus.FORBIDDEN) from exc
            if configured:
                auth.revoke_all_sessions(db_path)
            new_token = auth.create_session(user_info["id"], db_path=db_path, user_agent=user_agent)
            cookie = auth.build_session_cookie(new_token, is_https=is_https)
            return json_resp(
                {"configured": True, "username": user_info["username"]},
                HTTPStatus.CREATED,
                {"Set-Cookie": cookie},
            )

        if method == "POST" and path == "/api/auth/login":
            data = parse_json_body()
            username = str(data.get("username") or "").strip()
            password = str(data.get("password") or "")
            try:
                user_info = auth.authenticate_user(username, password, db_path=db_path, rate_key=client_ip)
            except PermissionError as exc:
                raise ApiError(str(exc), HTTPStatus.TOO_MANY_REQUESTS) from exc
            if not user_info:
                raise ApiError("Usuário ou senha incorretos.", HTTPStatus.UNAUTHORIZED)
            new_token = auth.create_session(user_info["id"], db_path=db_path, user_agent=user_agent)
            cookie = auth.build_session_cookie(new_token, is_https=is_https)
            return json_resp(
                {"authenticated": True, "username": user_info["username"]},
                HTTPStatus.OK,
                {"Set-Cookie": cookie},
            )

        if method == "POST" and path == "/api/auth/logout":
            auth.revoke_session(session_token, db_path=db_path)
            clear_cookie = auth.build_session_cookie("", is_https=is_https, max_age=0)
            return json_resp({"authenticated": False}, HTTPStatus.OK, {"Set-Cookie": clear_cookie})

        # PROTEÇÃO GLOBAL DAS DEMAIS ROTAS /api/*
        auth_configured = auth.has_configured_users(db_path)
        auth_required = remote_mode or auth_configured
        current_user = auth.get_session_user(session_token, db_path) if auth_configured else None
        if auth_required and not current_user:
            return json_resp(
                {"error": "Autenticação necessária para acessar os dados.", "auth_required": True},
                HTTPStatus.UNAUTHORIZED,
            )

        if method == "POST" and path == "/api/auth/logout-all":
            removed = auth.revoke_all_sessions(db_path=db_path)
            clear_cookie = auth.build_session_cookie("", is_https=is_https, max_age=0)
            return json_resp({"revoked_sessions": removed}, HTTPStatus.OK, {"Set-Cookie": clear_cookie})

        # BOOTSTRAP & DASHBOARD
        if method == "GET" and path == "/api/bootstrap":
            with db.get_conn(db_path) as conn:
                settings = db.get_settings(conn)
                notif = _compute_notifications(conn, settings)
                demo_count = conn.execute("SELECT COUNT(*) FROM clients WHERE is_demo = 1").fetchone()[0]
                return json_resp(
                    {
                        "app_name": "NEXO",
                        "stages": db.STAGES,
                        "origins": db.ORIGINS,
                        "products": db.PRODUCTS,
                        "message_categories": db.MESSAGE_CATEGORIES,
                        "knowledge_categories": db.KNOWLEDGE_CATEGORIES,
                        "settings": settings,
                        "notifications": notif,
                        "has_demo_data": demo_count > 0,
                        "auth": {
                            "auth_required": auth_required,
                            "auth_configured": auth_configured,
                            "username": current_user["username"] if current_user else None,
                            "remote_mode": remote_mode,
                            "is_https": is_https,
                        },
                    }
                )

        if method == "GET" and path == "/api/dashboard":
            with db.get_conn(db_path) as conn:
                return json_resp(_build_dashboard(conn))

        # BUSCA GLOBAL
        if method == "GET" and path == "/api/search":
            term = q1("q")
            if len(term) < 2:
                return json_resp({"clients": [], "templates": [], "knowledge": [], "sales": []})
            like = f"%{term}%"
            with db.get_conn(db_path) as conn:
                clients = [
                    dict(r)
                    for r in conn.execute(
                        """
                        SELECT id, name, phone, product_interest, stage
                        FROM clients
                        WHERE name LIKE ? OR phone LIKE ? OR product_interest LIKE ? OR notes LIKE ?
                        ORDER BY updated_at DESC LIMIT 6
                        """,
                        (like, like, like, like),
                    ).fetchall()
                ]
                templates = [
                    dict(r)
                    for r in conn.execute(
                        """
                        SELECT id, category, title, tone
                        FROM message_templates
                        WHERE title LIKE ? OR category LIKE ? OR content LIKE ?
                        LIMIT 5
                        """,
                        (like, like, like),
                    ).fetchall()
                ]
                knowledge = [
                    dict(r)
                    for r in conn.execute(
                        """
                        SELECT id, category, title, verification_status
                        FROM knowledge_entries
                        WHERE title LIKE ? OR category LIKE ? OR summary LIKE ? OR content LIKE ?
                        LIMIT 5
                        """,
                        (like, like, like, like),
                    ).fetchall()
                ]
                sales = [
                    dict(r)
                    for r in conn.execute(
                        """
                        SELECT id, client_name, product, partner_bank, sale_date, operation_cents
                        FROM sales
                        WHERE client_name LIKE ? OR product LIKE ? OR partner_bank LIKE ?
                        LIMIT 5
                        """,
                        (like, like, like),
                    ).fetchall()
                ]
                return json_resp({"clients": clients, "templates": templates, "knowledge": knowledge, "sales": sales})

        # CLIENTS CRUD
        if path == "/api/clients":
            if method == "GET":
                search = q1("q")
                stage = q1("stage")
                origin = q1("origin")
                product = q1("product")
                stale_only = q1("stale") == "1"

                with db.get_conn(db_path) as conn:
                    settings = db.get_settings(conn)
                    stale_days = int(settings.get("stale_days_threshold", "5") or 5)
                    sql = """
                        SELECT c.*,
                               (SELECT COUNT(*) FROM interactions i WHERE i.client_id = c.id) AS interaction_count,
                               (SELECT COUNT(*) FROM proposals p WHERE p.client_id = c.id) AS proposal_count,
                               (SELECT COUNT(*) FROM followups f WHERE f.client_id = c.id AND f.completed = 0) AS pending_followups
                        FROM clients c
                        WHERE 1=1
                    """
                    params: list[Any] = []
                    if search:
                        like = f"%{search}%"
                        sql += " AND (c.name LIKE ? OR c.phone LIKE ? OR c.notes LIKE ? OR c.product_interest LIKE ?)"
                        params.extend([like, like, like, like])
                    if stage:
                        sql += " AND c.stage = ?"
                        params.append(stage)
                    if origin:
                        sql += " AND c.origin = ?"
                        params.append(origin)
                    if product:
                        sql += " AND c.product_interest = ?"
                        params.append(product)
                    sql += " ORDER BY c.updated_at DESC, c.id DESC"

                    rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
                    today_d = datetime.now().date()
                    enriched: list[dict[str, Any]] = []
                    for r in rows:
                        ref_str = (r["last_contact_at"] or r["created_at"] or "")[:10]
                        days_without = 0
                        if ref_str:
                            try:
                                days_without = max(0, (today_d - datetime.strptime(ref_str, "%Y-%m-%d").date()).days)
                            except ValueError:
                                days_without = 0
                        is_stale = (
                            not r.get("opt_out")
                            and r["stage"] not in ("Venda concluída", "Perdido")
                            and days_without >= stale_days
                        )
                        r["days_without_contact"] = days_without
                        r["is_stale"] = is_stale
                        if stale_only and not is_stale:
                            continue
                        enriched.append(r)
                    return json_resp({"clients": enriched, "stale_days_threshold": stale_days})

            if method == "POST":
                data = parse_json_body()
                name = _require_str(data, "name", "Nome / Identificação", 140)
                phone = _optional_str(data, "phone")
                origin = _optional_str(data, "origin", "WhatsApp") or "WhatsApp"
                product_interest = _optional_str(data, "product_interest", "Consignado") or "Consignado"
                stage = _optional_str(data, "stage", "Novo lead") or "Novo lead"
                if stage not in db.STAGES:
                    raise ApiError("Etapa de negociação inválida.")
                notes = _optional_str(data, "notes")
                _check_sensitive_patterns(notes)
                _check_sensitive_patterns(name)
                last_contact_at = _optional_str(data, "last_contact_at", db.now_iso())
                next_followup_at = _optional_str(data, "next_followup_at")
                loss_reason = _optional_str(data, "loss_reason")
                _check_sensitive_patterns(loss_reason)
                consent_basis = _optional_str(data, "consent_basis", "Contato solicitado") or "Contato solicitado"
                opt_out = 1 if data.get("opt_out") else 0
                ts = db.now_iso()
                opt_out_at = (_optional_str(data, "opt_out_at") or ts) if opt_out else ""
                is_demo = 1 if data.get("is_demo") else 0

                with db.get_conn(db_path) as conn:
                    cur = conn.execute(
                        """
                        INSERT INTO clients (
                            name, phone, origin, product_interest, stage, notes,
                            last_contact_at, next_followup_at, loss_reason,
                            consent_basis, opt_out, opt_out_at, stage_updated_at,
                            is_demo, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            name, phone, origin, product_interest, stage, notes,
                            last_contact_at, next_followup_at, loss_reason,
                            consent_basis, opt_out, opt_out_at, ts,
                            is_demo, ts, ts,
                        ),
                    )
                    cid = int(cur.lastrowid)
                    if next_followup_at:
                        conn.execute(
                            """
                            INSERT INTO followups (client_id, title, description, activity_type, scheduled_at, priority, completed, completed_at, created_at)
                            VALUES (?, ?, ?, 'Retorno WhatsApp', ?, 'Média', 0, '', ?)
                            """,
                            (cid, f"Retorno com {name}", f"Acompanhamento de {product_interest}", next_followup_at, ts),
                        )
                    client = dict(conn.execute("SELECT * FROM clients WHERE id = ?", (cid,)).fetchone())
                return json_resp({"client": client}, HTTPStatus.CREATED)

        m_client = re.fullmatch(r"/api/clients/(\d+)", path)
        if m_client:
            cid = int(m_client.group(1))
            if method == "GET":
                with db.get_conn(db_path) as conn:
                    row = conn.execute("SELECT * FROM clients WHERE id = ?", (cid,)).fetchone()
                    if not row:
                        raise ApiError("Cliente não encontrado.", HTTPStatus.NOT_FOUND)
                    interactions = [
                        dict(r)
                        for r in conn.execute(
                            "SELECT * FROM interactions WHERE client_id = ? ORDER BY occurred_at DESC, id DESC",
                            (cid,),
                        ).fetchall()
                    ]
                    proposals = [
                        dict(r)
                        for r in conn.execute(
                            "SELECT * FROM proposals WHERE client_id = ? ORDER BY created_at DESC, id DESC",
                            (cid,),
                        ).fetchall()
                    ]
                    followups = [
                        dict(r)
                        for r in conn.execute(
                            "SELECT * FROM followups WHERE client_id = ? ORDER BY completed ASC, scheduled_at ASC",
                            (cid,),
                        ).fetchall()
                    ]
                    return json_resp(
                        {
                            "client": dict(row),
                            "interactions": interactions,
                            "proposals": proposals,
                            "followups": followups,
                        }
                    )

            if method == "PUT":
                data = parse_json_body()
                with db.get_conn(db_path) as conn:
                    existing = conn.execute("SELECT * FROM clients WHERE id = ?", (cid,)).fetchone()
                    if not existing:
                        raise ApiError("Cliente não encontrado.", HTTPStatus.NOT_FOUND)
                    ex = dict(existing)
                    name = _require_str(data, "name", "Nome / Identificação", 140) if "name" in data else ex["name"]
                    phone = _optional_str(data, "phone", ex["phone"]) if "phone" in data else ex["phone"]
                    origin = _optional_str(data, "origin", ex["origin"]) if "origin" in data else ex["origin"]
                    product_interest = (
                        _optional_str(data, "product_interest", ex["product_interest"])
                        if "product_interest" in data
                        else ex["product_interest"]
                    )
                    stage = _optional_str(data, "stage", ex["stage"]) if "stage" in data else ex["stage"]
                    if stage not in db.STAGES:
                        raise ApiError("Etapa de negociação inválida.")
                    notes = _optional_str(data, "notes", ex["notes"]) if "notes" in data else ex["notes"]
                    _check_sensitive_patterns(notes)
                    last_contact_at = (
                        _optional_str(data, "last_contact_at", ex["last_contact_at"])
                        if "last_contact_at" in data
                        else ex["last_contact_at"]
                    )
                    next_followup_at = (
                        _optional_str(data, "next_followup_at", ex["next_followup_at"])
                        if "next_followup_at" in data
                        else ex["next_followup_at"]
                    )
                    loss_reason = (
                        _optional_str(data, "loss_reason", ex["loss_reason"])
                        if "loss_reason" in data
                        else ex["loss_reason"]
                    )
                    _check_sensitive_patterns(loss_reason)
                    consent_basis = (
                        _optional_str(data, "consent_basis", ex.get("consent_basis", "Contato solicitado"))
                        if "consent_basis" in data
                        else ex.get("consent_basis", "Contato solicitado")
                    ) or "Contato solicitado"
                    opt_out = (1 if data.get("opt_out") else 0) if "opt_out" in data else int(ex.get("opt_out", 0))
                    ts = db.now_iso()
                    if "opt_out" in data:
                        opt_out_at = (_optional_str(data, "opt_out_at") or ex.get("opt_out_at") or ts) if opt_out else ""
                    else:
                        opt_out_at = ex.get("opt_out_at", "")
                    stage_updated = ts if stage != ex["stage"] else ex["stage_updated_at"]

                    conn.execute(
                        """
                        UPDATE clients
                        SET name = ?, phone = ?, origin = ?, product_interest = ?, stage = ?,
                            notes = ?, last_contact_at = ?, next_followup_at = ?, loss_reason = ?,
                            consent_basis = ?, opt_out = ?, opt_out_at = ?,
                            stage_updated_at = ?, updated_at = ?
                        WHERE id = ?
                        """,
                        (
                            name, phone, origin, product_interest, stage, notes,
                            last_contact_at, next_followup_at, loss_reason,
                            consent_basis, opt_out, opt_out_at,
                            stage_updated, ts, cid,
                        ),
                    )
                    updated = dict(conn.execute("SELECT * FROM clients WHERE id = ?", (cid,)).fetchone())
                    return json_resp({"client": updated})

            if method == "DELETE":
                with db.get_conn(db_path) as conn:
                    conn.execute(
                        "UPDATE sales SET client_name = 'Titular excluído (LGPD)', notes = '' WHERE client_id = ?",
                        (cid,),
                    )
                    cur = conn.execute("DELETE FROM clients WHERE id = ?", (cid,))
                    if cur.rowcount == 0:
                        raise ApiError("Cliente não encontrado.", HTTPStatus.NOT_FOUND)
                    return json_resp({"deleted": True, "id": cid})

        m_client_export = re.fullmatch(r"/api/clients/(\d+)/export", path)
        if m_client_export and method == "GET":
            cid = int(m_client_export.group(1))
            with db.get_conn(db_path) as conn:
                row = conn.execute("SELECT * FROM clients WHERE id = ?", (cid,)).fetchone()
                if not row:
                    raise ApiError("Cliente não encontrado.", HTTPStatus.NOT_FOUND)
                interactions = [
                    dict(r)
                    for r in conn.execute("SELECT * FROM interactions WHERE client_id = ? ORDER BY occurred_at DESC", (cid,)).fetchall()
                ]
                proposals = [
                    dict(r)
                    for r in conn.execute("SELECT * FROM proposals WHERE client_id = ? ORDER BY created_at DESC", (cid,)).fetchall()
                ]
                followups = [
                    dict(r)
                    for r in conn.execute("SELECT * FROM followups WHERE client_id = ? ORDER BY scheduled_at ASC", (cid,)).fetchall()
                ]
                sales_linked = [
                    dict(r)
                    for r in conn.execute("SELECT * FROM sales WHERE client_id = ? ORDER BY sale_date DESC", (cid,)).fetchall()
                ]
                return json_resp(
                    {
                        "exported_at": db.now_iso(),
                        "lgpd_notice": "Portabilidade individual dos dados do titular (Art. 18, II e V da Lei nº 13.709/2018).",
                        "client": dict(row),
                        "interactions": interactions,
                        "proposals": proposals,
                        "followups": followups,
                        "sales": sales_linked,
                    }
                )

        m_stage = re.fullmatch(r"/api/clients/(\d+)/stage", path)
        if m_stage and method == "PATCH":
            cid = int(m_stage.group(1))
            data = parse_json_body()
            stage = _require_str(data, "stage", "Etapa")
            if stage not in db.STAGES:
                raise ApiError("Etapa inválida.")
            loss_reason = _optional_str(data, "loss_reason")
            ts = db.now_iso()
            with db.get_conn(db_path) as conn:
                existing = conn.execute("SELECT * FROM clients WHERE id = ?", (cid,)).fetchone()
                if not existing:
                    raise ApiError("Cliente não encontrado.", HTTPStatus.NOT_FOUND)
                conn.execute(
                    """
                    UPDATE clients
                    SET stage = ?, loss_reason = CASE WHEN ? != '' THEN ? ELSE loss_reason END,
                        stage_updated_at = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (stage, loss_reason, loss_reason, ts, ts, cid),
                )
                updated = dict(conn.execute("SELECT * FROM clients WHERE id = ?", (cid,)).fetchone())
                return json_resp({"client": updated})

        # INTERAÇÕES
        m_int = re.fullmatch(r"/api/clients/(\d+)/interactions", path)
        if m_int:
            cid = int(m_int.group(1))
            if method == "GET":
                with db.get_conn(db_path) as conn:
                    rows = [
                        dict(r)
                        for r in conn.execute(
                            "SELECT * FROM interactions WHERE client_id = ? ORDER BY occurred_at DESC, id DESC",
                            (cid,),
                        ).fetchall()
                    ]
                    return json_resp({"interactions": rows})
            if method == "POST":
                data = parse_json_body()
                channel = _optional_str(data, "channel", "WhatsApp") or "WhatsApp"
                summary = _require_str(data, "summary", "Resumo do atendimento", 2000)
                _check_sensitive_patterns(summary)
                occurred_at = _optional_str(data, "occurred_at", db.now_iso())
                ts = db.now_iso()
                with db.get_conn(db_path) as conn:
                    exists = conn.execute("SELECT id FROM clients WHERE id = ?", (cid,)).fetchone()
                    if not exists:
                        raise ApiError("Cliente não encontrado.", HTTPStatus.NOT_FOUND)
                    cur = conn.execute(
                        "INSERT INTO interactions (client_id, channel, summary, occurred_at, created_at) VALUES (?, ?, ?, ?, ?)",
                        (cid, channel, summary, occurred_at, ts),
                    )
                    conn.execute(
                        "UPDATE clients SET last_contact_at = ?, updated_at = ? WHERE id = ?",
                        (occurred_at, ts, cid),
                    )
                    item = dict(conn.execute("SELECT * FROM interactions WHERE id = ?", (cur.lastrowid,)).fetchone())
                return json_resp({"interaction": item}, HTTPStatus.CREATED)

        m_int_del = re.fullmatch(r"/api/interactions/(\d+)", path)
        if m_int_del and method == "DELETE":
            iid = int(m_int_del.group(1))
            with db.get_conn(db_path) as conn:
                cur = conn.execute("DELETE FROM interactions WHERE id = ?", (iid,))
                if cur.rowcount == 0:
                    raise ApiError("Interação não encontrada.", HTTPStatus.NOT_FOUND)
                return json_resp({"deleted": True})

        # SIMULADOR FINANCEIRO
        if path == "/api/simulator/calculate" and method == "POST":
            data = parse_json_body()
            try:
                res = finance.simulate_loan(
                    requested_value=data.get("requested_value"),
                    financed_value=data.get("financed_value"),
                    monthly_rate_pct=data.get("monthly_rate_pct"),
                    term_months=data.get("term_months"),
                    cet_monthly_pct=data.get("cet_monthly_pct"),
                    cet_annual_pct=data.get("cet_annual_pct"),
                    include_schedule=bool(data.get("include_schedule", True)),
                )
            except ValueError as exc:
                raise ApiError(str(exc)) from exc
            return json_resp(res)

        if path == "/api/simulator/compare" and method == "POST":
            data = parse_json_body()
            try:
                res = finance.compare_proposals(data.get("scenarios") or [])
            except ValueError as exc:
                raise ApiError(str(exc)) from exc
            return json_resp(res)

        if path == "/api/simulator/portability" and method == "POST":
            data = parse_json_body()
            try:
                res = finance.analyze_portability(
                    current_balance=data.get("current_balance"),
                    current_installment=data.get("current_installment"),
                    remaining_months=data.get("remaining_months"),
                    new_monthly_rate_pct=data.get("new_monthly_rate_pct"),
                    new_term_months=data.get("new_term_months"),
                    extra_cash=data.get("extra_cash", 0),
                )
            except ValueError as exc:
                raise ApiError(str(exc)) from exc
            return json_resp(res)

        # PROPOSTAS & SIMULAÇÕES SALVAS
        if path == "/api/proposals":
            if method == "GET":
                cid_filter = q1("client_id")
                with db.get_conn(db_path) as conn:
                    sql = """
                        SELECT p.*, COALESCE(c.name, 'Sem cliente vinculado') AS client_name
                        FROM proposals p
                        LEFT JOIN clients c ON c.id = p.client_id
                    """
                    params = []
                    if cid_filter:
                        sql += " WHERE p.client_id = ?"
                        params.append(int(cid_filter))
                    sql += " ORDER BY p.created_at DESC, p.id DESC"
                    rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
                    return json_resp({"proposals": rows})

            if method == "POST":
                data = parse_json_body()
                record_type = _optional_str(data, "record_type", "Simulação")
                if record_type not in ("Simulação", "Proposta oficial"):
                    raise ApiError("Tipo de registro deve ser 'Simulação' ou 'Proposta oficial'.")
                label = _require_str(data, "label", "Identificação da simulação/proposta", 160)
                product = _optional_str(data, "product", "Consignado")
                partner_bank = _optional_str(data, "partner_bank")
                client_id = int(data["client_id"]) if data.get("client_id") else None
                requested_cents = _to_cents(data.get("requested_value"), "Valor solicitado", required=True)
                financed_cents = _to_cents(data.get("financed_value") or data.get("requested_value"), "Valor financiado")
                monthly_rate = float(str(data.get("monthly_rate_pct") or 0).replace(",", "."))
                term_months = int(data.get("term_months") or 1)
                installment_cents = _to_cents(data.get("installment"), "Parcela")
                total_paid_cents = _to_cents(data.get("total_paid"), "Total pago")
                cet_m = float(str(data["cet_monthly_pct"]).replace(",", ".")) if data.get("cet_monthly_pct") not in (None, "") else None
                cet_a = float(str(data["cet_annual_pct"]).replace(",", ".")) if data.get("cet_annual_pct") not in (None, "") else None
                status = _optional_str(data, "status", "Rascunho" if record_type == "Simulação" else "Apresentada")
                notes = _optional_str(data, "notes")
                ts = db.now_iso()

                with db.get_conn(db_path) as conn:
                    cur = conn.execute(
                        """
                        INSERT INTO proposals (
                            client_id, record_type, label, product, partner_bank,
                            requested_cents, financed_cents, monthly_rate, term_months,
                            installment_cents, total_paid_cents, cet_monthly, cet_annual,
                            status, notes, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            client_id, record_type, label, product, partner_bank,
                            requested_cents, financed_cents, monthly_rate, term_months,
                            installment_cents, total_paid_cents, cet_m, cet_a,
                            status, notes, ts,
                        ),
                    )
                    if client_id and data.get("advance_client_stage"):
                        target_stage = "Proposta enviada" if record_type == "Proposta oficial" else "Simulação realizada"
                        conn.execute(
                            "UPDATE clients SET stage = ?, stage_updated_at = ?, updated_at = ? WHERE id = ?",
                            (target_stage, ts, ts, client_id),
                        )
                    row = dict(conn.execute("SELECT * FROM proposals WHERE id = ?", (cur.lastrowid,)).fetchone())
                return json_resp({"proposal": row}, HTTPStatus.CREATED)

        m_prop = re.fullmatch(r"/api/proposals/(\d+)", path)
        if m_prop and method == "DELETE":
            pid = int(m_prop.group(1))
            with db.get_conn(db_path) as conn:
                cur = conn.execute("DELETE FROM proposals WHERE id = ?", (pid,))
                if cur.rowcount == 0:
                    raise ApiError("Registro não encontrado.", HTTPStatus.NOT_FOUND)
                return json_resp({"deleted": True})

        # FOLLOWUPS / AGENDA
        if path == "/api/followups":
            if method == "GET":
                status_filter = q1("status")
                with db.get_conn(db_path) as conn:
                    rows = [
                        dict(r)
                        for r in conn.execute(
                            """
                            SELECT f.*, COALESCE(c.name, 'Geral') AS client_name,
                                   COALESCE(c.phone, '') AS client_phone,
                                   COALESCE(c.stage, '') AS client_stage
                            FROM followups f
                            LEFT JOIN clients c ON c.id = f.client_id
                            ORDER BY f.completed ASC, f.scheduled_at ASC, f.id DESC
                            """
                        ).fetchall()
                    ]
                    now_cmp = datetime.now().strftime("%Y-%m-%dT%H:%M")
                    today_prefix = datetime.now().strftime("%Y-%m-%d")
                    for r in rows:
                        r["is_overdue"] = (r["completed"] == 0) and (r["scheduled_at"] < now_cmp)
                        r["is_today"] = r["scheduled_at"].startswith(today_prefix)

                    if status_filter == "pending":
                        rows = [r for r in rows if r["completed"] == 0]
                    elif status_filter == "completed":
                        rows = [r for r in rows if r["completed"] == 1]
                    elif status_filter == "overdue":
                        rows = [r for r in rows if r["is_overdue"]]
                    elif status_filter == "today":
                        rows = [r for r in rows if r["completed"] == 0 and r["is_today"]]

                    return json_resp({"followups": rows})

            if method == "POST":
                data = parse_json_body()
                title = _require_str(data, "title", "Título da atividade", 160)
                scheduled_at = _require_str(data, "scheduled_at", "Data e horário")
                client_id = int(data["client_id"]) if data.get("client_id") else None
                description = _optional_str(data, "description")
                activity_type = _optional_str(data, "activity_type", "Retorno WhatsApp")
                priority = _optional_str(data, "priority", "Média")
                ts = db.now_iso()

                with db.get_conn(db_path) as conn:
                    cur = conn.execute(
                        """
                        INSERT INTO followups (
                            client_id, title, description, activity_type, scheduled_at,
                            priority, completed, completed_at, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, 0, '', ?)
                        """,
                        (client_id, title, description, activity_type, scheduled_at, priority, ts),
                    )
                    if client_id:
                        conn.execute(
                            "UPDATE clients SET next_followup_at = ?, updated_at = ? WHERE id = ?",
                            (scheduled_at, ts, client_id),
                        )
                    item = dict(conn.execute("SELECT * FROM followups WHERE id = ?", (cur.lastrowid,)).fetchone())
                return json_resp({"followup": item}, HTTPStatus.CREATED)

        m_fu = re.fullmatch(r"/api/followups/(\d+)", path)
        if m_fu:
            fid = int(m_fu.group(1))
            if method == "PUT":
                data = parse_json_body()
                with db.get_conn(db_path) as conn:
                    ex_row = conn.execute("SELECT * FROM followups WHERE id = ?", (fid,)).fetchone()
                    if not ex_row:
                        raise ApiError("Compromisso não encontrado.", HTTPStatus.NOT_FOUND)
                    ex = dict(ex_row)
                    title = _require_str(data, "title", "Título", 160) if "title" in data else ex["title"]
                    scheduled_at = _require_str(data, "scheduled_at", "Data e horário") if "scheduled_at" in data else ex["scheduled_at"]
                    description = _optional_str(data, "description", ex["description"]) if "description" in data else ex["description"]
                    activity_type = _optional_str(data, "activity_type", ex["activity_type"]) if "activity_type" in data else ex["activity_type"]
                    priority = _optional_str(data, "priority", ex["priority"]) if "priority" in data else ex["priority"]
                    client_id = int(data["client_id"]) if data.get("client_id") else (None if "client_id" in data and data["client_id"] in ("", None) else ex["client_id"])

                    conn.execute(
                        """
                        UPDATE followups
                        SET client_id = ?, title = ?, description = ?, activity_type = ?, scheduled_at = ?, priority = ?
                        WHERE id = ?
                        """,
                        (client_id, title, description, activity_type, scheduled_at, priority, fid),
                    )
                    updated = dict(conn.execute("SELECT * FROM followups WHERE id = ?", (fid,)).fetchone())
                return json_resp({"followup": updated})

            if method == "DELETE":
                with db.get_conn(db_path) as conn:
                    cur = conn.execute("DELETE FROM followups WHERE id = ?", (fid,))
                    if cur.rowcount == 0:
                        raise ApiError("Compromisso não encontrado.", HTTPStatus.NOT_FOUND)
                    return json_resp({"deleted": True})

        m_fu_toggle = re.fullmatch(r"/api/followups/(\d+)/toggle", path)
        if m_fu_toggle and method == "PATCH":
            fid = int(m_fu_toggle.group(1))
            ts = db.now_iso()
            with db.get_conn(db_path) as conn:
                ex = conn.execute("SELECT * FROM followups WHERE id = ?", (fid,)).fetchone()
                if not ex:
                    raise ApiError("Compromisso não encontrado.", HTTPStatus.NOT_FOUND)
                new_completed = 0 if ex["completed"] else 1
                comp_at = ts if new_completed else ""
                conn.execute(
                    "UPDATE followups SET completed = ?, completed_at = ? WHERE id = ?",
                    (new_completed, comp_at, fid),
                )
                if new_completed and ex["client_id"]:
                    conn.execute(
                        "UPDATE clients SET last_contact_at = ?, updated_at = ? WHERE id = ?",
                        (ts, ts, ex["client_id"]),
                    )
                updated = dict(conn.execute("SELECT * FROM followups WHERE id = ?", (fid,)).fetchone())
                return json_resp({"followup": updated})

        # VENDAS E COMISSÕES
        if path == "/api/sales":
            if method == "GET":
                month = q1("month")
                with db.get_conn(db_path) as conn:
                    sql = "SELECT * FROM sales WHERE 1=1"
                    params: list[Any] = []
                    if month:
                        sql += " AND substr(sale_date, 1, 7) = ?"
                        params.append(month)
                    sql += " ORDER BY sale_date DESC, id DESC"
                    rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
                    total_op = sum(r["operation_cents"] for r in rows)
                    total_exp = sum(r["expected_commission_cents"] for r in rows)
                    total_rec = sum(r["received_commission_cents"] for r in rows)
                    return json_resp(
                        {
                            "sales": rows,
                            "totals": {
                                "count": len(rows),
                                "operation_value": round(total_op / 100.0, 2),
                                "expected_commission": round(total_exp / 100.0, 2),
                                "received_commission": round(total_rec / 100.0, 2),
                                "pending_commission": round(max(0, total_exp - total_rec) / 100.0, 2),
                            },
                        }
                    )

            if method == "POST":
                data = parse_json_body()
                client_id = int(data["client_id"]) if data.get("client_id") else None
                client_name = _optional_str(data, "client_name")
                product = _require_str(data, "product", "Produto vendido")
                partner_bank = _require_str(data, "partner_bank", "Banco parceiro")
                operation_cents = _to_cents(data.get("operation_value"), "Valor da operação", required=True)
                sale_date = _require_str(data, "sale_date", "Data da venda")

                # Percentual nunca é presumido — configurado manualmente pelo usuário
                comm_rate_raw = data.get("commission_rate")
                comm_rate = float(str(comm_rate_raw).replace(",", ".")) if comm_rate_raw not in (None, "") else 0.0
                if comm_rate < 0 or comm_rate > 100:
                    raise ApiError("Percentual de comissão deve estar entre 0% e 100%.")

                if data.get("expected_commission_value") not in (None, ""):
                    expected_cents = _to_cents(data.get("expected_commission_value"), "Comissão prevista")
                else:
                    expected_cents = int(round(operation_cents * (comm_rate / 100.0)))

                received_cents = _to_cents(data.get("received_commission_value"), "Comissão recebida")
                comm_status = _optional_str(data, "commission_status")
                if not comm_status:
                    if received_cents >= expected_cents and expected_cents > 0:
                        comm_status = "Recebida"
                    elif received_cents > 0:
                        comm_status = "Parcial"
                    else:
                        comm_status = "Prevista"
                received_date = _optional_str(data, "received_date")
                notes = _optional_str(data, "notes")
                ts = db.now_iso()

                with db.get_conn(db_path) as conn:
                    if client_id and not client_name:
                        c_row = conn.execute("SELECT name FROM clients WHERE id = ?", (client_id,)).fetchone()
                        if c_row:
                            client_name = c_row["name"]
                    if not client_name:
                        raise ApiError("Informe o cliente da venda.")

                    cur = conn.execute(
                        """
                        INSERT INTO sales (
                            client_id, client_name, product, partner_bank, operation_cents,
                            sale_date, commission_rate, expected_commission_cents,
                            received_commission_cents, commission_status, received_date,
                            notes, is_demo, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                        """,
                        (
                            client_id, client_name, product, partner_bank, operation_cents,
                            sale_date, comm_rate, expected_cents, received_cents,
                            comm_status, received_date, notes, ts,
                        ),
                    )
                    if client_id and data.get("mark_client_won", True):
                        conn.execute(
                            "UPDATE clients SET stage = 'Venda concluída', stage_updated_at = ?, updated_at = ? WHERE id = ?",
                            (ts, ts, client_id),
                        )
                    sale = dict(conn.execute("SELECT * FROM sales WHERE id = ?", (cur.lastrowid,)).fetchone())
                return json_resp({"sale": sale}, HTTPStatus.CREATED)

        m_sale = re.fullmatch(r"/api/sales/(\d+)", path)
        if m_sale:
            sid = int(m_sale.group(1))
            if method == "PUT":
                data = parse_json_body()
                with db.get_conn(db_path) as conn:
                    ex_row = conn.execute("SELECT * FROM sales WHERE id = ?", (sid,)).fetchone()
                    if not ex_row:
                        raise ApiError("Venda não encontrada.", HTTPStatus.NOT_FOUND)
                    ex = dict(ex_row)
                    client_name = _optional_str(data, "client_name", ex["client_name"])
                    product = _optional_str(data, "product", ex["product"])
                    partner_bank = _optional_str(data, "partner_bank", ex["partner_bank"])
                    operation_cents = (
                        _to_cents(data.get("operation_value"), "Valor da operação", required=True)
                        if "operation_value" in data
                        else ex["operation_cents"]
                    )
                    sale_date = _optional_str(data, "sale_date", ex["sale_date"])
                    comm_rate = (
                        float(str(data["commission_rate"]).replace(",", "."))
                        if data.get("commission_rate") not in (None, "")
                        else ex["commission_rate"]
                    )
                    expected_cents = (
                        _to_cents(data.get("expected_commission_value"), "Comissão prevista")
                        if "expected_commission_value" in data and data.get("expected_commission_value") not in (None, "")
                        else int(round(operation_cents * (comm_rate / 100.0)))
                    )
                    received_cents = (
                        _to_cents(data.get("received_commission_value"), "Comissão recebida")
                        if "received_commission_value" in data
                        else ex["received_commission_cents"]
                    )
                    comm_status = _optional_str(data, "commission_status", ex["commission_status"])
                    received_date = _optional_str(data, "received_date", ex["received_date"]) if "received_date" in data else ex["received_date"]
                    notes = _optional_str(data, "notes", ex["notes"]) if "notes" in data else ex["notes"]

                    conn.execute(
                        """
                        UPDATE sales
                        SET client_name = ?, product = ?, partner_bank = ?, operation_cents = ?,
                            sale_date = ?, commission_rate = ?, expected_commission_cents = ?,
                            received_commission_cents = ?, commission_status = ?, received_date = ?, notes = ?
                        WHERE id = ?
                        """,
                        (
                            client_name, product, partner_bank, operation_cents, sale_date,
                            comm_rate, expected_cents, received_cents, comm_status, received_date, notes, sid,
                        ),
                    )
                    updated = dict(conn.execute("SELECT * FROM sales WHERE id = ?", (sid,)).fetchone())
                return json_resp({"sale": updated})

            if method == "DELETE":
                with db.get_conn(db_path) as conn:
                    cur = conn.execute("DELETE FROM sales WHERE id = ?", (sid,))
                    if cur.rowcount == 0:
                        raise ApiError("Venda não encontrada.", HTTPStatus.NOT_FOUND)
                    return json_resp({"deleted": True})

        # BIBLIOTECA DE MENSAGENS
        if path == "/api/templates":
            if method == "GET":
                cat = q1("category")
                search = q1("q")
                fav = q1("favorite") == "1"
                with db.get_conn(db_path) as conn:
                    sql = "SELECT * FROM message_templates WHERE 1=1"
                    params: list[Any] = []
                    if cat:
                        sql += " AND category = ?"
                        params.append(cat)
                    if fav:
                        sql += " AND is_favorite = 1"
                    if search:
                        like = f"%{search}%"
                        sql += " AND (title LIKE ? OR content LIKE ? OR category LIKE ?)"
                        params.extend([like, like, like])
                    sql += " ORDER BY is_favorite DESC, category ASC, id ASC"
                    rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
                    return json_resp({"templates": rows})

            if method == "POST":
                data = parse_json_body()
                category = _require_str(data, "category", "Categoria")
                title = _require_str(data, "title", "Título", 160)
                tone = _optional_str(data, "tone", "Consultivo")
                content = _require_str(data, "content", "Mensagem", 4000)
                is_fav = 1 if data.get("is_favorite") else 0
                ts = db.now_iso()
                with db.get_conn(db_path) as conn:
                    cur = conn.execute(
                        """
                        INSERT INTO message_templates (category, title, tone, content, is_favorite, usage_count, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, 0, ?, ?)
                        """,
                        (category, title, tone, content, is_fav, ts, ts),
                    )
                    row = dict(conn.execute("SELECT * FROM message_templates WHERE id = ?", (cur.lastrowid,)).fetchone())
                return json_resp({"template": row}, HTTPStatus.CREATED)

        m_tpl = re.fullmatch(r"/api/templates/(\d+)", path)
        if m_tpl:
            tid = int(m_tpl.group(1))
            if method == "PUT":
                data = parse_json_body()
                with db.get_conn(db_path) as conn:
                    ex_row = conn.execute("SELECT * FROM message_templates WHERE id = ?", (tid,)).fetchone()
                    if not ex_row:
                        raise ApiError("Modelo não encontrado.", HTTPStatus.NOT_FOUND)
                    ex = dict(ex_row)
                    category = _optional_str(data, "category", ex["category"])
                    title = _optional_str(data, "title", ex["title"])
                    tone = _optional_str(data, "tone", ex["tone"])
                    content = _optional_str(data, "content", ex["content"])
                    is_fav = (1 if data["is_favorite"] else 0) if "is_favorite" in data else ex["is_favorite"]
                    ts = db.now_iso()
                    conn.execute(
                        """
                        UPDATE message_templates
                        SET category = ?, title = ?, tone = ?, content = ?, is_favorite = ?, updated_at = ?
                        WHERE id = ?
                        """,
                        (category, title, tone, content, is_fav, ts, tid),
                    )
                    updated = dict(conn.execute("SELECT * FROM message_templates WHERE id = ?", (tid,)).fetchone())
                return json_resp({"template": updated})

            if method == "DELETE":
                with db.get_conn(db_path) as conn:
                    cur = conn.execute("DELETE FROM message_templates WHERE id = ?", (tid,))
                    if cur.rowcount == 0:
                        raise ApiError("Modelo não encontrado.", HTTPStatus.NOT_FOUND)
                    return json_resp({"deleted": True})

        m_tpl_use = re.fullmatch(r"/api/templates/(\d+)/use", path)
        if m_tpl_use and method == "POST":
            tid = int(m_tpl_use.group(1))
            with db.get_conn(db_path) as conn:
                conn.execute("UPDATE message_templates SET usage_count = usage_count + 1 WHERE id = ?", (tid,))
                row = conn.execute("SELECT * FROM message_templates WHERE id = ?", (tid,)).fetchone()
                if not row:
                    raise ApiError("Modelo não encontrado.", HTTPStatus.NOT_FOUND)
                return json_resp({"template": dict(row)})

        # ASSISTENTE DE VENDAS
        if path == "/api/assistant/playbook" and method == "GET":
            return json_resp(assistant_engine.get_playbook())

        if path == "/api/assistant/analyze" and method == "POST":
            data = parse_json_body()
            try:
                res = assistant_engine.analyze_situation(
                    situation_text=str(data.get("situation_text") or ""),
                    client_name=str(data.get("client_name") or ""),
                    product=str(data.get("product") or ""),
                    stage=str(data.get("stage") or ""),
                    tone=str(data.get("tone") or "Consultivo"),
                )
            except ValueError as exc:
                raise ApiError(str(exc)) from exc
            return json_resp(res)

        # BASE DE CONHECIMENTO
        if path == "/api/knowledge":
            if method == "GET":
                cat = q1("category")
                status_f = q1("status")
                search = q1("q")
                with db.get_conn(db_path) as conn:
                    sql = "SELECT * FROM knowledge_entries WHERE 1=1"
                    params: list[Any] = []
                    if cat:
                        sql += " AND category = ?"
                        params.append(cat)
                    if status_f:
                        sql += " AND verification_status = ?"
                        params.append(status_f)
                    if search:
                        like = f"%{search}%"
                        sql += " AND (title LIKE ? OR summary LIKE ? OR content LIKE ? OR pending_fields LIKE ?)"
                        params.extend([like, like, like, like])
                    sql += " ORDER BY id ASC"
                    rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
                    return json_resp({"entries": rows})

            if method == "POST":
                data = parse_json_body()
                category = _require_str(data, "category", "Categoria")
                title = _require_str(data, "title", "Título", 180)
                status = _optional_str(data, "verification_status", "Conceito Geral")
                summary = _optional_str(data, "summary")
                content = _require_str(data, "content", "Conteúdo", 12000)
                pending_fields = _optional_str(data, "pending_fields")
                ts = db.now_iso()
                with db.get_conn(db_path) as conn:
                    cur = conn.execute(
                        """
                        INSERT INTO knowledge_entries (category, title, verification_status, summary, content, pending_fields, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                        """,
                        (category, title, status, summary, content, pending_fields, ts),
                    )
                    entry = dict(conn.execute("SELECT * FROM knowledge_entries WHERE id = ?", (cur.lastrowid,)).fetchone())
                return json_resp({"entry": entry}, HTTPStatus.CREATED)

        m_kn = re.fullmatch(r"/api/knowledge/(\d+)", path)
        if m_kn:
            kid = int(m_kn.group(1))
            if method == "PUT":
                data = parse_json_body()
                with db.get_conn(db_path) as conn:
                    ex_row = conn.execute("SELECT * FROM knowledge_entries WHERE id = ?", (kid,)).fetchone()
                    if not ex_row:
                        raise ApiError("Registro não encontrado.", HTTPStatus.NOT_FOUND)
                    ex = dict(ex_row)
                    category = _optional_str(data, "category", ex["category"])
                    title = _optional_str(data, "title", ex["title"])
                    status = _optional_str(data, "verification_status", ex["verification_status"])
                    summary = _optional_str(data, "summary", ex["summary"]) if "summary" in data else ex["summary"]
                    content = _optional_str(data, "content", ex["content"])
                    pending_fields = (
                        _optional_str(data, "pending_fields", ex["pending_fields"])
                        if "pending_fields" in data
                        else ex["pending_fields"]
                    )
                    ts = db.now_iso()
                    conn.execute(
                        """
                        UPDATE knowledge_entries
                        SET category = ?, title = ?, verification_status = ?, summary = ?, content = ?, pending_fields = ?, updated_at = ?
                        WHERE id = ?
                        """,
                        (category, title, status, summary, content, pending_fields, ts, kid),
                    )
                    updated = dict(conn.execute("SELECT * FROM knowledge_entries WHERE id = ?", (kid,)).fetchone())
                return json_resp({"entry": updated})

            if method == "DELETE":
                with db.get_conn(db_path) as conn:
                    cur = conn.execute("DELETE FROM knowledge_entries WHERE id = ?", (kid,))
                    if cur.rowcount == 0:
                        raise ApiError("Registro não encontrado.", HTTPStatus.NOT_FOUND)
                    return json_resp({"deleted": True})

        # CONFIGURAÇÕES E METAS
        if path == "/api/settings":
            if method == "GET":
                with db.get_conn(db_path) as conn:
                    return json_resp({"settings": db.get_settings(conn)})
            if method == "PUT":
                data = parse_json_body()
                with db.get_conn(db_path) as conn:
                    if "consultant_name" in data:
                        conn.execute(
                            "INSERT OR REPLACE INTO settings (key, value) VALUES ('consultant_name', ?)",
                            (_optional_str(data, "consultant_name", "Meu Perfil"),),
                        )
                    for money_key, db_key in (
                        ("daily_goal", "daily_goal_cents"),
                        ("weekly_goal", "weekly_goal_cents"),
                        ("monthly_goal", "monthly_goal_cents"),
                    ):
                        if money_key in data:
                            cents = _to_cents(data[money_key], money_key)
                            conn.execute(
                                "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                                (db_key, str(cents)),
                            )
                    if "monthly_deals_goal" in data:
                        deals = max(1, int(data["monthly_deals_goal"] or 1))
                        conn.execute(
                            "INSERT OR REPLACE INTO settings (key, value) VALUES ('monthly_deals_goal', ?)",
                            (str(deals),),
                        )
                    if "stale_days_threshold" in data:
                        days = max(1, int(data["stale_days_threshold"] or 5))
                        conn.execute(
                            "INSERT OR REPLACE INTO settings (key, value) VALUES ('stale_days_threshold', ?)",
                            (str(days),),
                        )
                    return json_resp({"settings": db.get_settings(conn)})

        # RELATÓRIOS E EXPORTAÇÕES
        m_rep_csv = re.fullmatch(r"/api/reports/([a-z]+)/export\.csv", path)
        if m_rep_csv and method == "GET":
            rtype = m_rep_csv.group(1)
            csv_bytes = reports.export_report_csv(rtype, db_path, q1("start_date") or None, q1("end_date") or None)
            return (
                int(HTTPStatus.OK),
                {
                    "Content-Type": "text/csv; charset=utf-8",
                    "Content-Disposition": f'attachment; filename="nexo_{rtype}.csv"',
                },
                csv_bytes,
            )

        m_rep_xlsx = re.fullmatch(r"/api/reports/([a-z]+)/export\.xlsx", path)
        if m_rep_xlsx and method == "GET":
            rtype = m_rep_xlsx.group(1)
            xlsx_bytes = reports.export_report_xlsx(rtype, db_path, q1("start_date") or None, q1("end_date") or None)
            return (
                int(HTTPStatus.OK),
                {
                    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    "Content-Disposition": f'attachment; filename="nexo_{rtype}.xlsx"',
                },
                xlsx_bytes,
            )

        m_rep = re.fullmatch(r"/api/reports/([a-z]+)", path)
        if m_rep and method == "GET":
            rtype = m_rep.group(1)
            data = reports.generate_report(rtype, db_path, q1("start_date") or None, q1("end_date") or None)
            return json_resp(data)

        # BACKUP & DADOS DEMO
        if path == "/api/backup/export.json" and method == "GET":
            payload = db.export_backup_json(db_path)
            raw = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
            return (
                int(HTTPStatus.OK),
                {
                    "Content-Type": "application/json; charset=utf-8",
                    "Content-Disposition": f'attachment; filename="backup_nexo_{db.today_str()}.json"',
                },
                raw,
            )

        if path == "/api/backup/export.db" and method == "GET":
            db_file = Path(db_path)
            if not db_file.exists():
                raise ApiError("Banco de dados ainda não inicializado.", HTTPStatus.NOT_FOUND)
            return (
                int(HTTPStatus.OK),
                {
                    "Content-Type": "application/octet-stream",
                    "Content-Disposition": f'attachment; filename="nexo_{db.today_str()}.db"',
                },
                db_file.read_bytes(),
            )

        if path == "/api/backup/import" and method == "POST":
            data = parse_json_body()
            counts = db.import_backup_json(db_path, data)
            return json_resp({"imported": True, "counts": counts})

        if path == "/api/demo/clear" and method == "POST":
            removed = db.clear_demo_data(db_path)
            return json_resp({"cleared": True, "removed": removed})

        if path == "/api/demo/seed" and method == "POST":
            counts = db.seed_demo_data(db_path, force=True)
            return json_resp({"seeded": True, "counts": counts})

        return json_resp({"error": f"Endpoint não encontrado: {method} {path}"}, HTTPStatus.NOT_FOUND)

    except ApiError as exc:
        return json_resp({"error": exc.message}, exc.status)
    except ValueError as exc:
        return json_resp({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
    except Exception as exc:
        return json_resp({"error": f"Erro interno inesperado: {exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)

"""Geração de relatórios analíticos e exportação CSV / Excel (.xlsx)."""

from __future__ import annotations

import csv
import io
from datetime import datetime
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from .db import DEFAULT_DB_PATH, STAGES, get_conn, get_settings


def _cents_to_brl(cents: int | None) -> float:
    return round((cents or 0) / 100.0, 2)


def _date_clause(column: str, start_date: str | None, end_date: str | None, params: list[Any]) -> str:
    clauses: list[str] = []
    if start_date:
        clauses.append(f"substr({column}, 1, 10) >= ?")
        params.append(start_date)
    if end_date:
        clauses.append(f"substr({column}, 1, 10) <= ?")
        params.append(end_date)
    return " AND ".join(clauses) if clauses else "1=1"


def generate_report(
    report_type: str,
    db_path: Path | str = DEFAULT_DB_PATH,
    start_date: str | None = None,
    end_date: str | None = None,
) -> dict[str, Any]:
    with get_conn(db_path) as conn:
        settings = get_settings(conn)
        stale_days = int(settings.get("stale_days_threshold", "5") or 5)

        if report_type == "clientes":
            params: list[Any] = []
            where = _date_clause("created_at", start_date, end_date, params)
            rows = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT id, name, phone, origin, product_interest, stage,
                           last_contact_at, next_followup_at, loss_reason,
                           is_demo, created_at
                    FROM clients
                    WHERE {where}
                    ORDER BY created_at DESC, id DESC
                    """,
                    params,
                ).fetchall()
            ]
            by_stage: dict[str, int] = {s: 0 for s in STAGES}
            by_origin: dict[str, int] = {}
            by_product: dict[str, int] = {}
            stale_count = 0
            now_dt = datetime.now()

            for r in rows:
                by_stage[r["stage"]] = by_stage.get(r["stage"], 0) + 1
                by_origin[r["origin"]] = by_origin.get(r["origin"], 0) + 1
                by_product[r["product_interest"]] = by_product.get(r["product_interest"], 0) + 1
                ref_dt_str = (r["last_contact_at"] or r["created_at"] or "")[:10]
                is_stale = False
                if r["stage"] not in ("Venda concluída", "Perdido") and ref_dt_str:
                    try:
                        days_diff = (now_dt.date() - datetime.strptime(ref_dt_str, "%Y-%m-%d").date()).days
                        if days_diff >= stale_days:
                            is_stale = True
                            stale_count += 1
                    except ValueError:
                        pass
                r["is_stale"] = is_stale

            return {
                "report_type": "clientes",
                "title": "Relatório de Clientes e Carteira",
                "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                "summary": {
                    "total_clients": len(rows),
                    "active_pipeline": sum(
                        1 for r in rows if r["stage"] not in ("Venda concluída", "Perdido")
                    ),
                    "closed_won": by_stage.get("Venda concluída", 0),
                    "stale_clients": stale_count,
                },
                "breakdowns": {
                    "by_stage": [{"label": k, "value": v} for k, v in by_stage.items()],
                    "by_origin": [{"label": k, "value": v} for k, v in sorted(by_origin.items(), key=lambda x: -x[1])],
                    "by_product": [{"label": k, "value": v} for k, v in sorted(by_product.items(), key=lambda x: -x[1])],
                },
                "columns": [
                    "ID", "Nome", "Telefone", "Origem", "Produto", "Etapa",
                    "Último Contato", "Próximo Retorno", "Sem Acompanhamento", "Cadastro",
                ],
                "rows": [
                    [
                        r["id"], r["name"], r["phone"], r["origin"], r["product_interest"], r["stage"],
                        r["last_contact_at"][:10] if r["last_contact_at"] else "",
                        r["next_followup_at"][:16].replace("T", " ") if r["next_followup_at"] else "",
                        "Sim" if r["is_stale"] else "Não",
                        r["created_at"][:10],
                    ]
                    for r in rows
                ],
            }

        if report_type == "vendas":
            params = []
            where = _date_clause("sale_date", start_date, end_date, params)
            rows = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT id, client_name, product, partner_bank, operation_cents,
                           sale_date, commission_rate, expected_commission_cents,
                           received_commission_cents, commission_status, received_date, notes
                    FROM sales
                    WHERE {where}
                    ORDER BY sale_date DESC, id DESC
                    """,
                    params,
                ).fetchall()
            ]
            total_op = sum(r["operation_cents"] for r in rows)
            total_exp = sum(r["expected_commission_cents"] for r in rows)
            total_rec = sum(r["received_commission_cents"] for r in rows)
            avg_ticket = round(total_op / len(rows)) if rows else 0

            by_month: dict[str, dict[str, int]] = {}
            by_product: dict[str, int] = {}
            for r in rows:
                ym = r["sale_date"][:7]
                bucket = by_month.setdefault(ym, {"count": 0, "operation_cents": 0, "commission_cents": 0})
                bucket["count"] += 1
                bucket["operation_cents"] += r["operation_cents"]
                bucket["commission_cents"] += r["expected_commission_cents"]
                by_product[r["product"]] = by_product.get(r["product"], 0) + r["operation_cents"]

            return {
                "report_type": "vendas",
                "title": "Relatório de Vendas Concluídas e Comissões",
                "note": "Considera exclusivamente vendas efetivamente concluídas (nunca mistura simulações).",
                "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                "summary": {
                    "total_sales": len(rows),
                    "total_operation": _cents_to_brl(total_op),
                    "average_ticket": _cents_to_brl(avg_ticket),
                    "expected_commission": _cents_to_brl(total_exp),
                    "received_commission": _cents_to_brl(total_rec),
                    "pending_commission": _cents_to_brl(max(0, total_exp - total_rec)),
                },
                "breakdowns": {
                    "by_month": [
                        {
                            "month": m,
                            "count": d["count"],
                            "operation": _cents_to_brl(d["operation_cents"]),
                            "commission": _cents_to_brl(d["commission_cents"]),
                        }
                        for m, d in sorted(by_month.items())
                    ],
                    "by_product": [
                        {"label": k, "value": _cents_to_brl(v)}
                        for k, v in sorted(by_product.items(), key=lambda x: -x[1])
                    ],
                },
                "columns": [
                    "ID", "Cliente", "Produto", "Banco Parceiro", "Valor Operação (R$)",
                    "Data Venda", "Taxa Comissão (%)", "Comissão Prevista (R$)",
                    "Comissão Recebida (R$)", "Status", "Data Recebimento",
                ],
                "rows": [
                    [
                        r["id"], r["client_name"], r["product"], r["partner_bank"],
                        _cents_to_brl(r["operation_cents"]), r["sale_date"], r["commission_rate"],
                        _cents_to_brl(r["expected_commission_cents"]),
                        _cents_to_brl(r["received_commission_cents"]),
                        r["commission_status"], r["received_date"] or "",
                    ]
                    for r in rows
                ],
            }

        if report_type == "produtividade":
            p_int: list[Any] = []
            w_int = _date_clause("i.occurred_at", start_date, end_date, p_int)
            interactions = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT i.id, COALESCE(c.name, 'Cliente removido') AS client_name,
                           i.channel, i.summary, i.occurred_at
                    FROM interactions i
                    LEFT JOIN clients c ON c.id = i.client_id
                    WHERE {w_int}
                    ORDER BY i.occurred_at DESC
                    """,
                    p_int,
                ).fetchall()
            ]
            p_cli: list[Any] = []
            new_leads_count = conn.execute(
                f"SELECT COUNT(*) FROM clients WHERE {_date_clause('created_at', start_date, end_date, p_cli)}",
                p_cli,
            ).fetchone()[0]

            p_prop: list[Any] = []
            proposals_count = conn.execute(
                f"SELECT COUNT(*) FROM proposals WHERE {_date_clause('created_at', start_date, end_date, p_prop)}",
                p_prop,
            ).fetchone()[0]

            p_fu: list[Any] = []
            fu_rows = conn.execute(
                f"SELECT completed FROM followups WHERE {_date_clause('scheduled_at', start_date, end_date, p_fu)}",
                p_fu,
            ).fetchall()
            fu_done = sum(1 for r in fu_rows if r["completed"] == 1)

            by_channel: dict[str, int] = {}
            for r in interactions:
                by_channel[r["channel"]] = by_channel.get(r["channel"], 0) + 1

            return {
                "report_type": "produtividade",
                "title": "Relatório de Produtividade Comercial",
                "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                "summary": {
                    "interactions_logged": len(interactions),
                    "new_leads": new_leads_count,
                    "simulations_and_proposals": proposals_count,
                    "followups_completed": fu_done,
                    "followups_total_period": len(fu_rows),
                },
                "breakdowns": {
                    "by_channel": [{"label": k, "value": v} for k, v in sorted(by_channel.items(), key=lambda x: -x[1])]
                },
                "columns": ["ID", "Cliente", "Canal", "Resumo do Atendimento", "Data/Hora"],
                "rows": [
                    [
                        r["id"], r["client_name"], r["channel"], r["summary"],
                        r["occurred_at"][:16].replace("T", " "),
                    ]
                    for r in interactions
                ],
            }

        if report_type == "followups":
            params = []
            where = _date_clause("f.scheduled_at", start_date, end_date, params)
            rows = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT f.id, COALESCE(c.name, 'Sem cliente vinculado') AS client_name,
                           f.title, f.activity_type, f.scheduled_at, f.priority,
                           f.completed, f.completed_at, f.description
                    FROM followups f
                    LEFT JOIN clients c ON c.id = f.client_id
                    WHERE {where}
                    ORDER BY f.completed ASC, f.scheduled_at ASC
                    """,
                    params,
                ).fetchall()
            ]
            now_iso_cmp = datetime.now().strftime("%Y-%m-%dT%H:%M")
            today_prefix = datetime.now().strftime("%Y-%m-%d")
            overdue = sum(1 for r in rows if not r["completed"] and r["scheduled_at"] < now_iso_cmp)
            today_due = sum(1 for r in rows if not r["completed"] and r["scheduled_at"].startswith(today_prefix))
            completed_cnt = sum(1 for r in rows if r["completed"] == 1)
            completion_rate = round((completed_cnt / len(rows)) * 100, 1) if rows else 0.0

            return {
                "report_type": "followups",
                "title": "Relatório de Agenda e Follow-ups",
                "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                "summary": {
                    "total_followups": len(rows),
                    "completed": completed_cnt,
                    "pending": len(rows) - completed_cnt,
                    "overdue": overdue,
                    "due_today": today_due,
                    "completion_rate_pct": completion_rate,
                },
                "breakdowns": {},
                "columns": ["ID", "Cliente", "Atividade", "Tipo", "Data/Hora", "Prioridade", "Status", "Concluído em"],
                "rows": [
                    [
                        r["id"], r["client_name"], r["title"], r["activity_type"],
                        r["scheduled_at"][:16].replace("T", " "),
                        r["priority"],
                        "Concluído" if r["completed"] else ("Atrasado" if r["scheduled_at"] < now_iso_cmp else "Pendente"),
                        r["completed_at"][:16].replace("T", " ") if r["completed_at"] else "",
                    ]
                    for r in rows
                ],
            }

        if report_type == "conversao":
            params = []
            where = _date_clause("created_at", start_date, end_date, params)
            clients = [
                dict(r)
                for r in conn.execute(
                    f"SELECT id, origin, product_interest, stage, loss_reason FROM clients WHERE {where}",
                    params,
                ).fetchall()
            ]
            total = len(clients)
            stage_counts = {s: 0 for s in STAGES}
            origin_stats: dict[str, dict[str, int]] = {}
            product_stats: dict[str, dict[str, int]] = {}
            loss_reasons: dict[str, int] = {}

            for c in clients:
                stage_counts[c["stage"]] = stage_counts.get(c["stage"], 0) + 1
                o_b = origin_stats.setdefault(c["origin"], {"total": 0, "won": 0})
                o_b["total"] += 1
                if c["stage"] == "Venda concluída":
                    o_b["won"] += 1

                p_b = product_stats.setdefault(c["product_interest"], {"total": 0, "won": 0})
                p_b["total"] += 1
                if c["stage"] == "Venda concluída":
                    p_b["won"] += 1

                if c["stage"] == "Perdido":
                    reason = (c["loss_reason"] or "Não informado").strip()
                    loss_reasons[reason] = loss_reasons.get(reason, 0) + 1

            won = stage_counts.get("Venda concluída", 0)
            lost = stage_counts.get("Perdido", 0)
            proposals_reached = sum(
                stage_counts.get(s, 0)
                for s in ("Simulação realizada", "Proposta enviada", "Em negociação", "Venda concluída")
            )
            conv_rate = round((won / total) * 100, 1) if total else 0.0

            funnel_rows = []
            for st in STAGES:
                cnt = stage_counts.get(st, 0)
                pct = round((cnt / total) * 100, 1) if total else 0.0
                funnel_rows.append([st, cnt, f"{pct}%"])

            return {
                "report_type": "conversao",
                "title": "Relatório de Conversão e Gargalos do Funil",
                "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                "summary": {
                    "total_leads": total,
                    "reached_simulation_or_beyond": proposals_reached,
                    "closed_won": won,
                    "closed_lost": lost,
                    "conversion_rate_pct": conv_rate,
                },
                "breakdowns": {
                    "by_origin": [
                        {
                            "label": k,
                            "total": v["total"],
                            "won": v["won"],
                            "rate_pct": round((v["won"] / v["total"]) * 100, 1) if v["total"] else 0.0,
                        }
                        for k, v in sorted(origin_stats.items(), key=lambda x: -x[1]["total"])
                    ],
                    "by_product": [
                        {
                            "label": k,
                            "total": v["total"],
                            "won": v["won"],
                            "rate_pct": round((v["won"] / v["total"]) * 100, 1) if v["total"] else 0.0,
                        }
                        for k, v in sorted(product_stats.items(), key=lambda x: -x[1]["total"])
                    ],
                    "loss_reasons": [{"label": k, "value": v} for k, v in loss_reasons.items()],
                },
                "columns": ["Etapa do Funil", "Quantidade de Leads", "% da Carteira"],
                "rows": funnel_rows,
            }

    raise ValueError(f"Tipo de relatório desconhecido: {report_type}")


def export_report_csv(
    report_type: str,
    db_path: Path | str = DEFAULT_DB_PATH,
    start_date: str | None = None,
    end_date: str | None = None,
) -> bytes:
    report = generate_report(report_type, db_path, start_date, end_date)
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter=";")
    writer.writerow([report["title"], f"Gerado em: {report['generated_at']}"])
    writer.writerow([])
    writer.writerow(report["columns"])
    for row in report["rows"]:
        writer.writerow(row)
    return buf.getvalue().encode("utf-8-sig")


def export_report_xlsx(
    report_type: str,
    db_path: Path | str = DEFAULT_DB_PATH,
    start_date: str | None = None,
    end_date: str | None = None,
) -> bytes:
    report = generate_report(report_type, db_path, start_date, end_date)
    wb = Workbook()
    ws = wb.active
    ws.title = report_type.capitalize()[:31]

    title_font = Font(name="Calibri", size=14, bold=True, color="0B172A")
    sub_font = Font(name="Calibri", size=10, italic=True, color="5B6472")
    header_fill = PatternFill(start_color="2563EB", end_color="2563EB", fill_type="solid")
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")

    ws["A1"] = f"NEXO — {report['title']}"
    ws["A1"].font = title_font
    ws["A2"] = f"Gerado em: {report['generated_at']}"
    ws["A2"].font = sub_font

    start_row = 4
    for col_idx, col_name in enumerate(report["columns"], start=1):
        cell = ws.cell(row=start_row, column=col_idx, value=col_name)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="left", vertical="center")

    for r_offset, row_vals in enumerate(report["rows"], start=1):
        row_num = start_row + r_offset
        for c_idx, val in enumerate(row_vals, start=1):
            ws.cell(row=row_num, column=c_idx, value=val)

    # Aba de resumo
    ws_sum = wb.create_sheet(title="Resumo")
    ws_sum["A1"] = report["title"]
    ws_sum["A1"].font = title_font
    ws_sum["A3"] = "Indicador"
    ws_sum["B3"] = "Valor"
    ws_sum["A3"].fill = header_fill
    ws_sum["A3"].font = header_font
    ws_sum["B3"].fill = header_fill
    ws_sum["B3"].font = header_font
    for idx, (k, v) in enumerate(report["summary"].items(), start=4):
        ws_sum.cell(row=idx, column=1, value=k)
        ws_sum.cell(row=idx, column=2, value=v)

    for sheet in (ws, ws_sum):
        for col in sheet.columns:
            max_len = 0
            col_letter = get_column_letter(col[0].column)
            for cell in col:
                text = str(cell.value or "")
                if len(text) > max_len:
                    max_len = len(text)
            sheet.column_dimensions[col_letter].width = min(max(max_len + 4, 14), 48)

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()

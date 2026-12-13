"""Testes de integração da API, persistência SQLite, LGPD, relatórios e XLSX."""

import io
import json
import tempfile
import unittest
from pathlib import Path

from openpyxl import load_workbook

from backend import api, db


class TestNexoApi(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp_dir.name) / "test_nexo.db"
        db.init_db(self.db_path, seed_demo=True)

    def tearDown(self) -> None:
        self.tmp_dir.cleanup()

    def call_api(self, method: str, path: str, body: dict | None = None):
        raw = json.dumps(body).encode("utf-8") if body is not None else b""
        status, headers, resp_bytes = api.dispatch(method, path, raw, self.db_path)
        if "application/json" in headers.get("Content-Type", ""):
            return status, headers, json.loads(resp_bytes.decode("utf-8"))
        return status, headers, resp_bytes

    def test_bootstrap_and_dashboard(self) -> None:
        st, _, boot = self.call_api("GET", "/api/bootstrap")
        self.assertEqual(st, 200)
        self.assertEqual(len(boot["stages"]), 9)
        self.assertTrue(boot["has_demo_data"])

        st2, _, dash = self.call_api("GET", "/api/dashboard")
        self.assertEqual(st2, 200)
        self.assertEqual(dash["kpis"]["total_clients"], 10)
        self.assertEqual(len(dash["monthly_sales_chart"]), 6)

    def test_client_crud_stage_interactions_and_lgpd_block(self) -> None:
        # Bloqueio LGPD ao tentar inserir padrão de CPF
        st_bad, _, err = self.call_api(
            "POST",
            "/api/clients",
            {"name": "Teste LGPD", "notes": "CPF 123.456.789-00"},
        )
        self.assertEqual(st_bad, 400)
        self.assertIn("LGPD", err["error"])

        # Criar cliente válido
        st, _, created = self.call_api(
            "POST",
            "/api/clients",
            {
                "name": "Cliente Fictício Teste",
                "phone": "(11) 98888-0000",
                "origin": "WhatsApp",
                "product_interest": "Portabilidade",
                "stage": "Novo lead",
                "next_followup_at": "2026-12-20T10:00",
            },
        )
        self.assertEqual(st, 201)
        cid = created["client"]["id"]

        # Mover etapa no Kanban
        st_mv, _, moved = self.call_api("PATCH", f"/api/clients/{cid}/stage", {"stage": "Simulação realizada"})
        self.assertEqual(st_mv, 200)
        self.assertEqual(moved["client"]["stage"], "Simulação realizada")

        # Registrar interação
        st_int, _, int_res = self.call_api(
            "POST",
            f"/api/clients/{cid}/interactions",
            {"channel": "WhatsApp", "summary": "Enviada explicação de portabilidade."},
        )
        self.assertEqual(st_int, 201)
        self.assertEqual(int_res["interaction"]["channel"], "WhatsApp")

        # Excluir cliente
        st_del, _, _ = self.call_api("DELETE", f"/api/clients/{cid}")
        self.assertEqual(st_del, 200)

    def test_simulations_never_mix_with_closed_sales(self) -> None:
        _, _, dash_before = self.call_api("GET", "/api/dashboard")
        prod_before = dash_before["kpis"]["monthly_production"]

        st, _, _ = self.call_api(
            "POST",
            "/api/proposals",
            {
                "record_type": "Simulação",
                "label": "Simulação alta isolada",
                "product": "Consignado",
                "requested_value": 500000,
                "financed_value": 500000,
                "monthly_rate_pct": 1.7,
                "term_months": 72,
                "installment": 12000,
                "total_paid": 864000,
            },
        )
        self.assertEqual(st, 201)

        _, _, dash_after = self.call_api("GET", "/api/dashboard")
        self.assertEqual(dash_after["kpis"]["monthly_production"], prod_before)

    def test_sales_manual_commission_and_reports_export(self) -> None:
        st, _, s_res = self.call_api(
            "POST",
            "/api/sales",
            {
                "client_name": "Comprador Exemplo",
                "product": "Consignado",
                "partner_bank": "Banco Exemplo",
                "operation_value": 20000,
                "sale_date": db.today_str(),
                "commission_rate": 3.0,
                "received_commission_value": 0,
            },
        )
        self.assertEqual(st, 201)
        self.assertEqual(s_res["sale"]["expected_commission_cents"], 60000)

        for rtype in ("clientes", "vendas", "produtividade", "followups", "conversao"):
            st_r, _, rep = self.call_api("GET", f"/api/reports/{rtype}")
            self.assertEqual(st_r, 200)
            self.assertIn("columns", rep)

            st_csv, h_csv, csv_bytes = self.call_api("GET", f"/api/reports/{rtype}/export.csv")
            self.assertEqual(st_csv, 200)
            self.assertIn("text/csv", h_csv["Content-Type"])
            self.assertTrue(len(csv_bytes) > 20)

            st_xlsx, h_xlsx, xlsx_bytes = self.call_api("GET", f"/api/reports/{rtype}/export.xlsx")
            self.assertEqual(st_xlsx, 200)
            self.assertIn("spreadsheetml", h_xlsx["Content-Type"])
            wb = load_workbook(io.BytesIO(xlsx_bytes))
            self.assertGreaterEqual(len(wb.sheetnames), 2)

    def test_assistant_analyzer_and_backup_roundtrip(self) -> None:
        st_a, _, analysis = self.call_api(
            "POST",
            "/api/assistant/analyze",
            {
                "situation_text": "Tenho medo de golpe e achei os juros altos, vou pensar.",
                "client_name": "Dona Lúcia",
                "product": "Portabilidade",
                "tone": "Acolhedor",
            },
        )
        self.assertEqual(st_a, 200)
        self.assertIn("Offline", analysis["engine_mode"])
        self.assertTrue(len(analysis["suggested_replies"]) >= 2)

        # Backup export & clear demo & import back
        st_bk, _, bk_json = self.call_api("GET", "/api/backup/export.json")
        self.assertEqual(st_bk, 200)

        st_clr, _, clr_res = self.call_api("POST", "/api/demo/clear")
        self.assertEqual(st_clr, 200)
        self.assertGreater(clr_res["removed"]["clients_removed"], 0)

        _, _, dash_empty = self.call_api("GET", "/api/dashboard")
        self.assertEqual(dash_empty["kpis"]["total_clients"], 0)

        st_imp, _, _ = self.call_api("POST", "/api/backup/import", bk_json)
        self.assertEqual(st_imp, 200)
        _, _, dash_restored = self.call_api("GET", "/api/dashboard")
        self.assertEqual(dash_restored["kpis"]["total_clients"], 10)

    def test_lgpd_opt_out_export_and_anonymization(self) -> None:
        st_c, _, res_c = self.call_api(
            "POST",
            "/api/clients",
            {
                "name": "Titular LGPD Teste",
                "phone": "(11) 98888-7777",
                "product_interest": "Consignado",
                "consent_basis": "Consentimento expresso",
                "opt_out": True,
                "last_contact_at": "2020-01-01T10:00",
            },
        )
        self.assertEqual(st_c, 201)
        cid = res_c["client"]["id"]
        self.assertEqual(res_c["client"]["consent_basis"], "Consentimento expresso")
        self.assertEqual(res_c["client"]["opt_out"], 1)

        # Cliente com opt_out não deve entrar em alertas de inatividade
        _, _, boot = self.call_api("GET", "/api/bootstrap")
        stale_ids = [c["id"] for c in boot["notifications"]["stale_clients"]]
        self.assertNotIn(cid, stale_ids)

        # Registra venda vinculada ao titular
        st_s, _, sale_res = self.call_api(
            "POST",
            "/api/sales",
            {
                "client_id": cid,
                "product": "Consignado",
                "partner_bank": "Banco Parceiro Teste",
                "operation_value": 10000,
                "sale_date": "2026-12-13",
                "notes": "Detalhe pessoal teste",
            },
        )
        self.assertEqual(st_s, 201)
        sid = sale_res["sale"]["id"]

        # Exportação individual (portabilidade LGPD)
        st_exp, _, exp = self.call_api("GET", f"/api/clients/{cid}/export")
        self.assertEqual(st_exp, 200)
        self.assertEqual(exp["client"]["id"], cid)
        self.assertEqual(len(exp["sales"]), 1)

        # Exclusão do titular deve anonimizar a venda preservando o financeiro
        st_del, _, _ = self.call_api("DELETE", f"/api/clients/{cid}")
        self.assertEqual(st_del, 200)

        _, _, sales_after = self.call_api("GET", "/api/sales")
        target = next(s for s in sales_after["sales"] if s["id"] == sid)
        self.assertEqual(target["client_name"], "Titular excluído (LGPD)")
        self.assertEqual(target["notes"], "")
        self.assertEqual(target["operation_cents"], 1000000)


if __name__ == "__main__":
    unittest.main()

"""Testes de verificação matemática para o motor financeiro."""

import unittest
from decimal import Decimal

from backend import finance


class TestFinanceEngine(unittest.TestCase):
    def test_zero_interest_price(self) -> None:
        res = finance.simulate_loan(
            requested_value=12000,
            monthly_rate_pct=0,
            term_months=12,
        )
        self.assertEqual(res["installment"], 1000.00)
        self.assertEqual(res["total_paid"], 12000.00)
        self.assertEqual(res["total_interest"], 0.00)
        self.assertEqual(res["cet_source"], "Não informado")
        self.assertIsNone(res["cet_monthly_pct"])

    def test_price_consistency_via_present_value(self) -> None:
        res = finance.simulate_loan(
            requested_value=10000,
            monthly_rate_pct=1.75,
            term_months=72,
        )
        pmt = Decimal(str(res["installment"]))
        i = Decimal("0.0175")
        n = 72
        # Verifica por valor presente: PV_reconstruido = sum(PMT / (1+i)^t)
        pv_check = sum(pmt / ((Decimal(1) + i) ** t) for t in range(1, n + 1))
        self.assertAlmostEqual(float(pv_check), 10000.0, delta=0.50)
        self.assertEqual(res["schedule"][-1]["balance"], 0.0)
        self.assertIn("Simulação matemática estimativa", res["disclaimer"])

    def test_separation_between_nominal_rate_and_cet(self) -> None:
        # Caso 1: custos adicionais informados (financiado > solicitado) sem CET manual
        res_est = finance.simulate_loan(
            requested_value=10000,
            financed_value=10500,
            monthly_rate_pct=1.60,
            term_months=48,
        )
        self.assertEqual(res_est["additional_costs"], 500.0)
        self.assertGreater(res_est["cet_monthly_pct"], res_est["monthly_rate_pct"])
        self.assertIn("Estimado sobre custos informados", res_est["cet_source"])

        # Caso 2: CET informado manualmente preservado sem sobrescrita
        res_man = finance.simulate_loan(
            requested_value=10000,
            monthly_rate_pct=1.60,
            term_months=48,
            cet_monthly_pct=1.88,
            cet_annual_pct=25.05,
        )
        self.assertEqual(res_man["cet_monthly_pct"], 1.88)
        self.assertEqual(res_man["cet_annual_pct"], 25.05)
        self.assertEqual(res_man["cet_source"], "Informado manualmente")

    def test_compare_proposals(self) -> None:
        cmp_res = finance.compare_proposals([
            {"label": "Banco A", "requested_value": 15000, "monthly_rate_pct": 1.85, "term_months": 72},
            {"label": "Banco B", "requested_value": 15000, "monthly_rate_pct": 1.55, "term_months": 60},
        ])
        self.assertEqual(cmp_res["highlights"]["lowest_total_label"], "Banco B")
        self.assertEqual(cmp_res["highlights"]["lowest_installment_label"], "Banco A")
        self.assertGreater(cmp_res["highlights"]["max_total_difference"], 0)

    def test_portability_savings_and_elongation_warning(self) -> None:
        res_save = finance.analyze_portability(
            current_balance=18000,
            current_installment=580,
            remaining_months=48,
            new_monthly_rate_pct=1.45,
            new_term_months=48,
        )
        self.assertTrue(res_save["comparison"]["is_economical_total"])
        self.assertGreater(res_save["comparison"]["monthly_savings"], 0)
        self.assertEqual(res_save["warnings"], [])

        res_long = finance.analyze_portability(
            current_balance=18000,
            current_installment=580,
            remaining_months=36,
            new_monthly_rate_pct=1.65,
            new_term_months=72,
        )
        self.assertTrue(any("maior que o prazo restante" in w for w in res_long["warnings"]))

    def test_invalid_inputs_rejected(self) -> None:
        with self.assertRaises(ValueError):
            finance.simulate_loan(requested_value=0, monthly_rate_pct=1.5, term_months=12)
        with self.assertRaises(ValueError):
            finance.simulate_loan(requested_value=5000, financed_value=4000, monthly_rate_pct=1.5, term_months=12)
        with self.assertRaises(ValueError):
            finance.simulate_loan(requested_value=5000, monthly_rate_pct=-1, term_months=12)


if __name__ == "__main__":
    unittest.main()

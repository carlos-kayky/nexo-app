"""Motor de cálculos financeiros verificados para o NEXO.

Princípios:
- Aritmética decimal exata (Decimal) para evitar erros de ponto flutuante.
- Diferenciação explícita entre Taxa de Juros Nominal e CET.
- Nenhum parâmetro bancário ou taxa é inventado; tudo parte de entradas explícitas.
- Toda saída deixa claro que simulação é estimativa e não aprovação formal.
"""

from __future__ import annotations

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

CENT = Decimal("0.01")
RATE_PREC = Decimal("0.0001")
SIMULATION_DISCLAIMER = (
    "Simulação matemática estimativa (Sistema Price). Não constitui proposta oficial "
    "de banco parceiro nem aprovação de crédito."
)


def _to_decimal(value: Any, field_name: str) -> Decimal:
    if value is None or value == "":
        raise ValueError(f"O campo '{field_name}' é obrigatório.")
    try:
        return Decimal(str(value).replace(",", "."))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Valor numérico inválido para '{field_name}'.") from exc


def _optional_decimal(value: Any, field_name: str) -> Decimal | None:
    if value is None or str(value).strip() == "":
        return None
    return _to_decimal(value, field_name)


def _q_money(val: Decimal) -> Decimal:
    return val.quantize(CENT, rounding=ROUND_HALF_UP)


def _q_rate(val: Decimal) -> Decimal:
    return val.quantize(RATE_PREC, rounding=ROUND_HALF_UP)


def _price_installment(principal: Decimal, monthly_rate_dec: Decimal, term_months: int) -> Decimal:
    if term_months < 1:
        raise ValueError("O prazo deve ser de pelo menos 1 mês.")
    if monthly_rate_dec == 0:
        return principal / Decimal(term_months)
    factor = (Decimal(1) + monthly_rate_dec) ** term_months
    pmt = principal * (monthly_rate_dec * factor) / (factor - Decimal(1))
    return pmt


def _solve_implied_monthly_rate(present_value: Decimal, installment: Decimal, term_months: int) -> Decimal:
    """Resolve a taxa mensal efetiva implícita via busca binária (PV vs. PMT * n)."""
    if present_value <= 0 or installment <= 0 or term_months < 1:
        return Decimal("0")
    if installment * Decimal(term_months) <= present_value:
        return Decimal("0")

    low = Decimal("0")
    high = Decimal("1.0")  # 100% a.m. teto de busca
    while _price_installment(present_value, high, term_months) < installment and high < Decimal("10"):
        high *= Decimal("2")

    for _ in range(80):
        mid = (low + high) / Decimal("2")
        pmt_mid = _price_installment(present_value, mid, term_months)
        if pmt_mid < installment:
            low = mid
        else:
            high = mid
    return (low + high) / Decimal("2")


def _annualize_monthly_rate(monthly_rate_dec: Decimal) -> Decimal:
    return (((Decimal(1) + monthly_rate_dec) ** 12) - Decimal(1)) * Decimal(100)


def simulate_loan(
    requested_value: Any,
    monthly_rate_pct: Any,
    term_months: Any,
    financed_value: Any = None,
    cet_monthly_pct: Any = None,
    cet_annual_pct: Any = None,
    include_schedule: bool = True,
) -> dict[str, Any]:
    req = _to_decimal(requested_value, "Valor solicitado")
    rate_pct = _to_decimal(monthly_rate_pct, "Taxa mensal (%)")
    try:
        term = int(term_months)
    except (TypeError, ValueError) as exc:
        raise ValueError("O prazo (meses) deve ser um número inteiro.") from exc

    fin = _optional_decimal(financed_value, "Valor financiado")
    if fin is None:
        fin = req

    if req <= 0:
        raise ValueError("O valor solicitado deve ser maior que zero.")
    if fin < req:
        raise ValueError("O valor financiado não pode ser menor que o valor solicitado.")
    if rate_pct < 0 or rate_pct > Decimal("50"):
        raise ValueError("A taxa mensal deve estar entre 0% e 50% ao mês.")
    if term < 1 or term > 480:
        raise ValueError("O prazo deve estar entre 1 e 480 meses.")

    cet_m = _optional_decimal(cet_monthly_pct, "CET mensal (%)")
    cet_a = _optional_decimal(cet_annual_pct, "CET anual (%)")
    if cet_m is not None and cet_m < 0:
        raise ValueError("O CET mensal não pode ser negativo.")
    if cet_a is not None and cet_a < 0:
        raise ValueError("O CET anual não pode ser negativo.")

    i = rate_pct / Decimal(100)
    raw_pmt = _price_installment(fin, i, term)
    pmt = _q_money(raw_pmt)
    total_paid = _q_money(pmt * Decimal(term))
    additional_costs = _q_money(fin - req)
    total_interest = _q_money(total_paid - fin)
    total_cost_over_requested = _q_money(total_paid - req)
    annual_nominal_pct = _q_rate(_annualize_monthly_rate(i))

    # Separação rigorosa entre Juros Nominais e CET
    cet_source = "Não informado"
    effective_cet_monthly = None
    effective_cet_annual = None

    if cet_m is not None or cet_a is not None:
        cet_source = "Informado manualmente"
        if cet_m is not None:
            effective_cet_monthly = _q_rate(cet_m)
        if cet_a is not None:
            effective_cet_annual = _q_rate(cet_a)
        elif effective_cet_monthly is not None:
            effective_cet_annual = _q_rate(_annualize_monthly_rate(effective_cet_monthly / Decimal(100)))
    elif additional_costs > 0:
        implied_m = _solve_implied_monthly_rate(req, pmt, term)
        effective_cet_monthly = _q_rate(implied_m * Decimal(100))
        effective_cet_annual = _q_rate(_annualize_monthly_rate(implied_m) * Decimal(1))
        cet_source = "Estimado sobre custos informados (valor financiado > solicitado)"

    schedule: list[dict[str, Any]] = []
    if include_schedule:
        balance = fin
        for month in range(1, term + 1):
            interest_part = _q_money(balance * i)
            if month == term:
                amort_part = balance
                installment_row = _q_money(amort_part + interest_part)
                balance = Decimal("0.00")
            else:
                installment_row = pmt
                amort_part = _q_money(installment_row - interest_part)
                balance = _q_money(balance - amort_part)
                if balance < 0:
                    balance = Decimal("0.00")
            schedule.append(
                {
                    "month": month,
                    "installment": float(installment_row),
                    "interest": float(interest_part),
                    "amortization": float(amort_part),
                    "balance": float(balance),
                }
            )

    return {
        "requested_value": float(_q_money(req)),
        "financed_value": float(_q_money(fin)),
        "additional_costs": float(additional_costs),
        "monthly_rate_pct": float(_q_rate(rate_pct)),
        "annual_nominal_rate_pct": float(annual_nominal_pct),
        "term_months": term,
        "installment": float(pmt),
        "total_paid": float(total_paid),
        "total_interest": float(total_interest),
        "total_cost_over_requested": float(total_cost_over_requested),
        "cet_monthly_pct": float(effective_cet_monthly) if effective_cet_monthly is not None else None,
        "cet_annual_pct": float(effective_cet_annual) if effective_cet_annual is not None else None,
        "cet_source": cet_source,
        "schedule": schedule,
        "disclaimer": SIMULATION_DISCLAIMER,
    }


def compare_proposals(scenarios: list[dict[str, Any]]) -> dict[str, Any]:
    if not isinstance(scenarios, list) or len(scenarios) < 2:
        raise ValueError("Informe ao menos 2 cenários para comparação.")
    if len(scenarios) > 4:
        raise ValueError("É possível comparar até 4 cenários por vez.")

    evaluated: list[dict[str, Any]] = []
    for idx, sc in enumerate(scenarios, start=1):
        label = str(sc.get("label") or f"Cenário {idx}").strip()
        partner_bank = str(sc.get("partner_bank") or "").strip()
        sim = simulate_loan(
            requested_value=sc.get("requested_value"),
            financed_value=sc.get("financed_value"),
            monthly_rate_pct=sc.get("monthly_rate_pct"),
            term_months=sc.get("term_months"),
            cet_monthly_pct=sc.get("cet_monthly_pct"),
            cet_annual_pct=sc.get("cet_annual_pct"),
            include_schedule=False,
        )
        sim["label"] = label
        sim["partner_bank"] = partner_bank
        evaluated.append(sim)

    lowest_installment = min(evaluated, key=lambda x: x["installment"])
    lowest_total = min(evaluated, key=lambda x: x["total_paid"])
    highest_total = max(evaluated, key=lambda x: x["total_paid"])

    savings_vs_highest = round(highest_total["total_paid"] - lowest_total["total_paid"], 2)

    return {
        "scenarios": evaluated,
        "highlights": {
            "lowest_installment_label": lowest_installment["label"],
            "lowest_installment_value": lowest_installment["installment"],
            "lowest_total_label": lowest_total["label"],
            "lowest_total_value": lowest_total["total_paid"],
            "max_total_difference": savings_vs_highest,
        },
        "disclaimer": SIMULATION_DISCLAIMER,
    }


def analyze_portability(
    current_balance: Any,
    current_installment: Any,
    remaining_months: Any,
    new_monthly_rate_pct: Any,
    new_term_months: Any = None,
    extra_cash: Any = 0,
) -> dict[str, Any]:
    balance = _to_decimal(current_balance, "Saldo devedor atual")
    cur_pmt = _to_decimal(current_installment, "Parcela atual")
    extra = _optional_decimal(extra_cash, "Troco / valor adicional") or Decimal("0")

    try:
        rem_months = int(remaining_months)
    except (TypeError, ValueError) as exc:
        raise ValueError("O prazo restante deve ser um número inteiro.") from exc

    if new_term_months is None or str(new_term_months).strip() == "":
        new_term = rem_months
    else:
        try:
            new_term = int(new_term_months)
        except (TypeError, ValueError) as exc:
            raise ValueError("O novo prazo deve ser um número inteiro.") from exc

    if balance <= 0 or cur_pmt <= 0:
        raise ValueError("Saldo devedor e parcela atual devem ser maiores que zero.")
    if rem_months < 1 or rem_months > 480:
        raise ValueError("Prazo restante inválido.")
    if extra < 0:
        raise ValueError("Valor adicional (troco) não pode ser negativo.")

    new_principal = balance + extra
    sim = simulate_loan(
        requested_value=new_principal,
        financed_value=new_principal,
        monthly_rate_pct=new_monthly_rate_pct,
        term_months=new_term,
        include_schedule=False,
    )

    current_total_remaining = _q_money(cur_pmt * Decimal(rem_months))
    new_pmt = Decimal(str(sim["installment"]))
    new_total = Decimal(str(sim["total_paid"]))

    monthly_difference = _q_money(cur_pmt - new_pmt)
    # Se há troco, compara custo total líquido descontando o recurso novo recebido
    net_total_difference = _q_money(current_total_remaining - (new_total - extra))

    # Taxa implícita estimada do contrato atual (informativa)
    implied_cur_rate_dec = _solve_implied_monthly_rate(balance, cur_pmt, rem_months)
    implied_cur_rate_pct = _q_rate(implied_cur_rate_dec * Decimal(100))

    warnings: list[str] = []
    if new_term > rem_months:
        warnings.append(
            f"Atenção: o novo prazo ({new_term} meses) é maior que o prazo restante atual ({rem_months} meses). "
            "Verifique se o alongamento aumenta o total pago mesmo com parcela menor."
        )
    if net_total_difference < 0:
        warnings.append(
            "O custo total projetado supera o saldo restante do contrato atual. Avalie se há vantagem real para o cliente."
        )
    if extra > 0:
        warnings.append(
            "Operação inclui recurso adicional (troco/refinanciamento associado), que aumenta o principal financiado."
        )

    return {
        "current_contract": {
            "balance": float(_q_money(balance)),
            "installment": float(_q_money(cur_pmt)),
            "remaining_months": rem_months,
            "total_remaining": float(current_total_remaining),
            "implied_monthly_rate_pct": float(implied_cur_rate_pct),
        },
        "new_scenario": {
            "financed_principal": float(_q_money(new_principal)),
            "extra_cash": float(_q_money(extra)),
            "monthly_rate_pct": sim["monthly_rate_pct"],
            "term_months": new_term,
            "installment": sim["installment"],
            "total_paid": sim["total_paid"],
        },
        "comparison": {
            "monthly_savings": float(monthly_difference),
            "net_total_savings": float(net_total_difference),
            "term_delta_months": new_term - rem_months,
            "is_economical_total": net_total_difference > 0,
        },
        "warnings": warnings,
        "disclaimer": SIMULATION_DISCLAIMER,
    }

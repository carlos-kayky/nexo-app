/**
 * Motor de cálculos financeiros verificados no navegador (espelho exato de backend/finance.py).
 * - Separa explicitamente Taxa Nominal de CET.
 * - Não inventa taxas bancárias nem aprovações.
 */

export const SIMULATION_DISCLAIMER =
  "Simulação matemática estimativa (Sistema Price). Não constitui proposta oficial de banco parceiro nem aprovação de crédito.";

function round2(val) {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

function round4(val) {
  return Math.round((val + Number.EPSILON) * 10000) / 10000;
}

function parseReqNum(val, label) {
  if (val === null || val === undefined || String(val).trim() === "") {
    throw new Error(`O campo '${label}' é obrigatório.`);
  }
  const num = Number(String(val).replace(",", "."));
  if (!Number.isFinite(num)) {
    throw new Error(`Valor numérico inválido para '${label}'.`);
  }
  return num;
}

function parseOptNum(val, label) {
  if (val === null || val === undefined || String(val).trim() === "") {
    return null;
  }
  return parseReqNum(val, label);
}

function priceInstallment(principal, monthlyRateDec, termMonths) {
  if (termMonths < 1) {
    throw new Error("O prazo deve ser de pelo menos 1 mês.");
  }
  if (monthlyRateDec === 0) {
    return principal / termMonths;
  }
  const factor = Math.pow(1 + monthlyRateDec, termMonths);
  return (principal * (monthlyRateDec * factor)) / (factor - 1);
}

function solveImpliedMonthlyRate(presentValue, installment, termMonths) {
  if (presentValue <= 0 || installment <= 0 || termMonths < 1) return 0;
  if (installment * termMonths <= presentValue) return 0;
  let low = 0;
  let high = 1.0;
  while (priceInstallment(presentValue, high, termMonths) < installment && high < 10) {
    high *= 2;
  }
  for (let iter = 0; iter < 80; iter += 1) {
    const mid = (low + high) / 2;
    if (priceInstallment(presentValue, mid, termMonths) < installment) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return (low + high) / 2;
}

function annualizeRate(monthlyRateDec) {
  return (Math.pow(1 + monthlyRateDec, 12) - 1) * 100;
}

export function simulateLoan({
  requested_value,
  financed_value = null,
  monthly_rate_pct,
  term_months,
  cet_monthly_pct = null,
  cet_annual_pct = null,
  include_schedule = true,
}) {
  const req = parseReqNum(requested_value, "Valor solicitado");
  const ratePct = parseReqNum(monthly_rate_pct, "Taxa mensal (%)");
  const term = parseInt(term_months, 10);
  if (!Number.isInteger(term)) {
    throw new Error("O prazo (meses) deve ser um número inteiro.");
  }
  let fin = parseOptNum(financed_value, "Valor financiado");
  if (fin === null) fin = req;

  if (req <= 0) throw new Error("O valor solicitado deve ser maior que zero.");
  if (fin < req) throw new Error("O valor financiado não pode ser menor que o valor solicitado.");
  if (ratePct < 0 || ratePct > 50) throw new Error("A taxa mensal deve estar entre 0% e 50% ao mês.");
  if (term < 1 || term > 480) throw new Error("O prazo deve estar entre 1 e 480 meses.");

  const cetM = parseOptNum(cet_monthly_pct, "CET mensal (%)");
  const cetA = parseOptNum(cet_annual_pct, "CET anual (%)");
  if (cetM !== null && cetM < 0) throw new Error("O CET mensal não pode ser negativo.");
  if (cetA !== null && cetA < 0) throw new Error("O CET anual não pode ser negativo.");

  const i = ratePct / 100;
  const pmt = round2(priceInstallment(fin, i, term));
  const totalPaid = round2(pmt * term);
  const additionalCosts = round2(fin - req);
  const totalInterest = round2(totalPaid - fin);
  const totalCostOverReq = round2(totalPaid - req);
  const annualNominalPct = round4(annualizeRate(i));

  let cetSource = "Não informado";
  let effectiveCetMonthly = null;
  let effectiveCetAnnual = null;

  if (cetM !== null || cetA !== null) {
    cetSource = "Informado manualmente";
    if (cetM !== null) effectiveCetMonthly = round4(cetM);
    if (cetA !== null) {
      effectiveCetAnnual = round4(cetA);
    } else if (effectiveCetMonthly !== null) {
      effectiveCetAnnual = round4(annualizeRate(effectiveCetMonthly / 100));
    }
  } else if (additionalCosts > 0) {
    const implied = solveImpliedMonthlyRate(req, pmt, term);
    effectiveCetMonthly = round4(implied * 100);
    effectiveCetAnnual = round4(annualizeRate(implied));
    cetSource = "Estimado sobre custos informados (valor financiado > solicitado)";
  }

  const schedule = [];
  if (include_schedule) {
    let balance = fin;
    for (let m = 1; m <= term; m += 1) {
      const interestPart = round2(balance * i);
      let amortPart;
      let instRow;
      if (m === term) {
        amortPart = round2(balance);
        instRow = round2(amortPart + interestPart);
        balance = 0;
      } else {
        instRow = pmt;
        amortPart = round2(instRow - interestPart);
        balance = Math.max(0, round2(balance - amortPart));
      }
      schedule.push({
        month: m,
        installment: instRow,
        interest: interestPart,
        amortization: amortPart,
        balance,
      });
    }
  }

  return {
    requested_value: round2(req),
    financed_value: round2(fin),
    additional_costs: additionalCosts,
    monthly_rate_pct: round4(ratePct),
    annual_nominal_rate_pct: annualNominalPct,
    term_months: term,
    installment: pmt,
    total_paid: totalPaid,
    total_interest: totalInterest,
    total_cost_over_requested: totalCostOverReq,
    cet_monthly_pct: effectiveCetMonthly,
    cet_annual_pct: effectiveCetAnnual,
    cet_source: cetSource,
    schedule,
    disclaimer: SIMULATION_DISCLAIMER,
  };
}

export function compareProposals(scenarios) {
  if (!Array.isArray(scenarios) || scenarios.length < 2) {
    throw new Error("Informe ao menos 2 cenários para comparação.");
  }
  if (scenarios.length > 4) {
    throw new Error("É possível comparar até 4 cenários por vez.");
  }
  const evaluated = scenarios.map((sc, idx) => {
    const sim = simulateLoan({
      requested_value: sc.requested_value,
      financed_value: sc.financed_value,
      monthly_rate_pct: sc.monthly_rate_pct,
      term_months: sc.term_months,
      cet_monthly_pct: sc.cet_monthly_pct,
      cet_annual_pct: sc.cet_annual_pct,
      include_schedule: false,
    });
    sim.label = String(sc.label || `Cenário ${idx + 1}`).trim();
    sim.partner_bank = String(sc.partner_bank || "").trim();
    return sim;
  });

  const lowestInst = evaluated.reduce((a, b) => (b.installment < a.installment ? b : a));
  const lowestTotal = evaluated.reduce((a, b) => (b.total_paid < a.total_paid ? b : a));
  const highestTotal = evaluated.reduce((a, b) => (b.total_paid > a.total_paid ? b : a));

  return {
    scenarios: evaluated,
    highlights: {
      lowest_installment_label: lowestInst.label,
      lowest_installment_value: lowestInst.installment,
      lowest_total_label: lowestTotal.label,
      lowest_total_value: lowestTotal.total_paid,
      max_total_difference: round2(highestTotal.total_paid - lowestTotal.total_paid),
    },
    disclaimer: SIMULATION_DISCLAIMER,
  };
}

export function analyzePortability({
  current_balance,
  current_installment,
  remaining_months,
  new_monthly_rate_pct,
  new_term_months = null,
  extra_cash = 0,
}) {
  const balance = parseReqNum(current_balance, "Saldo devedor atual");
  const curPmt = parseReqNum(current_installment, "Parcela atual");
  const extra = parseOptNum(extra_cash, "Troco / valor adicional") ?? 0;
  const remMonths = parseInt(remaining_months, 10);
  if (!Number.isInteger(remMonths) || remMonths < 1 || remMonths > 480) {
    throw new Error("Prazo restante inválido.");
  }
  const newTerm =
    new_term_months === null || String(new_term_months).trim() === ""
      ? remMonths
      : parseInt(new_term_months, 10);
  if (!Number.isInteger(newTerm) || newTerm < 1 || newTerm > 480) {
    throw new Error("O novo prazo deve ser um número inteiro válido.");
  }
  if (balance <= 0 || curPmt <= 0) {
    throw new Error("Saldo devedor e parcela atual devem ser maiores que zero.");
  }
  if (extra < 0) {
    throw new Error("Valor adicional (troco) não pode ser negativo.");
  }

  const newPrincipal = balance + extra;
  const sim = simulateLoan({
    requested_value: newPrincipal,
    financed_value: newPrincipal,
    monthly_rate_pct: new_monthly_rate_pct,
    term_months: newTerm,
    include_schedule: false,
  });

  const currentTotalRemaining = round2(curPmt * remMonths);
  const monthlyDiff = round2(curPmt - sim.installment);
  const netTotalDiff = round2(currentTotalRemaining - (sim.total_paid - extra));
  const impliedCurRatePct = round4(solveImpliedMonthlyRate(balance, curPmt, remMonths) * 100);

  const warnings = [];
  if (newTerm > remMonths) {
    warnings.push(
      `Atenção: o novo prazo (${newTerm} meses) é maior que o prazo restante atual (${remMonths} meses). Verifique se o alongamento aumenta o total pago mesmo com parcela menor.`
    );
  }
  if (netTotalDiff < 0) {
    warnings.push(
      "O custo total projetado supera o saldo restante do contrato atual. Avalie se há vantagem real para o cliente."
    );
  }
  if (extra > 0) {
    warnings.push("Operação inclui recurso adicional (troco/refinanciamento associado), que aumenta o principal financiado.");
  }

  return {
    current_contract: {
      balance: round2(balance),
      installment: round2(curPmt),
      remaining_months: remMonths,
      total_remaining: currentTotalRemaining,
      implied_monthly_rate_pct: impliedCurRatePct,
    },
    new_scenario: {
      financed_principal: round2(newPrincipal),
      extra_cash: round2(extra),
      monthly_rate_pct: sim.monthly_rate_pct,
      term_months: newTerm,
      installment: sim.installment,
      total_paid: sim.total_paid,
    },
    comparison: {
      monthly_savings: monthlyDiff,
      net_total_savings: netTotalDiff,
      term_delta_months: newTerm - remMonths,
      is_economical_total: netTotalDiff > 0,
    },
    warnings,
    disclaimer: SIMULATION_DISCLAIMER,
  };
}

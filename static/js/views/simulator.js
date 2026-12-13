import { api, esc, formatBRL, formatCents, showToast } from "../api.js";

export async function renderSimulator(container, ctx, params = {}) {
  const { products } = ctx.bootstrap;
  const [cliRes, propRes] = await Promise.all([api("/api/clients"), api("/api/proposals")]);
  const clients = cliRes.clients;
  let savedProposals = propRes.proposals;
  let lastSimulation = null;
  let activeTab = "single";

  container.innerHTML = `
    <div class="alert alert-warning">
      <strong>Transparência Financeira Obrigatória:</strong> Esta ferramenta realiza cálculos matemáticos estimativos a partir dos parâmetros inseridos manualmente.
      <strong>Simulação ≠ Proposta Oficial ≠ Aprovação Bancária.</strong> Nunca confunda Taxa de Juros Nominal com CET (Custo Efetivo Total).
    </div>

    <div class="tabs">
      <button class="tab-btn active" data-tab="single">Simulador de Parcelas</button>
      <button class="tab-btn" data-tab="compare">Comparador de Propostas</button>
      <button class="tab-btn" data-tab="portability">Análise de Portabilidade / Refin</button>
      <button class="tab-btn" data-tab="saved">Registros Salvos (${savedProposals.length})</button>
    </div>

    <div id="sim-tab-content"></div>
  `;

  const tabContent = container.querySelector("#sim-tab-content");

  function bindTabs() {
    container.querySelectorAll(".tab-btn").forEach((b) => {
      b.addEventListener("click", () => {
        activeTab = b.dataset.tab;
        container.querySelectorAll(".tab-btn").forEach((x) => x.classList.toggle("active", x === b));
        renderActiveTab();
      });
    });
  }

  function renderActiveTab() {
    if (activeTab === "single") renderSingle();
    else if (activeTab === "compare") renderCompare();
    else if (activeTab === "portability") renderPortability();
    else renderSaved();
  }

  function renderSingle() {
    const preClientId = params.clientId ? String(params.clientId) : "";
    tabContent.innerHTML = `
      <div class="grid grid-2" style="align-items:start;">
        <div class="card">
          <h2 class="card-title" style="margin-bottom:12px;">Parâmetros da Simulação</h2>
          <form id="sim-single-form" class="form-grid">
            <div class="field">
              <label for="s-req">Valor Solicitado / Líquido (R$) *</label>
              <input id="s-req" type="number" step="0.01" min="1" class="input" value="10000.00" required />
            </div>
            <div class="field">
              <label for="s-fin">Valor Financiado c/ Custos (R$)</label>
              <input id="s-fin" type="number" step="0.01" min="1" class="input" placeholder="Igual ao solicitado se vazio" />
            </div>
            <div class="field">
              <label for="s-rate">Taxa de Juros Mensal (%) *</label>
              <input id="s-rate" type="number" step="0.0001" min="0" max="50" class="input" value="1.75" required />
            </div>
            <div class="field">
              <label for="s-term">Prazo (meses) *</label>
              <input id="s-term" type="number" min="1" max="480" class="input" value="72" required />
            </div>
            <div class="field">
              <label for="s-cet-m">CET Mensal informado (%) (opcional)</label>
              <input id="s-cet-m" type="number" step="0.0001" min="0" class="input" placeholder="Ex.: 1.92" />
            </div>
            <div class="field">
              <label for="s-cet-a">CET Anual informado (%) (opcional)</label>
              <input id="s-cet-a" type="number" step="0.0001" min="0" class="input" placeholder="Ex.: 25.60" />
            </div>
            <div class="field-full form-actions">
              <button type="submit" class="btn btn-primary">Calcular Simulação</button>
            </div>
          </form>

          <hr style="border:0;border-top:1px solid var(--border);margin:16px 0;" />

          <h3 style="font-size:14px;margin:0 0 10px;">Salvar no Histórico do CRM</h3>
          <form id="sim-save-form" class="form-grid">
            <div class="field">
              <label for="sv-type">Classificação do Registro *</label>
              <select id="sv-type" class="select">
                <option value="Simulação">Simulação (Estimativa)</option>
                <option value="Proposta oficial">Proposta oficial (Confirmada p/ cliente)</option>
              </select>
            </div>
            <div class="field">
              <label for="sv-client">Vincular ao Cliente</label>
              <select id="sv-client" class="select">
                <option value="">Sem vínculo no CRM</option>
                ${clients.map((c) => `<option value="${c.id}" ${String(c.id) === preClientId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label for="sv-label">Identificação *</label>
              <input id="sv-label" class="input" placeholder="Ex.: Consignado 72x cenário base" required />
            </div>
            <div class="field">
              <label for="sv-bank">Banco Parceiro (se informado)</label>
              <input id="sv-bank" class="input" placeholder="Opcional" />
            </div>
            <div class="field">
              <label for="sv-product">Produto</label>
              <select id="sv-product" class="select">
                ${products.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("")}
              </select>
            </div>
            <div class="field" style="justify-content:flex-end;">
              <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-weight:500;">
                <input id="sv-advance" type="checkbox" checked /> Atualizar etapa do cliente no funil
              </label>
            </div>
            <div class="field-full form-actions">
              <button type="submit" class="btn btn-outline">Salvar no CRM</button>
            </div>
          </form>
        </div>

        <div id="sim-single-result" class="card">
          <p class="muted">Preencha os parâmetros e clique em <strong>Calcular Simulação</strong>.</p>
        </div>
      </div>
    `;

    async function runCalc() {
      try {
        const res = await api("/api/simulator/calculate", {
          method: "POST",
          body: {
            requested_value: tabContent.querySelector("#s-req").value,
            financed_value: tabContent.querySelector("#s-fin").value || null,
            monthly_rate_pct: tabContent.querySelector("#s-rate").value,
            term_months: tabContent.querySelector("#s-term").value,
            cet_monthly_pct: tabContent.querySelector("#s-cet-m").value || null,
            cet_annual_pct: tabContent.querySelector("#s-cet-a").value || null,
            include_schedule: true,
          },
        });
        lastSimulation = res;
        renderSingleResult(res);
      } catch (err) {
        showToast(err.message, "error");
      }
    }

    function renderSingleResult(r) {
      const resEl = tabContent.querySelector("#sim-single-result");
      const previewRows = r.schedule.slice(0, 12);
      resEl.innerHTML = `
        <div class="card-header">
          <div>
            <h2 class="card-title">Resultado da Simulação</h2>
            <p class="card-subtitle">${esc(r.disclaimer)}</p>
          </div>
        </div>

        <div class="grid grid-2" style="margin-bottom:14px;">
          <div class="kpi-card">
            <div class="kpi-label">Parcela Mensal Estimada</div>
            <div class="kpi-value" style="color:var(--primary);">${formatBRL(r.installment)}</div>
            <div class="kpi-meta">${r.term_months} parcelas</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Total Pago ao Final</div>
            <div class="kpi-value">${formatBRL(r.total_paid)}</div>
            <div class="kpi-meta">Juros totais: ${formatBRL(r.total_interest)}</div>
          </div>
        </div>

        <table class="table" style="margin-bottom:14px;">
          <tbody>
            <tr><td>Valor Solicitado (Líquido)</td><td class="tabular-nums"><strong>${formatBRL(r.requested_value)}</strong></td></tr>
            <tr><td>Valor Financiado</td><td class="tabular-nums"><strong>${formatBRL(r.financed_value)}</strong> (custos adicionais: ${formatBRL(r.additional_costs)})</td></tr>
            <tr><td>Taxa de Juros Nominal</td><td class="tabular-nums"><strong>${r.monthly_rate_pct}% a.m.</strong> (${r.annual_nominal_rate_pct}% a.a.)</td></tr>
            <tr>
              <td>CET (Custo Efetivo Total)</td>
              <td class="tabular-nums">
                ${
                  r.cet_monthly_pct !== null || r.cet_annual_pct !== null
                    ? `<strong>${r.cet_monthly_pct ?? "—"}% a.m. / ${r.cet_annual_pct ?? "—"}% a.a.</strong> <span class="badge badge-primary">${esc(r.cet_source)}</span>`
                    : `<span class="badge">${esc(r.cet_source)}</span>`
                }
              </td>
            </tr>
          </tbody>
        </table>

        <details>
          <summary style="cursor:pointer;font-weight:600;font-size:13px;">Ver tabela de amortização (primeiras ${previewRows.length} de ${r.schedule.length} parcelas)</summary>
          <div class="table-wrap" style="margin-top:8px;max-height:240px;overflow-y:auto;">
            <table class="table">
              <thead><tr><th>Mês</th><th>Parcela</th><th>Juros</th><th>Amortização</th><th>Saldo</th></tr></thead>
              <tbody>
                ${previewRows
                  .map(
                    (row) => `
                  <tr>
                    <td>${row.month}</td>
                    <td class="tabular-nums">${formatBRL(row.installment)}</td>
                    <td class="tabular-nums">${formatBRL(row.interest)}</td>
                    <td class="tabular-nums">${formatBRL(row.amortization)}</td>
                    <td class="tabular-nums">${formatBRL(row.balance)}</td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </details>
      `;
    }

    tabContent.querySelector("#sim-single-form").addEventListener("submit", (e) => {
      e.preventDefault();
      runCalc();
    });

    tabContent.querySelector("#sim-save-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!lastSimulation) {
        showToast("Calcule a simulação antes de salvar.", "warning");
        return;
      }
      try {
        const res = await api("/api/proposals", {
          method: "POST",
          body: {
            record_type: tabContent.querySelector("#sv-type").value,
            client_id: tabContent.querySelector("#sv-client").value || null,
            label: tabContent.querySelector("#sv-label").value.trim(),
            partner_bank: tabContent.querySelector("#sv-bank").value.trim(),
            product: tabContent.querySelector("#sv-product").value,
            requested_value: lastSimulation.requested_value,
            financed_value: lastSimulation.financed_value,
            monthly_rate_pct: lastSimulation.monthly_rate_pct,
            term_months: lastSimulation.term_months,
            installment: lastSimulation.installment,
            total_paid: lastSimulation.total_paid,
            cet_monthly_pct: lastSimulation.cet_monthly_pct,
            cet_annual_pct: lastSimulation.cet_annual_pct,
            advance_client_stage: tabContent.querySelector("#sv-advance").checked,
          },
        });
        savedProposals.unshift(res.proposal);
        container.querySelector('[data-tab="saved"]').textContent = `Registros Salvos (${savedProposals.length})`;
        showToast("Registro salvo no CRM com sucesso!", "success");
        await ctx.refreshBootstrap();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    runCalc();
  }

  function renderCompare() {
    tabContent.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <div class="card-header">
          <div>
            <h2 class="card-title">Comparar Condições e Propostas (Lado a Lado)</h2>
            <p class="card-subtitle">Insira até 3 cenários para identificar menor parcela e menor custo total.</p>
          </div>
          <button id="cmp-run-btn" class="btn btn-primary">Comparar Cenários</button>
        </div>

        <div class="grid grid-3">
          ${[1, 2, 3]
            .map(
              (idx) => `
            <div class="card" style="background:var(--surface-subtle);">
              <strong style="display:block;margin-bottom:8px;">Cenário ${idx} ${idx === 3 ? "(Opcional)" : ""}</strong>
              <div class="field" style="margin-bottom:8px;">
                <label>Identificação / Banco</label>
                <input class="input cmp-label" data-idx="${idx}" value="Opção ${idx}" />
              </div>
              <div class="field" style="margin-bottom:8px;">
                <label>Valor Solicitado (R$)</label>
                <input type="number" step="0.01" class="input cmp-req" data-idx="${idx}" value="${idx <= 2 ? "15000" : ""}" />
              </div>
              <div class="field" style="margin-bottom:8px;">
                <label>Valor Financiado (R$)</label>
                <input type="number" step="0.01" class="input cmp-fin" data-idx="${idx}" placeholder="Opcional" />
              </div>
              <div class="field" style="margin-bottom:8px;">
                <label>Taxa Mensal (%)</label>
                <input type="number" step="0.01" class="input cmp-rate" data-idx="${idx}" value="${idx === 1 ? "1.80" : idx === 2 ? "1.59" : ""}" />
              </div>
              <div class="field">
                <label>Prazo (meses)</label>
                <input type="number" class="input cmp-term" data-idx="${idx}" value="${idx === 1 ? "72" : idx === 2 ? "60" : ""}" />
              </div>
            </div>
          `
            )
            .join("")}
        </div>
      </div>

      <div id="cmp-result"></div>
    `;

    async function runCompare() {
      const scenarios = [];
      for (const idx of [1, 2, 3]) {
        const req = tabContent.querySelector(`.cmp-req[data-idx="${idx}"]`).value;
        const rate = tabContent.querySelector(`.cmp-rate[data-idx="${idx}"]`).value;
        const term = tabContent.querySelector(`.cmp-term[data-idx="${idx}"]`).value;
        if (req && rate !== "" && term) {
          scenarios.push({
            label: tabContent.querySelector(`.cmp-label[data-idx="${idx}"]`).value || `Opção ${idx}`,
            requested_value: req,
            financed_value: tabContent.querySelector(`.cmp-fin[data-idx="${idx}"]`).value || null,
            monthly_rate_pct: rate,
            term_months: term,
          });
        }
      }
      try {
        const res = await api("/api/simulator/compare", { method: "POST", body: { scenarios } });
        tabContent.querySelector("#cmp-result").innerHTML = `
          <div class="card">
            <div class="alert alert-info">
              Menor parcela: <strong>${esc(res.highlights.lowest_installment_label)}</strong> (${formatBRL(res.highlights.lowest_installment_value)}) •
              Menor total pago: <strong>${esc(res.highlights.lowest_total_label)}</strong> (${formatBRL(res.highlights.lowest_total_value)}) •
              Diferença total entre cenários: <strong>${formatBRL(res.highlights.max_total_difference)}</strong>
            </div>
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr><th>Cenário</th><th>Solicitado</th><th>Financiado</th><th>Taxa Mensal</th><th>Prazo</th><th>Parcela</th><th>Total Pago</th><th>Juros Totais</th></tr>
                </thead>
                <tbody>
                  ${res.scenarios
                    .map(
                      (s) => `
                    <tr>
                      <td><strong>${esc(s.label)}</strong></td>
                      <td class="tabular-nums">${formatBRL(s.requested_value)}</td>
                      <td class="tabular-nums">${formatBRL(s.financed_value)}</td>
                      <td class="tabular-nums">${s.monthly_rate_pct}% a.m.</td>
                      <td>${s.term_months}x</td>
                      <td class="tabular-nums"><strong>${formatBRL(s.installment)}</strong></td>
                      <td class="tabular-nums">${formatBRL(s.total_paid)}</td>
                      <td class="tabular-nums">${formatBRL(s.total_interest)}</td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>
        `;
      } catch (err) {
        showToast(err.message, "error");
      }
    }

    tabContent.querySelector("#cmp-run-btn").addEventListener("click", runCompare);
    runCompare();
  }

  function renderPortability() {
    tabContent.innerHTML = `
      <div class="grid grid-2" style="align-items:start;">
        <div class="card">
          <h2 class="card-title" style="margin-bottom:12px;">Analisador de Portabilidade / Refinanciamento</h2>
          <form id="port-form" class="form-grid">
            <div class="field">
              <label for="p-bal">Saldo Devedor Atual (R$) *</label>
              <input id="p-bal" type="number" step="0.01" class="input" value="18000.00" required />
            </div>
            <div class="field">
              <label for="p-cur-pmt">Parcela Atual (R$) *</label>
              <input id="p-cur-pmt" type="number" step="0.01" class="input" value="540.00" required />
            </div>
            <div class="field">
              <label for="p-rem">Parcelas Restantes *</label>
              <input id="p-rem" type="number" min="1" class="input" value="52" required />
            </div>
            <div class="field">
              <label for="p-new-rate">Nova Taxa Mensal (%) *</label>
              <input id="p-new-rate" type="number" step="0.01" class="input" value="1.55" required />
            </div>
            <div class="field">
              <label for="p-new-term">Novo Prazo (meses)</label>
              <input id="p-new-term" type="number" min="1" class="input" placeholder="Igual ao restante se vazio" />
            </div>
            <div class="field">
              <label for="p-extra">Troco / Valor Adicional (R$)</label>
              <input id="p-extra" type="number" step="0.01" min="0" class="input" value="0" />
            </div>
            <div class="field-full form-actions">
              <button type="submit" class="btn btn-primary">Analisar Vantagem</button>
            </div>
          </form>
        </div>

        <div id="port-result" class="card">
          <p class="muted">Preencha os dados do contrato atual e do novo cenário para analisar.</p>
        </div>
      </div>
    `;

    async function runPort() {
      try {
        const res = await api("/api/simulator/portability", {
          method: "POST",
          body: {
            current_balance: tabContent.querySelector("#p-bal").value,
            current_installment: tabContent.querySelector("#p-cur-pmt").value,
            remaining_months: tabContent.querySelector("#p-rem").value,
            new_monthly_rate_pct: tabContent.querySelector("#p-new-rate").value,
            new_term_months: tabContent.querySelector("#p-new-term").value || null,
            extra_cash: tabContent.querySelector("#p-extra").value || 0,
          },
        });
        const comp = res.comparison;
        tabContent.querySelector("#port-result").innerHTML = `
          <h2 class="card-title" style="margin-bottom:10px;">Comparativo do Contrato</h2>
          ${res.warnings.map((w) => `<div class="alert alert-warning">${esc(w)}</div>`).join("")}
          <div class="grid grid-2" style="margin-bottom:12px;">
            <div class="kpi-card">
              <div class="kpi-label">Diferença na Parcela</div>
              <div class="kpi-value" style="color:${comp.monthly_savings >= 0 ? "var(--success)" : "var(--danger)"};">
                ${comp.monthly_savings >= 0 ? "-" : "+"}${formatBRL(Math.abs(comp.monthly_savings))}
              </div>
              <div class="kpi-meta">Atual ${formatBRL(res.current_contract.installment)} → Nova ${formatBRL(res.new_scenario.installment)}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Economia Líquida Total</div>
              <div class="kpi-value" style="color:${comp.net_total_savings >= 0 ? "var(--success)" : "var(--danger)"};">
                ${formatBRL(comp.net_total_savings)}
              </div>
              <div class="kpi-meta">Delta de prazo: ${comp.term_delta_months >= 0 ? "+" : ""}${comp.term_delta_months} mês(es)</div>
            </div>
          </div>
          <table class="table">
            <tbody>
              <tr><td>Total Restante Atual</td><td class="tabular-nums"><strong>${formatBRL(res.current_contract.total_remaining)}</strong> (${res.current_contract.remaining_months}x)</td></tr>
              <tr><td>Taxa Implícita Estimada Atual</td><td class="tabular-nums">${res.current_contract.implied_monthly_rate_pct}% a.m.</td></tr>
              <tr><td>Novo Total Estimado</td><td class="tabular-nums"><strong>${formatBRL(res.new_scenario.total_paid)}</strong> (${res.new_scenario.term_months}x)</td></tr>
            </tbody>
          </table>
        `;
      } catch (err) {
        showToast(err.message, "error");
      }
    }

    tabContent.querySelector("#port-form").addEventListener("submit", (e) => {
      e.preventDefault();
      runPort();
    });
    runPort();
  }

  function renderSaved() {
    tabContent.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Simulações e Propostas Salvas</h2>
            <p class="card-subtitle">Registros mantidos separados das vendas concluídas.</p>
          </div>
        </div>
        ${
          savedProposals.length === 0
            ? `<p class="muted">Nenhuma simulação salva ainda.</p>`
            : `<div class="table-wrap">
                <table class="table">
                  <thead>
                    <tr><th>Tipo</th><th>Identificação</th><th>Cliente</th><th>Produto / Banco</th><th>Solicitado</th><th>Parcela</th><th>Taxa / CET</th><th>Ações</th></tr>
                  </thead>
                  <tbody>
                    ${savedProposals
                      .map(
                        (p) => `
                      <tr>
                        <td><span class="badge ${p.record_type === "Proposta oficial" ? "badge-success" : "badge-warning"}">${esc(p.record_type)}</span></td>
                        <td><strong>${esc(p.label)}</strong></td>
                        <td>${esc(p.client_name)}</td>
                        <td>${esc(p.product)} ${p.partner_bank ? `• ${esc(p.partner_bank)}` : ""}</td>
                        <td class="tabular-nums">${formatCents(p.requested_cents)}</td>
                        <td class="tabular-nums">${p.term_months}x de ${formatCents(p.installment_cents)}</td>
                        <td class="tabular-nums">${p.monthly_rate}% a.m. ${p.cet_monthly ? `/ CET ${p.cet_monthly}%` : ""}</td>
                        <td><button class="btn btn-sm btn-danger" data-del-prop="${p.id}">Excluir</button></td>
                      </tr>
                    `
                      )
                      .join("")}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    tabContent.querySelectorAll("[data-del-prop]").forEach((b) => {
      b.addEventListener("click", async () => {
        const id = Number(b.dataset.delProp);
        if (!window.confirm("Excluir este registro?")) return;
        try {
          await api(`/api/proposals/${id}`, { method: "DELETE" });
          savedProposals = savedProposals.filter((x) => x.id !== id);
          container.querySelector('[data-tab="saved"]').textContent = `Registros Salvos (${savedProposals.length})`;
          renderSaved();
          showToast("Registro excluído.", "success");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  bindTabs();
  renderActiveTab();
}

import {
  api,
  centsToDecimalStr,
  closeModal,
  esc,
  formatBRL,
  formatCents,
  formatDate,
  openModal,
  showToast,
  todayInputDate,
} from "../api.js";

export async function renderSales(container, ctx) {
  const { products } = ctx.bootstrap;
  let monthFilter = "";

  container.innerHTML = `
    <div class="alert alert-info">
      <strong>Regra de Comissões e Produção:</strong> Nenhum percentual de comissão é presumido automaticamente. Informe o percentual (%) ou o valor previsto conforme a tabela oficial vigente para cada operação concluída.
    </div>
    <div id="sales-kpis" class="grid grid-4" style="margin-bottom:16px;"></div>
    <div class="card">
      <div class="toolbar">
        <div class="toolbar-date-item">
          <label for="sales-month">Mês:</label>
          <input id="sales-month" type="month" class="input" />
        </div>
        <button id="sales-clear-month" class="btn btn-sm btn-outline">Todos os meses</button>
        <div class="toolbar-spacer"></div>
        <button id="sales-new-btn" class="btn btn-primary">+ Registrar Venda Concluída</button>
      </div>
      <div id="sales-table-wrap">Carregando vendas...</div>
    </div>
  `;

  async function loadSales() {
    const qs = monthFilter ? `?month=${encodeURIComponent(monthFilter)}` : "";
    const [salesRes, cliRes] = await Promise.all([api(`/api/sales${qs}`), api("/api/clients")]);
    const { sales, totals } = salesRes;
    const clients = cliRes.clients;

    container.querySelector("#sales-kpis").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Operações Concluídas</div>
        <div class="kpi-value">${totals.count}</div>
        <div class="kpi-meta">No filtro atual</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Produção Financeira</div>
        <div class="kpi-value">${formatBRL(totals.operation_value)}</div>
        <div class="kpi-meta">Somente vendas efetivadas</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Comissão Prevista</div>
        <div class="kpi-value">${formatBRL(totals.expected_commission)}</div>
        <div class="kpi-meta">Conforme taxas configuradas</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Comissão Recebida</div>
        <div class="kpi-value" style="color:var(--success);">${formatBRL(totals.received_commission)}</div>
        <div class="kpi-meta">A receber: ${formatBRL(totals.pending_commission)}</div>
      </div>
    `;

    const wrap = container.querySelector("#sales-table-wrap");
    if (sales.length === 0) {
      wrap.innerHTML = `<div class="empty-state"><strong>Nenhuma venda registrada</strong><span>Quando concluir uma operação, clique em "+ Registrar Venda Concluída".</span></div>`;
      return;
    }

    wrap.innerHTML = `
      <div class="table-wrap desktop-only-table">
        <table class="table">
          <thead>
            <tr>
              <th>Data</th>
              <th>Cliente</th>
              <th>Produto / Banco</th>
              <th>Operação</th>
              <th>Comissão (%)</th>
              <th>Prevista</th>
              <th>Recebida</th>
              <th>Status</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            ${sales
              .map(
                (s) => `
              <tr>
                <td>${esc(formatDate(s.sale_date))}</td>
                <td>
                  <strong>${esc(s.client_name)}</strong>
                  ${s.is_demo ? `<span class="badge badge-warning" style="margin-left:4px;">Demo</span>` : ""}
                </td>
                <td>${esc(s.product)}<div class="muted" style="font-size:11.5px;">${esc(s.partner_bank)}</div></td>
                <td class="tabular-nums"><strong>${formatCents(s.operation_cents)}</strong></td>
                <td class="tabular-nums">${s.commission_rate}%</td>
                <td class="tabular-nums">${formatCents(s.expected_commission_cents)}</td>
                <td class="tabular-nums">${formatCents(s.received_commission_cents)}</td>
                <td>
                  <span class="badge ${s.commission_status === "Recebida" ? "badge-success" : s.commission_status === "Parcial" ? "badge-warning" : "badge-primary"}">
                    ${esc(s.commission_status)}
                  </span>
                </td>
                <td>
                  <div class="row-actions">
                    <button class="btn btn-sm btn-outline" data-edit-sale="${s.id}">Editar</button>
                    <button class="btn btn-sm btn-danger" data-del-sale="${s.id}">Excluir</button>
                  </div>
                </td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
      <div class="mobile-only-cards">
        ${sales
          .map(
            (s) => `
          <div class="mobile-card">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
              <div>
                <strong>${esc(s.client_name)}</strong>
                <div class="muted" style="font-size:12px;">${esc(s.product)} • ${esc(s.partner_bank)}</div>
              </div>
              <span class="badge ${s.commission_status === "Recebida" ? "badge-success" : s.commission_status === "Parcial" ? "badge-warning" : "badge-primary"}">
                ${esc(s.commission_status)}
              </span>
            </div>
            <div style="margin-top:8px;font-size:13px;">
              Operação: <strong class="tabular-nums">${formatCents(s.operation_cents)}</strong> • Data: ${esc(formatDate(s.sale_date))}
            </div>
            <div class="muted" style="font-size:12px;margin-top:3px;">
              Comissão (${s.commission_rate}%): Prevista ${formatCents(s.expected_commission_cents)} • Recebida ${formatCents(s.received_commission_cents)}
            </div>
            <div class="mobile-card-actions">
              <button class="btn btn-sm btn-outline" data-edit-sale="${s.id}">Editar</button>
              <button class="btn btn-sm btn-danger" data-del-sale="${s.id}">Excluir</button>
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    `;

    wrap.querySelectorAll("[data-edit-sale]").forEach((b) => {
      b.addEventListener("click", () => {
        const s = sales.find((x) => x.id === Number(b.dataset.editSale));
        openSaleModal(clients, s);
      });
    });

    wrap.querySelectorAll("[data-del-sale]").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!window.confirm("Excluir este registro de venda?")) return;
        try {
          await api(`/api/sales/${b.dataset.delSale}`, { method: "DELETE" });
          showToast("Venda excluída.", "success");
          await ctx.refreshBootstrap();
          await loadSales();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function openSaleModal(clients, existing = null) {
    const isEdit = Boolean(existing);
    openModal(
      isEdit ? "Editar Venda Concluída" : "Registrar Venda Concluída",
      `
        <form id="sale-form" class="form-grid">
          <div class="field">
            <label for="sf-client-sel">Cliente do CRM (opcional)</label>
            <select id="sf-client-sel" class="select">
              <option value="">Informar nome manualmente</option>
              ${clients.map((c) => `<option value="${c.id}" ${existing?.client_id === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="sf-client-name">Nome do Cliente *</label>
            <input id="sf-client-name" class="input" required value="${esc(existing?.client_name || "")}" />
          </div>
          <div class="field">
            <label for="sf-product">Produto Vendido *</label>
            <select id="sf-product" class="select">
              ${products.map((p) => `<option value="${esc(p)}" ${existing?.product === p ? "selected" : ""}>${esc(p)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="sf-bank">Banco Parceiro / Administradora *</label>
            <input id="sf-bank" class="input" required value="${esc(existing?.partner_bank || "")}" placeholder="Ex.: Banco Parceiro" />
          </div>
          <div class="field">
            <label for="sf-op">Valor da Operação (R$) *</label>
            <input id="sf-op" type="number" step="0.01" min="1" class="input" required value="${existing ? centsToDecimalStr(existing.operation_cents) : ""}" />
          </div>
          <div class="field">
            <label for="sf-date">Data da Venda *</label>
            <input id="sf-date" type="date" class="input" required value="${esc(existing?.sale_date || todayInputDate())}" />
          </div>
          <div class="field">
            <label for="sf-rate">Percentual de Comissão (%) — manual</label>
            <input id="sf-rate" type="number" step="0.01" min="0" max="100" class="input" value="${existing ? existing.commission_rate : "0"}" />
          </div>
          <div class="field">
            <label for="sf-exp">Comissão Prevista (R$)</label>
            <input id="sf-exp" type="number" step="0.01" min="0" class="input" value="${existing ? centsToDecimalStr(existing.expected_commission_cents) : "0.00"}" />
          </div>
          <div class="field">
            <label for="sf-rec">Comissão Recebida (R$)</label>
            <input id="sf-rec" type="number" step="0.01" min="0" class="input" value="${existing ? centsToDecimalStr(existing.received_commission_cents) : "0.00"}" />
          </div>
          <div class="field">
            <label for="sf-status">Status da Comissão</label>
            <select id="sf-status" class="select">
              ${["Prevista", "Parcial", "Recebida"].map((st) => `<option value="${st}" ${existing?.commission_status === st ? "selected" : ""}>${st}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="sf-rec-date">Data do Recebimento</label>
            <input id="sf-rec-date" type="date" class="input" value="${esc(existing?.received_date || "")}" />
          </div>
          <div class="field" style="justify-content:flex-end;">
            ${!isEdit ? `<label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;"><input id="sf-win" type="checkbox" checked /> Mover cliente do CRM para "Venda concluída"</label>` : ""}
          </div>
          <div class="field field-full">
            <label for="sf-notes">Observações</label>
            <textarea id="sf-notes" class="textarea" rows="2">${esc(existing?.notes || "")}</textarea>
          </div>
          <div class="field-full form-actions">
            <button type="button" class="btn btn-outline" id="sf-cancel">Cancelar</button>
            <button type="submit" class="btn btn-primary">${isEdit ? "Salvar alterações" : "Registrar venda"}</button>
          </div>
        </form>
      `,
      (body) => {
        const selCli = body.querySelector("#sf-client-sel");
        const nameInp = body.querySelector("#sf-client-name");
        const opInp = body.querySelector("#sf-op");
        const rateInp = body.querySelector("#sf-rate");
        const expInp = body.querySelector("#sf-exp");

        selCli.addEventListener("change", () => {
          const found = clients.find((c) => String(c.id) === selCli.value);
          if (found) {
            nameInp.value = found.name;
            body.querySelector("#sf-product").value = found.product_interest;
          }
        });

        function recalcExpected() {
          const op = parseFloat(opInp.value || "0");
          const rate = parseFloat(rateInp.value || "0");
          if (!Number.isNaN(op) && !Number.isNaN(rate)) {
            expInp.value = (op * (rate / 100)).toFixed(2);
          }
        }
        opInp.addEventListener("input", recalcExpected);
        rateInp.addEventListener("input", recalcExpected);

        body.querySelector("#sf-cancel").addEventListener("click", closeModal);
        body.querySelector("#sale-form").addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const payload = {
            client_id: selCli.value || null,
            client_name: nameInp.value.trim(),
            product: body.querySelector("#sf-product").value,
            partner_bank: body.querySelector("#sf-bank").value.trim(),
            operation_value: opInp.value,
            sale_date: body.querySelector("#sf-date").value,
            commission_rate: rateInp.value || 0,
            expected_commission_value: expInp.value || 0,
            received_commission_value: body.querySelector("#sf-rec").value || 0,
            commission_status: body.querySelector("#sf-status").value,
            received_date: body.querySelector("#sf-rec-date").value,
            notes: body.querySelector("#sf-notes").value.trim(),
            mark_client_won: body.querySelector("#sf-win")?.checked ?? false,
          };
          try {
            if (isEdit) {
              await api(`/api/sales/${existing.id}`, { method: "PUT", body: payload });
              showToast("Venda atualizada!", "success");
            } else {
              await api("/api/sales", { method: "POST", body: payload });
              showToast("Venda registrada!", "success");
            }
            closeModal();
            await ctx.refreshBootstrap();
            await loadSales();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }
    );
  }

  container.querySelector("#sales-month").addEventListener("change", (e) => {
    monthFilter = e.target.value;
    loadSales();
  });
  container.querySelector("#sales-clear-month").addEventListener("click", () => {
    monthFilter = "";
    container.querySelector("#sales-month").value = "";
    loadSales();
  });
  container.querySelector("#sales-new-btn").addEventListener("click", async () => {
    const cliRes = await api("/api/clients");
    openSaleModal(cliRes.clients, null);
  });

  await loadSales();
}

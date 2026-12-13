import {
  api,
  closeModal,
  detectSensitiveData,
  esc,
  formatCents,
  formatDate,
  formatDateTime,
  nowInputDateTime,
  openModal,
  openWhatsAppChat,
  sanitizeWhatsAppPhone,
  showToast,
  stageBadgeClass,
} from "../api.js";

export function openClientFormModal(ctx, existing = null, onSaved = null) {
  const { stages, origins, products } = ctx.bootstrap;
  const isEdit = Boolean(existing);

  openModal(
    isEdit ? `Editar Cliente — ${existing.name}` : "Novo Cliente / Lead",
    `
      <div class="alert alert-info" style="font-size:12px;">
        <strong>Privacidade (LGPD):</strong> Cadastre apenas nome/identificação comercial e contato. Não insira CPF, senhas ou dados bancários.
      </div>
      <form id="client-form" class="form-grid">
        <div class="field">
          <label for="cf-name">Nome ou Identificação *</label>
          <input id="cf-name" class="input" required maxlength="140" value="${esc(existing?.name || "")}" placeholder="Ex.: Maria Oliveira" />
        </div>
        <div class="field">
          <label for="cf-phone">Telefone / WhatsApp</label>
          <input id="cf-phone" class="input" maxlength="40" value="${esc(existing?.phone || "")}" placeholder="(11) 99999-0000" />
        </div>
        <div class="field">
          <label for="cf-origin">Origem do Contato</label>
          <select id="cf-origin" class="select">
            ${origins.map((o) => `<option value="${esc(o)}" ${existing?.origin === o ? "selected" : ""}>${esc(o)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="cf-product">Produto de Interesse</label>
          <select id="cf-product" class="select">
            ${products.map((p) => `<option value="${esc(p)}" ${existing?.product_interest === p ? "selected" : ""}>${esc(p)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="cf-stage">Etapa da Negociação</label>
          <select id="cf-stage" class="select">
            ${stages.map((s) => `<option value="${esc(s)}" ${(existing?.stage || "Novo lead") === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="cf-next">Próximo Retorno</label>
          <input id="cf-next" type="datetime-local" class="input" value="${esc((existing?.next_followup_at || "").slice(0, 16))}" />
        </div>
        <div class="field">
          <label for="cf-last">Último Contato</label>
          <input id="cf-last" type="datetime-local" class="input" value="${esc((existing?.last_contact_at || nowInputDateTime()).slice(0, 16))}" />
        </div>
        <div class="field">
          <label for="cf-loss">Motivo de Perda (se etapa = Perdido)</label>
          <input id="cf-loss" class="input" value="${esc(existing?.loss_reason || "")}" placeholder="Opcional" />
        </div>
        <div class="field field-full">
          <label for="cf-notes">Observações Comerciais</label>
          <textarea id="cf-notes" class="textarea" placeholder="Necessidade do cliente, preferência de horário, objeções...">${esc(existing?.notes || "")}</textarea>
        </div>
        <div class="field-full form-actions">
          <button type="button" class="btn btn-outline" id="cf-cancel">Cancelar</button>
          <button type="submit" class="btn btn-primary">${isEdit ? "Salvar alterações" : "Cadastrar cliente"}</button>
        </div>
      </form>
    `,
    (body) => {
      body.querySelector("#cf-cancel").addEventListener("click", closeModal);
      body.querySelector("#client-form").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const notes = body.querySelector("#cf-notes").value.trim();
        const name = body.querySelector("#cf-name").value.trim();
        if (detectSensitiveData(notes) || detectSensitiveData(name)) {
          showToast("Remova padrões semelhantes a CPF ou número de cartão antes de salvar (LGPD).", "warning");
          return;
        }
        const payload = {
          name,
          phone: body.querySelector("#cf-phone").value.trim(),
          origin: body.querySelector("#cf-origin").value,
          product_interest: body.querySelector("#cf-product").value,
          stage: body.querySelector("#cf-stage").value,
          next_followup_at: body.querySelector("#cf-next").value,
          last_contact_at: body.querySelector("#cf-last").value,
          loss_reason: body.querySelector("#cf-loss").value.trim(),
          notes,
        };
        try {
          if (isEdit) {
            await api(`/api/clients/${existing.id}`, { method: "PUT", body: payload });
            showToast("Cliente atualizado!", "success");
          } else {
            await api("/api/clients", { method: "POST", body: payload });
            showToast("Cliente cadastrado com sucesso!", "success");
          }
          closeModal();
          await ctx.refreshBootstrap();
          if (typeof onSaved === "function") {
            await onSaved();
          } else {
            await ctx.reloadCurrent();
          }
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    }
  );
}

export async function openClientDetailModal(ctx, clientId, onChanged = null) {
  const detail = await api(`/api/clients/${clientId}`);
  const { client, interactions, proposals, followups } = detail;

  openModal(
    `Ficha do Cliente — ${client.name}`,
    `
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid var(--border);">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:16px;">${esc(client.name)}</strong>
            <span class="badge ${stageBadgeClass(client.stage)}">${esc(client.stage)}</span>
            ${client.is_demo ? `<span class="badge badge-warning">Demo fictício</span>` : ""}
          </div>
          <div class="muted" style="font-size:12.5px;margin-top:4px;">
            Tel: ${esc(client.phone || "Não informado")} • Origem: ${esc(client.origin)} • Produto: <strong>${esc(client.product_interest)}</strong>
          </div>
          <div class="muted" style="font-size:12px;margin-top:2px;">
            Último contato: ${esc(formatDateTime(client.last_contact_at))} • Próximo retorno: ${esc(formatDateTime(client.next_followup_at))}
          </div>
        </div>
        <div class="row-actions">
          ${
            sanitizeWhatsAppPhone(client.phone)
              ? `<button id="cd-wa-btn" class="btn btn-sm btn-whatsapp">Abrir WhatsApp</button>`
              : ""
          }
          <button id="cd-msg-btn" class="btn btn-sm btn-primary">Criar Mensagem</button>
          <button id="cd-sim-btn" class="btn btn-sm btn-outline">Simular</button>
          <button id="cd-edit-btn" class="btn btn-sm btn-outline">Editar</button>
        </div>
      </div>

      <div id="cd-wa-return" class="alert alert-info" hidden>
        <strong>Atendimento no WhatsApp aberto!</strong> Ao retornar para o aplicativo, preencha o resumo abaixo para registrar no histórico do cliente.
      </div>

      ${client.notes ? `<div class="alert alert-info" style="margin-bottom:14px;"><strong>Observações:</strong> ${esc(client.notes)}</div>` : ""}

      <div class="card" style="margin-bottom:14px;background:var(--surface-subtle);">
        <strong style="display:block;margin-bottom:8px;">Registrar Novo Atendimento / Interação</strong>
        <form id="cd-interaction-form" class="form-grid">
          <div class="field">
            <label for="cd-int-ch">Canal</label>
            <select id="cd-int-ch" class="select">
              <option>WhatsApp</option>
              <option>Ligação</option>
              <option>Presencial</option>
              <option>E-mail</option>
              <option>Outro</option>
            </select>
          </div>
          <div class="field">
            <label for="cd-int-dt">Data e Hora</label>
            <input id="cd-int-dt" type="datetime-local" class="input" value="${nowInputDateTime()}" />
          </div>
          <div class="field field-full">
            <label for="cd-int-sum">Resumo do atendimento *</label>
            <textarea id="cd-int-sum" class="textarea" rows="2" required placeholder="O que foi conversado, interesse e combinado..."></textarea>
          </div>
          <div class="field-full form-actions" style="margin-top:4px;">
            <button type="submit" class="btn btn-sm btn-primary">Registrar interação</button>
          </div>
        </form>
      </div>

      <div class="grid grid-2">
        <div>
          <h3 style="font-size:14px;margin:0 0 8px;">Histórico de Interações (${interactions.length})</h3>
          ${
            interactions.length === 0
              ? `<p class="muted">Nenhuma interação registrada.</p>`
              : `<div class="list-stack">
                  ${interactions
                    .map(
                      (i) => `
                    <div class="list-item">
                      <div>
                        <span class="badge badge-primary">${esc(i.channel)}</span>
                        <span class="muted" style="font-size:11.5px;margin-left:6px;">${esc(formatDateTime(i.occurred_at))}</span>
                        <div style="margin-top:4px;font-size:12.5px;">${esc(i.summary)}</div>
                      </div>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
          }
        </div>

        <div>
          <h3 style="font-size:14px;margin:0 0 8px;">Simulações &amp; Propostas (${proposals.length})</h3>
          ${
            proposals.length === 0
              ? `<p class="muted">Nenhuma simulação vinculada.</p>`
              : `<div class="list-stack" style="margin-bottom:14px;">
                  ${proposals
                    .map(
                      (p) => `
                    <div class="list-item">
                      <div>
                        <span class="badge ${p.record_type === "Proposta oficial" ? "badge-success" : "badge-warning"}">${esc(p.record_type)}</span>
                        <strong style="margin-left:6px;">${esc(p.label)}</strong>
                        <div class="muted" style="font-size:12px;margin-top:3px;">
                          Solicitado: ${formatCents(p.requested_cents)} • ${p.term_months}x de ${formatCents(p.installment_cents)} (${p.monthly_rate}% a.m.)
                        </div>
                      </div>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
          }

          <h3 style="font-size:14px;margin:12px 0 8px;">Follow-ups (${followups.length})</h3>
          ${
            followups.length === 0
              ? `<p class="muted">Nenhum retorno agendado.</p>`
              : `<div class="list-stack">
                  ${followups
                    .map(
                      (f) => `
                    <div class="list-item">
                      <div>
                        <strong>${esc(f.title)}</strong>
                        <div class="muted" style="font-size:12px;">${esc(formatDateTime(f.scheduled_at))} • ${f.completed ? "Concluído" : "Pendente"}</div>
                      </div>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
          }
        </div>
      </div>
    `,
    (body) => {
      body.querySelector("#cd-edit-btn").addEventListener("click", () => {
        closeModal();
        openClientFormModal(ctx, client, onChanged);
      });
      body.querySelector("#cd-wa-btn")?.addEventListener("click", () => {
        const res = openWhatsAppChat(client.phone);
        if (res.ok) {
          body.querySelector("#cd-wa-return").hidden = false;
          body.querySelector("#cd-int-ch").value = "WhatsApp";
          body.querySelector("#cd-int-sum").focus();
        }
      });
      body.querySelector("#cd-msg-btn").addEventListener("click", () => {
        closeModal();
        ctx.navigate("messages", { clientId: client.id });
      });
      body.querySelector("#cd-sim-btn").addEventListener("click", () => {
        closeModal();
        ctx.navigate("simulator", { clientId: client.id });
      });
      body.querySelector("#cd-interaction-form").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const summary = body.querySelector("#cd-int-sum").value.trim();
        if (detectSensitiveData(summary)) {
          showToast("Remova CPF ou número de cartão do resumo (LGPD).", "warning");
          return;
        }
        try {
          await api(`/api/clients/${client.id}/interactions`, {
            method: "POST",
            body: {
              channel: body.querySelector("#cd-int-ch").value,
              occurred_at: body.querySelector("#cd-int-dt").value,
              summary,
            },
          });
          showToast("Interação registrada!", "success");
          await ctx.refreshBootstrap();
          await openClientDetailModal(ctx, client.id, onChanged);
          if (typeof onChanged === "function") await onChanged();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    }
  );
}

export async function renderCRM(container, ctx) {
  const { stages, origins, products } = ctx.bootstrap;
  const state = {
    q: "",
    stage: "",
    origin: "",
    product: "",
    stale: false,
  };

  container.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <input id="crm-q" type="search" class="input" style="min-width:220px;" placeholder="Pesquisar nome, telefone, nota..." />
        <select id="crm-stage" class="select">
          <option value="">Todas as etapas</option>
          ${stages.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("")}
        </select>
        <select id="crm-origin" class="select">
          <option value="">Todas as origens</option>
          ${origins.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}
        </select>
        <select id="crm-product" class="select">
          <option value="">Todos os produtos</option>
          ${products.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("")}
        </select>
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;">
          <input id="crm-stale" type="checkbox" />
          Sem acompanhamento
        </label>
        <div class="toolbar-spacer"></div>
        <button id="crm-new-btn" class="btn btn-primary">+ Cadastrar Cliente</button>
      </div>

      <div id="crm-table-area">Carregando clientes...</div>
    </div>
  `;

  async function loadTable() {
    const params = new URLSearchParams();
    if (state.q) params.set("q", state.q);
    if (state.stage) params.set("stage", state.stage);
    if (state.origin) params.set("origin", state.origin);
    if (state.product) params.set("product", state.product);
    if (state.stale) params.set("stale", "1");

    const data = await api(`/api/clients?${params.toString()}`);
    const area = container.querySelector("#crm-table-area");

    if (data.clients.length === 0) {
      area.innerHTML = `<p class="muted">Nenhum cliente encontrado com os filtros aplicados.</p>`;
      return;
    }

    area.innerHTML = `
      <div class="muted" style="font-size:12px;margin-bottom:8px;">
        Exibindo <strong>${data.clients.length}</strong> cliente(s) • Alerta de inatividade após ${data.stale_days_threshold} dia(s) sem contato.
      </div>
      <div class="table-wrap desktop-only-table">
        <table class="table">
          <thead>
            <tr>
              <th>Cliente</th>
              <th>Contato / Origem</th>
              <th>Produto</th>
              <th>Etapa</th>
              <th>Último Contato</th>
              <th>Próximo Retorno</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            ${data.clients
              .map(
                (c) => `
              <tr>
                <td>
                  <strong>${esc(c.name)}</strong>
                  ${c.is_demo ? `<span class="badge badge-warning" style="margin-left:4px;">Demo</span>` : ""}
                  ${c.is_stale ? `<span class="badge badge-danger" style="margin-left:4px;">${c.days_without_contact}d sem contato</span>` : ""}
                  <div class="muted" style="font-size:11.5px;">${c.interaction_count} interação(ões) • ${c.proposal_count} simulação(ões)</div>
                </td>
                <td>
                  <div>${esc(c.phone || "—")}</div>
                  <div class="muted" style="font-size:11.5px;">${esc(c.origin)}</div>
                </td>
                <td>${esc(c.product_interest)}</td>
                <td><span class="badge ${stageBadgeClass(c.stage)}">${esc(c.stage)}</span></td>
                <td>${esc(formatDate(c.last_contact_at))}</td>
                <td>${c.next_followup_at ? esc(formatDateTime(c.next_followup_at)) : `<span class="muted">Não agendado</span>`}</td>
                <td>
                  <div class="row-actions">
                    ${
                      sanitizeWhatsAppPhone(c.phone)
                        ? `<button class="btn btn-sm btn-whatsapp" data-wa="${esc(c.phone)}" data-wa-id="${c.id}">WhatsApp</button>`
                        : ""
                    }
                    <button class="btn btn-sm btn-outline" data-view="${c.id}">Ficha</button>
                    <button class="btn btn-sm btn-outline" data-edit="${c.id}">Editar</button>
                    <button class="btn btn-sm btn-danger" data-del="${c.id}" data-name="${esc(c.name)}">Excluir</button>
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
        ${data.clients
          .map(
            (c) => `
          <div class="mobile-card">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
              <div>
                <strong style="font-size:15px;">${esc(c.name)}</strong>
                <div class="muted" style="font-size:12px;margin-top:2px;">
                  ${esc(c.phone || "Sem telefone")} • ${esc(c.origin)}
                </div>
              </div>
              <span class="badge ${stageBadgeClass(c.stage)}">${esc(c.stage)}</span>
            </div>
            <div style="font-size:12.5px;margin-top:6px;">
              Produto: <strong>${esc(c.product_interest)}</strong>
              ${c.is_stale ? `<span class="badge badge-danger" style="margin-left:6px;">${c.days_without_contact}d sem contato</span>` : ""}
              ${c.is_demo ? `<span class="badge badge-warning" style="margin-left:4px;">Demo</span>` : ""}
            </div>
            <div class="muted" style="font-size:12px;margin-top:4px;">
              Próximo retorno: ${c.next_followup_at ? esc(formatDateTime(c.next_followup_at)) : "Não agendado"}
            </div>
            <div class="mobile-card-actions">
              ${
                sanitizeWhatsAppPhone(c.phone)
                  ? `<button class="btn btn-sm btn-whatsapp" data-wa="${esc(c.phone)}" data-wa-id="${c.id}">WhatsApp</button>`
                  : ""
              }
              <button class="btn btn-sm btn-primary" data-view="${c.id}">Ficha</button>
              <button class="btn btn-sm btn-outline" data-edit="${c.id}">Editar</button>
              <button class="btn btn-sm btn-danger" data-del="${c.id}" data-name="${esc(c.name)}">Excluir</button>
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    `;

    area.querySelectorAll("[data-wa]").forEach((b) => {
      b.addEventListener("click", () => {
        openWhatsAppChat(b.dataset.wa);
        showToast("WhatsApp aberto! Ao voltar, toque em 'Ficha' para registrar o atendimento.", "info");
      });
    });

    area.querySelectorAll("[data-view]").forEach((b) => {
      b.addEventListener("click", () => openClientDetailModal(ctx, Number(b.dataset.view), loadTable));
    });
    area.querySelectorAll("[data-edit]").forEach((b) => {
      b.addEventListener("click", () => {
        const client = data.clients.find((x) => x.id === Number(b.dataset.edit));
        openClientFormModal(ctx, client, loadTable);
      });
    });
    area.querySelectorAll("[data-del]").forEach((b) => {
      b.addEventListener("click", async () => {
        const id = Number(b.dataset.del);
        const cname = b.dataset.name;
        if (!window.confirm(`Excluir o cliente "${cname}" e todo o histórico dele?`)) return;
        try {
          await api(`/api/clients/${id}`, { method: "DELETE" });
          showToast("Cliente excluído.", "success");
          await ctx.refreshBootstrap();
          await loadTable();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  let debounceTimer = null;
  container.querySelector("#crm-q").addEventListener("input", (e) => {
    state.q = e.target.value.trim();
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(loadTable, 220);
  });
  container.querySelector("#crm-stage").addEventListener("change", (e) => {
    state.stage = e.target.value;
    loadTable();
  });
  container.querySelector("#crm-origin").addEventListener("change", (e) => {
    state.origin = e.target.value;
    loadTable();
  });
  container.querySelector("#crm-product").addEventListener("change", (e) => {
    state.product = e.target.value;
    loadTable();
  });
  container.querySelector("#crm-stale").addEventListener("change", (e) => {
    state.stale = e.target.checked;
    loadTable();
  });
  container.querySelector("#crm-new-btn").addEventListener("click", () => {
    openClientFormModal(ctx, null, loadTable);
  });

  await loadTable();
}

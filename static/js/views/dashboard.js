import { api, esc, formatBRL, formatDateTime, openModal, closeModal, openWhatsAppChat, sanitizeWhatsAppPhone, showToast, stageBadgeClass } from "../api.js";
import { renderHorizontalBars, renderMonthlySalesSvg } from "../charts.js";
import { icon } from "../icons.js";
import { openClientFormModal } from "./crm.js";

export async function renderDashboard(container, ctx) {
  const data = await api("/api/dashboard");
  const { kpis, goals, funnel, monthly_sales_chart, recent_activities, clients_needing_return, notifications } = data;

  const pct = (actual, goal) => (goal > 0 ? Math.min(100, (actual / goal) * 100) : 0);
  const pendingFollowups = notifications.overdue_followups.length + notifications.today_followups.length;
  const nexoSummary =
    pendingFollowups > 0
      ? `Olá! Vamos organizar seu dia? Você tem ${pendingFollowups} acompanhamento(s) pendente(s) e ${kpis.active_leads} cliente(s) ativo(s).`
      : `Olá! Vamos organizar seu dia? Aqui está um resumo da sua produtividade — ${kpis.active_leads} cliente(s) ativo(s) e nenhuma pendência vencida.`;

  container.innerHTML = `
    <div class="nexo-ai-strip" role="region" aria-label="Resumo Nexo AI">
      <div class="nexo-ai-identity">
        <div class="nexo-ai-badge">${icon("sparkles", 18)}</div>
        <div>
          <strong>Nexo AI</strong>
          <span>${esc(nexoSummary)}</span>
        </div>
      </div>
      <div class="row-actions">
        <button type="button" class="btn btn-sm btn-outline" data-goto="agenda">Ver agenda</button>
        <button type="button" class="btn btn-sm btn-primary" data-goto="assistant">Abrir Nexo AI</button>
      </div>
    </div>

    <div class="quick-actions-grid" aria-label="Atalhos rápidos">
      <button type="button" class="quick-action-tile" id="qa-new-client">
        <span class="quick-action-icon">${icon("plus", 17)}</span>
        <span>Novo Cliente</span>
      </button>
      <button type="button" class="quick-action-tile" data-goto="messages">
        <span class="quick-action-icon">${icon("message", 17)}</span>
        <span>Mensagens</span>
      </button>
      <button type="button" class="quick-action-tile" data-goto="simulator">
        <span class="quick-action-icon">${icon("calculator", 17)}</span>
        <span>Simular</span>
      </button>
      <button type="button" class="quick-action-tile" data-goto="agenda">
        <span class="quick-action-icon">${icon("calendar", 17)}</span>
        <span>Agenda</span>
      </button>
      <button type="button" class="quick-action-tile" data-goto="sales">
        <span class="quick-action-icon">${icon("dollar", 17)}</span>
        <span>Vendas</span>
      </button>
    </div>

    <div class="grid grid-5" style="margin-bottom:16px;">
      <div class="kpi-card">
        <div class="kpi-label">Clientes Cadastrados</div>
        <div class="kpi-value">${kpis.total_clients}</div>
        <div class="kpi-meta">${kpis.active_leads} leads ativos no funil</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Simulações &amp; Propostas</div>
        <div class="kpi-value">${kpis.proposals_count}</div>
        <div class="kpi-meta">${kpis.official_proposals_count} proposta(s) oficial(is)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Vendas Concluídas</div>
        <div class="kpi-value">${kpis.sales_count}</div>
        <div class="kpi-meta">${kpis.monthly_sales_count} no mês atual</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Taxa de Conversão</div>
        <div class="kpi-value">${kpis.conversion_rate_pct}%</div>
        <div class="kpi-meta">Carteira fechada vs. total</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Produção no Mês</div>
        <div class="kpi-value">${formatBRL(kpis.monthly_production)}</div>
        <div class="kpi-meta">Comissão prevista: ${formatBRL(kpis.monthly_expected_commission)}</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px;">
      <div class="card-header">
        <div>
          <h2 class="card-title">Metas Comerciais (Apenas Vendas Concluídas)</h2>
          <p class="card-subtitle">Simulações nunca são somadas às metas de produção.</p>
        </div>
        <button id="edit-goals-btn" class="btn btn-sm btn-outline">Configurar metas</button>
      </div>
      <div class="grid grid-4">
        <div class="goal-row">
          <div class="goal-row-head">
            <span>Meta Diária</span>
            <strong class="tabular-nums">${formatBRL(goals.daily_actual)} / ${formatBRL(goals.daily_goal)} (${pct(goals.daily_actual, goals.daily_goal).toFixed(0)}%)</strong>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct(goals.daily_actual, goals.daily_goal).toFixed(1)}%"></div></div>
        </div>
        <div class="goal-row">
          <div class="goal-row-head">
            <span>Meta Semanal</span>
            <strong class="tabular-nums">${formatBRL(goals.weekly_actual)} / ${formatBRL(goals.weekly_goal)} (${pct(goals.weekly_actual, goals.weekly_goal).toFixed(0)}%)</strong>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct(goals.weekly_actual, goals.weekly_goal).toFixed(1)}%"></div></div>
        </div>
        <div class="goal-row">
          <div class="goal-row-head">
            <span>Meta Mensal (R$)</span>
            <strong class="tabular-nums">${formatBRL(goals.monthly_actual)} / ${formatBRL(goals.monthly_goal)} (${pct(goals.monthly_actual, goals.monthly_goal).toFixed(0)}%)</strong>
          </div>
          <div class="progress-track"><div class="progress-fill success" style="width:${pct(goals.monthly_actual, goals.monthly_goal).toFixed(1)}%"></div></div>
        </div>
        <div class="goal-row">
          <div class="goal-row-head">
            <span>Meta Mensal (Contratos)</span>
            <strong class="tabular-nums">${goals.monthly_deals_actual} / ${goals.monthly_deals_goal} (${pct(goals.monthly_deals_actual, goals.monthly_deals_goal).toFixed(0)}%)</strong>
          </div>
          <div class="progress-track"><div class="progress-fill success" style="width:${pct(goals.monthly_deals_actual, goals.monthly_deals_goal).toFixed(1)}%"></div></div>
        </div>
      </div>
    </div>

    <div class="grid grid-2" style="margin-bottom:16px;">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Distribuição do Funil de Vendas</h2>
            <p class="card-subtitle">Quantidade de clientes por etapa atual</p>
          </div>
          <button class="btn btn-sm btn-outline" data-goto="kanban">Abrir Funil</button>
        </div>
        ${renderHorizontalBars(funnel, { labelKey: "stage", valueKey: "count", formatValue: (v) => `${v} lead(s)` })}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Evolução Mensal de Produção</h2>
            <p class="card-subtitle">Últimos 6 meses de vendas efetivamente concluídas</p>
          </div>
          <button class="btn btn-sm btn-outline" data-goto="sales">Ver Vendas</button>
        </div>
        ${renderMonthlySalesSvg(monthly_sales_chart)}
      </div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Clientes que Precisam de Retorno</h2>
            <p class="card-subtitle">${notifications.overdue_followups.length} atrasado(s) • ${notifications.today_followups.length} para hoje • ${notifications.stale_clients.length} sem acompanhamento</p>
          </div>
          <button class="btn btn-sm btn-outline" data-goto="agenda">Abrir Agenda</button>
        </div>
        ${
          clients_needing_return.length === 0
            ? `<div class="empty-state"><strong>Tudo em dia</strong><span>Nenhum retorno pendente no momento.</span></div>`
            : `<div class="list-stack">
                ${clients_needing_return
                  .map(
                    (c) => `
                  <div class="list-item">
                    <div>
                      <strong>${esc(c.name)}</strong>
                      <div class="muted" style="font-size:12px;">
                        ${esc(c.product_interest)} • <span class="badge ${stageBadgeClass(c.stage)}">${esc(c.stage)}</span>
                      </div>
                      <div style="font-size:12px;margin-top:4px;">
                        Próximo retorno: <strong>${c.next_followup_at ? esc(formatDateTime(c.next_followup_at)) : "Não agendado"}</strong>
                      </div>
                    </div>
                    <div class="row-actions">
                      ${
                        !c.opt_out && sanitizeWhatsAppPhone(c.phone)
                          ? `<button class="btn btn-sm btn-whatsapp" data-wa-phone="${esc(c.phone)}" data-wa-name="${esc(c.name)}">${icon("phone", 13)} WhatsApp</button>`
                          : ""
                      }
                      <button class="btn btn-sm btn-outline" data-open-client="${c.id}">Abrir</button>
                      ${!c.opt_out ? `<button class="btn btn-sm btn-primary" data-msg-client="${c.id}">Mensagem</button>` : ""}
                    </div>
                  </div>
                `
                  )
                  .join("")}
              </div>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Atividades Recentes</h2>
            <p class="card-subtitle">Últimos atendimentos registrados no CRM</p>
          </div>
          <button class="btn btn-sm btn-outline" data-goto="crm">Ir ao CRM</button>
        </div>
        ${
          recent_activities.length === 0
            ? `<div class="empty-state"><strong>Sem atividades ainda</strong><span>Registre interações na ficha de um cliente para acompanhar aqui.</span></div>`
            : `<div class="list-stack">
                ${recent_activities
                  .map(
                    (a) => `
                  <div class="list-item">
                    <div>
                      <strong>${esc(a.client_name)}</strong>
                      <span class="badge badge-primary" style="margin-left:6px;">${esc(a.channel)}</span>
                      <div style="font-size:12.5px;margin-top:4px;">${esc(a.summary)}</div>
                      <div class="muted" style="font-size:11.5px;margin-top:2px;">${esc(formatDateTime(a.occurred_at))}</div>
                    </div>
                    ${a.client_id ? `<button class="btn btn-sm btn-ghost" data-open-client="${a.client_id}">Ficha</button>` : ""}
                  </div>
                `
                  )
                  .join("")}
              </div>`
        }
      </div>
    </div>
  `;

  container.querySelector("#qa-new-client")?.addEventListener("click", () => {
    openClientFormModal(ctx, null, () => renderDashboard(container, ctx));
  });

  container.querySelectorAll("[data-wa-phone]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openWhatsAppChat(btn.dataset.waPhone);
      showToast(`Abrindo WhatsApp de ${btn.dataset.waName}. Ao voltar, registre o atendimento na ficha.`, "info");
    });
  });

  container.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => ctx.navigate(btn.dataset.goto));
  });

  container.querySelectorAll("[data-open-client]").forEach((btn) => {
    btn.addEventListener("click", () => ctx.openClientById(Number(btn.dataset.openClient)));
  });

  container.querySelectorAll("[data-msg-client]").forEach((btn) => {
    btn.addEventListener("click", () => ctx.navigate("messages", { clientId: Number(btn.dataset.msgClient) }));
  });

  document.getElementById("edit-goals-btn")?.addEventListener("click", () => {
    openModal(
      "Configurar Metas Comerciais",
      `
        <form id="goals-form" class="form-grid">
          <div class="field">
            <label for="g-consultant">Seu Nome / Assinatura (usado nos modelos)</label>
            <input id="g-consultant" class="input" value="${esc(ctx.bootstrap.settings.consultant_name || "")}" required />
          </div>
          <div class="field">
            <label for="g-stale">Alerta de cliente sem contato (dias)</label>
            <input id="g-stale" type="number" min="1" max="60" class="input" value="${esc(ctx.bootstrap.settings.stale_days_threshold || "5")}" required />
          </div>
          <div class="field">
            <label for="g-daily">Meta Diária (R$)</label>
            <input id="g-daily" type="number" step="0.01" min="0" class="input" value="${goals.daily_goal.toFixed(2)}" required />
          </div>
          <div class="field">
            <label for="g-weekly">Meta Semanal (R$)</label>
            <input id="g-weekly" type="number" step="0.01" min="0" class="input" value="${goals.weekly_goal.toFixed(2)}" required />
          </div>
          <div class="field">
            <label for="g-monthly">Meta Mensal de Produção (R$)</label>
            <input id="g-monthly" type="number" step="0.01" min="0" class="input" value="${goals.monthly_goal.toFixed(2)}" required />
          </div>
          <div class="field">
            <label for="g-deals">Meta Mensal de Contratos</label>
            <input id="g-deals" type="number" min="1" class="input" value="${goals.monthly_deals_goal}" required />
          </div>
          <div class="field-full form-actions">
            <button type="button" class="btn btn-outline" id="cancel-goals-btn">Cancelar</button>
            <button type="submit" class="btn btn-primary">Salvar metas</button>
          </div>
        </form>
      `,
      (body) => {
        body.querySelector("#cancel-goals-btn").addEventListener("click", closeModal);
        body.querySelector("#goals-form").addEventListener("submit", async (ev) => {
          ev.preventDefault();
          try {
            await api("/api/settings", {
              method: "PUT",
              body: {
                consultant_name: body.querySelector("#g-consultant").value.trim(),
                stale_days_threshold: Number(body.querySelector("#g-stale").value),
                daily_goal: body.querySelector("#g-daily").value,
                weekly_goal: body.querySelector("#g-weekly").value,
                monthly_goal: body.querySelector("#g-monthly").value,
                monthly_deals_goal: Number(body.querySelector("#g-deals").value),
              },
            });
            closeModal();
            showToast("Metas atualizadas com sucesso!", "success");
            await ctx.refreshBootstrap();
            await ctx.reloadCurrent();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }
    );
  });
}

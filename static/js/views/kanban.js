import { api, esc, formatDateTime, openWhatsAppChat, sanitizeWhatsAppPhone, showToast } from "../api.js";
import { openClientDetailModal, openClientFormModal } from "./crm.js";

export async function renderKanban(container, ctx) {
  const { stages, products } = ctx.bootstrap;
  let productFilter = "";
  let searchFilter = "";

  container.innerHTML = `
    <div class="toolbar">
      <input id="kb-search" type="search" class="input" placeholder="Filtrar cliente no funil..." />
      <select id="kb-product" class="select">
        <option value="">Todos os produtos</option>
        ${products.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("")}
      </select>
      <span class="muted" style="font-size:12.5px;">Arraste os cartões entre colunas ou use o seletor rápido de etapa.</span>
      <div class="toolbar-spacer"></div>
      <button id="kb-new-btn" class="btn btn-primary">+ Novo Lead</button>
    </div>
    <div id="kb-stage-chips" class="kanban-stage-chips"></div>
    <div id="kb-board-wrap" class="kanban-board">Carregando funil...</div>
  `;

  async function loadBoard() {
    const params = new URLSearchParams();
    if (productFilter) params.set("product", productFilter);
    if (searchFilter) params.set("q", searchFilter);
    const data = await api(`/api/clients?${params.toString()}`);
    const wrap = container.querySelector("#kb-board-wrap");
    const chipsWrap = container.querySelector("#kb-stage-chips");

    chipsWrap.innerHTML = stages
      .map((stage, idx) => {
        const cnt = data.clients.filter((c) => c.stage === stage).length;
        return `<button type="button" class="tab-btn" style="padding:5px 10px;font-size:12px;white-space:nowrap;" data-jump-stage="${idx}">${esc(stage)} (${cnt})</button>`;
      })
      .join("");

    chipsWrap.querySelectorAll("[data-jump-stage]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cols = wrap.querySelectorAll(".kanban-col");
        const target = cols[Number(btn.dataset.jumpStage)];
        if (target) target.scrollIntoView({ behavior: "smooth", inline: "start", block: "nearest" });
      });
    });

    wrap.innerHTML = stages
      .map((stage) => {
        const items = data.clients.filter((c) => c.stage === stage);
        return `
          <div class="kanban-col" data-stage="${esc(stage)}">
            <div class="kanban-col-header">
              <strong>${esc(stage)}</strong>
              <span class="badge">${items.length}</span>
            </div>
            <div class="kanban-list">
              ${items
                .map(
                  (c) => `
                <div class="kanban-card" draggable="true" data-client-id="${c.id}">
                  <div class="kanban-card-title">${esc(c.name)}</div>
                  <div class="kanban-card-meta">
                    ${esc(c.product_interest)} • ${esc(c.origin)}
                    ${c.opt_out ? `<div><span class="badge badge-danger" style="margin-top:4px;">Opt-out (LGPD)</span></div>` : ""}
                    ${c.is_stale && !c.opt_out ? `<div><span class="badge badge-danger" style="margin-top:4px;">${c.days_without_contact}d sem contato</span></div>` : ""}
                  </div>
                  <div class="muted" style="font-size:11.5px;">
                    Retorno: ${c.next_followup_at ? esc(formatDateTime(c.next_followup_at)) : "Não agendado"}
                  </div>
                  <div class="kanban-card-actions">
                    <select class="select" style="padding:3px 26px 3px 6px;font-size:11.5px;max-width:136px;min-height:32px;" data-move-id="${c.id}" aria-label="Mover etapa de ${esc(c.name)}">
                      ${stages.map((s) => `<option value="${esc(s)}" ${s === c.stage ? "selected" : ""}>${esc(s)}</option>`).join("")}
                    </select>
                    <div class="row-actions">
                      ${
                        !c.opt_out && sanitizeWhatsAppPhone(c.phone)
                          ? `<button class="btn btn-sm btn-whatsapp" data-wa-phone="${esc(c.phone)}" title="Abrir WhatsApp">Zap</button>`
                          : ""
                      }
                      <button class="btn btn-sm btn-outline" data-open-id="${c.id}">Ficha</button>
                    </div>
                  </div>
                </div>
              `
                )
                .join("")}
            </div>
          </div>
        `;
      })
      .join("");

    let draggedClientId = null;

    wrap.querySelectorAll(".kanban-card").forEach((card) => {
      card.addEventListener("dragstart", () => {
        draggedClientId = Number(card.dataset.clientId);
      });
    });

    wrap.querySelectorAll(".kanban-col").forEach((col) => {
      col.addEventListener("dragover", (e) => {
        e.preventDefault();
        col.classList.add("drag-over");
      });
      col.addEventListener("dragleave", () => {
        col.classList.remove("drag-over");
      });
      col.addEventListener("drop", async (e) => {
        e.preventDefault();
        col.classList.remove("drag-over");
        if (!draggedClientId) return;
        const targetStage = col.dataset.stage;
        await moveClientStage(draggedClientId, targetStage);
        draggedClientId = null;
      });
    });

    wrap.querySelectorAll("[data-move-id]").forEach((sel) => {
      sel.addEventListener("change", async (e) => {
        await moveClientStage(Number(sel.dataset.moveId), e.target.value);
      });
    });

    wrap.querySelectorAll("[data-open-id]").forEach((btn) => {
      btn.addEventListener("click", () => openClientDetailModal(ctx, Number(btn.dataset.openId), loadBoard));
    });
    wrap.querySelectorAll("[data-wa-phone]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openWhatsAppChat(btn.dataset.waPhone);
        showToast("WhatsApp aberto! Volte aqui para mover a etapa ou registrar o contato.", "info");
      });
    });
  }

  async function moveClientStage(clientId, stage) {
    try {
      await api(`/api/clients/${clientId}/stage`, { method: "PATCH", body: { stage } });
      showToast(`Lead movido para "${stage}".`, "success");
      await ctx.refreshBootstrap();
      await loadBoard();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  container.querySelector("#kb-search").addEventListener("input", (e) => {
    searchFilter = e.target.value.trim();
    loadBoard();
  });
  container.querySelector("#kb-product").addEventListener("change", (e) => {
    productFilter = e.target.value;
    loadBoard();
  });
  container.querySelector("#kb-new-btn").addEventListener("click", () => {
    openClientFormModal(ctx, null, loadBoard);
  });

  await loadBoard();
}

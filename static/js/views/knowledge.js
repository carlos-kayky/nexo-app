import { api, closeModal, esc, formatDateTime, openModal, showToast } from "../api.js";

export async function renderKnowledge(container, ctx) {
  const { knowledge_categories } = ctx.bootstrap;
  let entries = (await api("/api/knowledge")).entries;
  let catFilter = "";
  let statusFilter = "";
  let search = "";

  container.innerHTML = `
    <div class="alert alert-info">
      <strong>Integridade das Informações:</strong> Campos marcados como <em>Aguardando Preenchimento</em> indicam regras, tabelas ou procedimentos específicos que devem ser preenchidos com os materiais oficiais da sua operação.
    </div>

    <div class="card">
      <div class="toolbar">
        <input id="kn-q" type="search" class="input" placeholder="Buscar produto, regra, banco..." />
        <select id="kn-cat" class="select">
          <option value="">Todas as categorias</option>
          ${knowledge_categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}
        </select>
        <select id="kn-status" class="select">
          <option value="">Todos os status</option>
          <option value="Confirmado Oficial">Confirmado Oficial</option>
          <option value="Conceito Geral">Conceito Geral</option>
          <option value="Aguardando Preenchimento">Aguardando Preenchimento</option>
        </select>
        <div class="toolbar-spacer"></div>
        <button id="kn-new-btn" class="btn btn-primary">+ Nova Ficha</button>
      </div>

      <div id="kn-list" class="grid grid-2"></div>
    </div>
  `;

  function statusBadge(st) {
    if (st === "Confirmado Oficial") return "badge-success";
    if (st === "Aguardando Preenchimento") return "badge-warning";
    return "badge-primary";
  }

  function renderCards() {
    const listEl = container.querySelector("#kn-list");
    const filtered = entries.filter((e) => {
      if (catFilter && e.category !== catFilter) return false;
      if (statusFilter && e.verification_status !== statusFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        if (
          !e.title.toLowerCase().includes(q) &&
          !e.summary.toLowerCase().includes(q) &&
          !e.content.toLowerCase().includes(q) &&
          !e.category.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state field-full"><strong>Nenhuma ficha encontrada</strong><span>Tente outro termo de busca ou crie uma nova ficha.</span></div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (e) => `
      <div class="card" style="box-shadow:none;background:var(--surface-subtle);">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="badge">${esc(e.category)}</span>
            <span class="badge ${statusBadge(e.verification_status)}">${esc(e.verification_status)}</span>
          </div>
          <div class="row-actions">
            <button class="btn btn-sm btn-outline" data-kn-edit="${e.id}">Editar</button>
            <button class="btn btn-sm btn-danger" data-kn-del="${e.id}">Excluir</button>
          </div>
        </div>
        <h3 style="margin:0 0 4px;font-size:15px;">${esc(e.title)}</h3>
        ${e.summary ? `<p class="muted" style="margin:0 0 10px;font-size:12.5px;">${esc(e.summary)}</p>` : ""}
        <div class="pre-wrap" style="font-size:13px;background:#fff;border:1px solid var(--border);border-radius:6px;padding:10px;max-height:220px;overflow-y:auto;">${esc(e.content)}</div>
        ${
          e.pending_fields
            ? `<div style="margin-top:8px;font-size:12px;color:var(--warning);"><strong>Pendente de confirmação oficial:</strong> ${esc(e.pending_fields)}</div>`
            : ""
        }
        <div class="muted" style="font-size:11px;margin-top:8px;">Atualizado em ${esc(formatDateTime(e.updated_at))}</div>
      </div>
    `
      )
      .join("");

    listEl.querySelectorAll("[data-kn-edit]").forEach((b) => {
      b.addEventListener("click", () => openKnowledgeModal(entries.find((x) => x.id === Number(b.dataset.knEdit))));
    });
    listEl.querySelectorAll("[data-kn-del]").forEach((b) => {
      b.addEventListener("click", async () => {
        const id = Number(b.dataset.knDel);
        if (!window.confirm("Excluir esta ficha da Base de Conhecimento?")) return;
        try {
          await api(`/api/knowledge/${id}`, { method: "DELETE" });
          entries = entries.filter((x) => x.id !== id);
          renderCards();
          showToast("Ficha excluída.", "success");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function openKnowledgeModal(existing = null) {
    const isEdit = Boolean(existing);
    openModal(
      isEdit ? "Editar Ficha de Conhecimento" : "Nova Ficha de Conhecimento",
      `
        <form id="kn-form" class="form-grid">
          <div class="field">
            <label for="knf-cat">Categoria</label>
            <select id="knf-cat" class="select">
              ${knowledge_categories.map((c) => `<option value="${esc(c)}" ${existing?.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="knf-status">Status de Verificação</label>
            <select id="knf-status" class="select">
              ${["Confirmado Oficial", "Conceito Geral", "Aguardando Preenchimento"].map((s) => `<option value="${s}" ${(existing?.verification_status || "Confirmado Oficial") === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
          </div>
          <div class="field field-full">
            <label for="knf-title">Título *</label>
            <input id="knf-title" class="input" required value="${esc(existing?.title || "")}" />
          </div>
          <div class="field field-full">
            <label for="knf-sum">Resumo curto</label>
            <input id="knf-sum" class="input" value="${esc(existing?.summary || "")}" />
          </div>
          <div class="field field-full">
            <label for="knf-content">Conteúdo Detalhado *</label>
            <textarea id="knf-content" class="textarea" rows="8" required>${esc(existing?.content || "")}</textarea>
          </div>
          <div class="field field-full">
            <label for="knf-pend">Campos pendentes de confirmação (deixe vazio se tudo confirmado)</label>
            <input id="knf-pend" class="input" value="${esc(existing?.pending_fields || "")}" />
          </div>
          <div class="field-full form-actions">
            <button type="button" class="btn btn-outline" id="knf-cancel">Cancelar</button>
            <button type="submit" class="btn btn-primary">${isEdit ? "Salvar alterações" : "Criar ficha"}</button>
          </div>
        </form>
      `,
      (body) => {
        body.querySelector("#knf-cancel").addEventListener("click", closeModal);
        body.querySelector("#kn-form").addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const payload = {
            category: body.querySelector("#knf-cat").value,
            verification_status: body.querySelector("#knf-status").value,
            title: body.querySelector("#knf-title").value.trim(),
            summary: body.querySelector("#knf-sum").value.trim(),
            content: body.querySelector("#knf-content").value.trim(),
            pending_fields: body.querySelector("#knf-pend").value.trim(),
          };
          try {
            if (isEdit) {
              const res = await api(`/api/knowledge/${existing.id}`, { method: "PUT", body: payload });
              entries = entries.map((x) => (x.id === existing.id ? res.entry : x));
            } else {
              const res = await api("/api/knowledge", { method: "POST", body: payload });
              entries.push(res.entry);
            }
            closeModal();
            renderCards();
            showToast("Base de conhecimento atualizada!", "success");
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }
    );
  }

  container.querySelector("#kn-q").addEventListener("input", (e) => {
    search = e.target.value.trim();
    renderCards();
  });
  container.querySelector("#kn-cat").addEventListener("change", (e) => {
    catFilter = e.target.value;
    renderCards();
  });
  container.querySelector("#kn-status").addEventListener("change", (e) => {
    statusFilter = e.target.value;
    renderCards();
  });
  container.querySelector("#kn-new-btn").addEventListener("click", () => openKnowledgeModal(null));

  renderCards();
}

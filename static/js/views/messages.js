import { api, closeModal, copyText, esc, openModal, openWhatsAppChat, sanitizeWhatsAppPhone, showToast } from "../api.js";

export async function renderMessages(container, ctx, params = {}) {
  const { message_categories, settings } = ctx.bootstrap;
  const [tplRes, cliRes] = await Promise.all([api("/api/templates"), api("/api/clients")]);
  let templates = tplRes.templates;
  const clients = cliRes.clients;

  let selectedCategory = "";
  let search = "";
  let selectedTemplate = templates[0] || null;
  let selectedClientId = params.clientId ? String(params.clientId) : "";
  let customDetail = "Parcela de referência / condições conforme conversa";

  container.innerHTML = `
    <div class="grid grid-2" style="align-items:start;">
      <!-- Coluna esquerda: biblioteca -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Biblioteca de Mensagens (WhatsApp)</h2>
            <p class="card-subtitle">Textos curtos, naturais e sem linguagem robótica.</p>
          </div>
          <button id="msg-new-btn" class="btn btn-sm btn-primary">+ Novo Modelo</button>
        </div>

        <div class="toolbar">
          <input id="msg-q" type="search" class="input" placeholder="Buscar modelo..." />
          <select id="msg-cat" class="select">
            <option value="">Todas as categorias</option>
            ${message_categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}
          </select>
        </div>

        <div id="msg-list" class="list-stack msg-list-box"></div>
      </div>

      <!-- Coluna direita: personalização ao vivo -->
      <div id="msg-editor-card" class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Personalizar e Copiar para WhatsApp</h2>
            <p class="card-subtitle">Preencha os dados do cliente e ajuste o texto antes de enviar.</p>
          </div>
        </div>

        <div class="form-grid">
          <div class="field">
            <label for="ed-client">Carregar Cliente do CRM</label>
            <select id="ed-client" class="select">
              <option value="">— Preencher manualmente —</option>
              ${clients.map((c) => `<option value="${c.id}" ${String(c.id) === selectedClientId ? "selected" : ""}>${esc(c.name)} (${esc(c.product_interest)})</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="ed-name">Nome do Cliente</label>
            <input id="ed-name" class="input" placeholder="Ex.: Maria" />
          </div>
          <div class="field">
            <label for="ed-prod">Produto / Assunto</label>
            <input id="ed-prod" class="input" value="consignado" />
          </div>
          <div class="field">
            <label for="ed-consultant">Seu Nome / Assinatura</label>
            <input id="ed-consultant" class="input" value="${esc(settings.consultant_name || "Meu Perfil")}" />
          </div>
          <div class="field">
            <label for="ed-phone">Telefone WhatsApp (DDD + número)</label>
            <input id="ed-phone" class="input" placeholder="(11) 99999-0000" />
          </div>
          <div class="field">
            <label for="ed-detail">Detalhe / Valor de Referência ({{detalhe}})</label>
            <input id="ed-detail" class="input" value="${esc(customDetail)}" />
          </div>
          <div class="field field-full">
            <label for="ed-preview">Mensagem Pronta (editável antes de copiar ou abrir no WhatsApp)</label>
            <textarea id="ed-preview" class="textarea" rows="7"></textarea>
          </div>
        </div>

        <div id="ed-wa-return-bar" class="alert alert-info" style="margin-top:12px;" hidden>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <span><strong>Voltou do WhatsApp?</strong> Registre este envio no histórico do cliente selecionado.</span>
            <button id="ed-log-wa-btn" type="button" class="btn btn-sm btn-primary">Registrar atendimento no CRM</button>
          </div>
        </div>

        <div class="form-actions" style="justify-content:space-between;flex-wrap:wrap;">
          <span id="ed-tpl-meta" class="muted" style="font-size:12px;">Selecione um modelo à esquerda</span>
          <div class="row-actions">
            <button id="ed-reset-btn" class="btn btn-outline">Restaurar modelo</button>
            <button id="ed-copy-btn" class="btn btn-outline">Copiar Mensagem</button>
            <button id="ed-wa-btn" class="btn btn-whatsapp">Abrir no WhatsApp</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const edClient = container.querySelector("#ed-client");
  const edName = container.querySelector("#ed-name");
  const edProd = container.querySelector("#ed-prod");
  const edConsultant = container.querySelector("#ed-consultant");
  const edPhone = container.querySelector("#ed-phone");
  const edDetail = container.querySelector("#ed-detail");
  const edPreview = container.querySelector("#ed-preview");
  const edMeta = container.querySelector("#ed-tpl-meta");
  const waReturnBar = container.querySelector("#ed-wa-return-bar");

  function syncClientFields() {
    const cli = clients.find((c) => String(c.id) === edClient.value);
    if (cli) {
      edName.value = cli.name.split(" ")[0];
      edProd.value = cli.product_interest.toLowerCase();
      edPhone.value = cli.phone || "";
    } else if (!edName.value) {
      edName.value = "tudo bem";
    }
    waReturnBar.hidden = true;
  }

  function applyPlaceholders() {
    if (!selectedTemplate) return;
    const raw = selectedTemplate.content;
    const filled = raw
      .replaceAll("{{nome}}", edName.value.trim() || "Cliente")
      .replaceAll("{{produto}}", edProd.value.trim() || "consignado")
      .replaceAll("{{consultor}}", edConsultant.value.trim() || "Consultor")
      .replaceAll("{{detalhe}}", edDetail.value.trim() || "");
    edPreview.value = filled;
    edMeta.textContent = `${selectedTemplate.category} • Tom: ${selectedTemplate.tone} • Usado ${selectedTemplate.usage_count}x`;
  }

  function renderList() {
    const listEl = container.querySelector("#msg-list");
    const filtered = templates.filter((t) => {
      if (selectedCategory && t.category !== selectedCategory) return false;
      if (search) {
        const q = search.toLowerCase();
        if (
          !t.title.toLowerCase().includes(q) &&
          !t.content.toLowerCase().includes(q) &&
          !t.category.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state"><strong>Nenhum modelo encontrado</strong><span>Ajuste a busca ou crie um novo modelo.</span></div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (t) => `
      <div class="list-item ${selectedTemplate?.id === t.id ? "msg-item-active" : ""}">
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="badge badge-primary">${esc(t.category)}</span>
            <span class="badge">${esc(t.tone)}</span>
            ${t.is_favorite ? `<span class="badge badge-warning">Favorito</span>` : ""}
          </div>
          <strong style="display:block;margin-top:5px;">${esc(t.title)}</strong>
          <div class="muted" style="font-size:12px;margin-top:3px;">${esc(t.content.slice(0, 115))}${t.content.length > 115 ? "..." : ""}</div>
        </div>
        <div class="row-actions" style="flex-shrink:0;">
          <button class="btn btn-sm btn-primary" data-pick="${t.id}">Usar</button>
          <button class="btn btn-sm btn-outline" data-edit="${t.id}">Editar</button>
          <button class="btn btn-sm btn-ghost" data-del="${t.id}" title="Excluir modelo">&times;</button>
        </div>
      </div>
    `
      )
      .join("");

    listEl.querySelectorAll("[data-pick]").forEach((b) => {
      b.addEventListener("click", () => {
        selectedTemplate = templates.find((x) => x.id === Number(b.dataset.pick));
        applyPlaceholders();
        renderList();
        if (window.innerWidth <= 900) {
          container.querySelector("#msg-editor-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });

    listEl.querySelectorAll("[data-edit]").forEach((b) => {
      b.addEventListener("click", () => openTemplateModal(templates.find((x) => x.id === Number(b.dataset.edit))));
    });

    listEl.querySelectorAll("[data-del]").forEach((b) => {
      b.addEventListener("click", async () => {
        const id = Number(b.dataset.del);
        if (!window.confirm("Excluir este modelo de mensagem?")) return;
        try {
          await api(`/api/templates/${id}`, { method: "DELETE" });
          templates = templates.filter((x) => x.id !== id);
          if (selectedTemplate?.id === id) {
            selectedTemplate = templates[0] || null;
            applyPlaceholders();
          }
          renderList();
          showToast("Modelo excluído.", "success");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function openTemplateModal(existing = null) {
    const isEdit = Boolean(existing);
    openModal(
      isEdit ? "Editar Modelo de Mensagem" : "Novo Modelo de Mensagem",
      `
        <form id="tpl-form" class="form-grid">
          <div class="field">
            <label for="tf-cat">Categoria</label>
            <select id="tf-cat" class="select">
              ${message_categories.map((c) => `<option value="${esc(c)}" ${existing?.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="tf-tone">Tom da Mensagem</label>
            <select id="tf-tone" class="select">
              ${["Consultivo", "Direto", "Acolhedor"].map((t) => `<option value="${t}" ${existing?.tone === t ? "selected" : ""}>${t}</option>`).join("")}
            </select>
          </div>
          <div class="field field-full">
            <label for="tf-title">Título *</label>
            <input id="tf-title" class="input" required value="${esc(existing?.title || "")}" />
          </div>
          <div class="field field-full">
            <label for="tf-content">Texto da Mensagem * (variáveis: {{nome}}, {{produto}}, {{consultor}}, {{detalhe}})</label>
            <textarea id="tf-content" class="textarea" rows="5" required>${esc(existing?.content || "")}</textarea>
          </div>
          <div class="field field-full">
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="tf-fav" type="checkbox" ${existing?.is_favorite ? "checked" : ""} /> Marcar como favorito
            </label>
          </div>
          <div class="field-full form-actions">
            <button type="button" class="btn btn-outline" id="tf-cancel">Cancelar</button>
            <button type="submit" class="btn btn-primary">Salvar modelo</button>
          </div>
        </form>
      `,
      (body) => {
        body.querySelector("#tf-cancel").addEventListener("click", closeModal);
        body.querySelector("#tpl-form").addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const payload = {
            category: body.querySelector("#tf-cat").value,
            tone: body.querySelector("#tf-tone").value,
            title: body.querySelector("#tf-title").value.trim(),
            content: body.querySelector("#tf-content").value.trim(),
            is_favorite: body.querySelector("#tf-fav").checked,
          };
          try {
            if (isEdit) {
              const res = await api(`/api/templates/${existing.id}`, { method: "PUT", body: payload });
              templates = templates.map((t) => (t.id === existing.id ? res.template : t));
              selectedTemplate = res.template;
            } else {
              const res = await api("/api/templates", { method: "POST", body: payload });
              templates.unshift(res.template);
              selectedTemplate = res.template;
            }
            closeModal();
            applyPlaceholders();
            renderList();
            showToast("Modelo salvo!", "success");
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      }
    );
  }

  container.querySelector("#msg-q").addEventListener("input", (e) => {
    search = e.target.value.trim();
    renderList();
  });
  container.querySelector("#msg-cat").addEventListener("change", (e) => {
    selectedCategory = e.target.value;
    renderList();
  });
  container.querySelector("#msg-new-btn").addEventListener("click", () => openTemplateModal(null));

  edClient.addEventListener("change", () => {
    syncClientFields();
    applyPlaceholders();
  });
  [edName, edProd, edConsultant, edDetail].forEach((inp) => {
    inp.addEventListener("input", applyPlaceholders);
  });
  container.querySelector("#ed-reset-btn").addEventListener("click", applyPlaceholders);
  async function trackTemplateUsage() {
    if (!selectedTemplate) return;
    try {
      const res = await api(`/api/templates/${selectedTemplate.id}/use`, { method: "POST" });
      selectedTemplate = res.template;
      templates = templates.map((t) => (t.id === selectedTemplate.id ? selectedTemplate : t));
      edMeta.textContent = `${selectedTemplate.category} • Tom: ${selectedTemplate.tone} • Usado ${selectedTemplate.usage_count}x`;
    } catch {
      // Silencioso se offline momentâneo
    }
  }

  container.querySelector("#ed-copy-btn").addEventListener("click", async () => {
    const text = edPreview.value.trim();
    if (!text) return;
    await copyText(text, "Mensagem copiada para colar no WhatsApp!");
    await trackTemplateUsage();
  });

  container.querySelector("#ed-wa-btn").addEventListener("click", async () => {
    const text = edPreview.value.trim();
    const phone = edPhone.value.trim();
    if (!sanitizeWhatsAppPhone(phone)) {
      showToast("Informe um telefone válido com DDD para abrir a conversa no WhatsApp.", "warning");
      edPhone.focus();
      return;
    }
    openWhatsAppChat(phone, text);
    showToast("WhatsApp aberto com a mensagem preparada para você revisar e enviar.", "success");
    await trackTemplateUsage();
    if (edClient.value) {
      waReturnBar.hidden = false;
    }
  });

  container.querySelector("#ed-log-wa-btn").addEventListener("click", async () => {
    const cid = edClient.value;
    if (!cid) return;
    try {
      const summaryText = `Mensagem preparada/enviada via WhatsApp (${selectedTemplate?.title || "personalizada"}): ${edPreview.value.trim().slice(0, 180)}`;
      await api(`/api/clients/${cid}/interactions`, {
        method: "POST",
        body: { channel: "WhatsApp", summary: summaryText },
      });
      waReturnBar.hidden = true;
      showToast("Atendimento registrado no histórico do cliente!", "success");
      await ctx.refreshBootstrap();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  syncClientFields();
  applyPlaceholders();
  renderList();
}

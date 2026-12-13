import { api, copyText, esc, showToast } from "../api.js";
import { icon } from "../icons.js";

export async function renderAssistant(container, ctx) {
  const { products } = ctx.bootstrap;
  const [playbook, cliRes] = await Promise.all([api("/api/assistant/playbook"), api("/api/clients")]);
  const clients = cliRes.clients;

  let activeTab = "analyzer";

  container.innerHTML = `
    <div class="nexo-ai-strip" style="margin-bottom:16px;">
      <div class="nexo-ai-identity">
        <div class="nexo-ai-badge">${icon("sparkles", 18)}</div>
        <div>
          <strong>${esc(playbook.engine_info.mode)}</strong>
          <span>Posso ajudar a organizar suas próximas atividades, analisar mensagens e preparar abordagens.</span>
        </div>
      </div>
      <span class="badge badge-primary">Assistente local</span>
    </div>

    <div class="tabs">
      <button class="tab-btn active" data-atab="analyzer">Analisar Conversa / Situação</button>
      <button class="tab-btn" data-atab="objections">Objeções e Respostas</button>
      <button class="tab-btn" data-atab="scripts">Roteiros de Ligação</button>
      <button class="tab-btn" data-atab="prep">Preparação &amp; Recuperação</button>
      <button class="tab-btn" data-atab="products">Explicar Produtos</button>
    </div>

    <div id="asst-content"></div>
  `;

  const contentEl = container.querySelector("#asst-content");

  function bindTabs() {
    container.querySelectorAll("[data-atab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.dataset.atab;
        container.querySelectorAll("[data-atab]").forEach((x) => x.classList.toggle("active", x === btn));
        renderTab();
      });
    });
  }

  function renderTab() {
    if (activeTab === "analyzer") renderAnalyzer();
    else if (activeTab === "objections") renderObjections();
    else if (activeTab === "scripts") renderScripts();
    else if (activeTab === "prep") renderPrep();
    else renderProductsGuide();
  }

  function renderAnalyzer() {
    contentEl.innerHTML = `
      <div class="grid grid-2" style="align-items:start;">
        <div class="card">
          <h2 class="card-title" style="margin-bottom:10px;">Cole uma mensagem do cliente ou descreva a situação</h2>
          <form id="asst-analyze-form" class="form-grid">
            <div class="field">
              <label for="as-client">Cliente (opcional)</label>
              <select id="as-client" class="select">
                <option value="">— Selecionar do CRM ou digitar —</option>
                ${clients.map((c) => `<option value="${c.id}">${esc(c.name)} (${esc(c.stage)})</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label for="as-name">Nome para personalizar resposta</label>
              <input id="as-name" class="input" placeholder="Ex.: Dona Maria" />
            </div>
            <div class="field">
              <label for="as-product">Produto</label>
              <select id="as-product" class="select">
                ${products.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label for="as-tone">Tom Preferido</label>
              <select id="as-tone" class="select">
                <option value="Consultivo">Consultivo</option>
                <option value="Direto">Direto</option>
                <option value="Acolhedor">Acolhedor</option>
              </select>
            </div>
            <div class="field field-full">
              <label for="as-text">Mensagem recebida ou dificuldade na negociação *</label>
              <textarea id="as-text" class="textarea" rows="5" required placeholder="Ex.: 'Achei a parcela um pouco alta, vou conversar com meu filho antes' ou 'Tenho medo de golpe'"></textarea>
            </div>
            <div class="field-full form-actions">
              <button type="submit" class="btn btn-primary">Gerar Orientação e Sugestões</button>
            </div>
          </form>
        </div>

        <div id="asst-result" class="card">
          <p class="muted">Insira a fala do cliente ou situação ao lado para receber diagnóstico comercial, cuidados éticos e opções naturais de resposta.</p>
        </div>
      </div>
    `;

    const selClient = contentEl.querySelector("#as-client");
    const nameInp = contentEl.querySelector("#as-name");
    const prodSel = contentEl.querySelector("#as-product");
    let chosenStage = "";

    selClient.addEventListener("change", () => {
      const cli = clients.find((c) => String(c.id) === selClient.value);
      if (cli) {
        nameInp.value = cli.name.split(" ")[0];
        prodSel.value = cli.product_interest;
        chosenStage = cli.stage;
      } else {
        chosenStage = "";
      }
    });

    contentEl.querySelector("#asst-analyze-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api("/api/assistant/analyze", {
          method: "POST",
          body: {
            situation_text: contentEl.querySelector("#as-text").value,
            client_name: nameInp.value,
            product: prodSel.value,
            stage: chosenStage,
            tone: contentEl.querySelector("#as-tone").value,
          },
        });
        const resEl = contentEl.querySelector("#asst-result");
        resEl.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
            <strong style="font-size:15px;">${esc(res.detected_scenario)}</strong>
            <span class="badge badge-primary">${esc(res.engine_mode)}</span>
          </div>
          <p style="margin:0 0 12px;"><strong>Leitura da situação:</strong> ${esc(res.diagnosis)}</p>

          <strong style="display:block;margin-bottom:6px;font-size:13px;">Como conduzir (sem pressão):</strong>
          <ul style="margin:0 0 14px 18px;padding:0;">
            ${res.strategy_tips.map((t) => `<li style="margin-bottom:4px;">${esc(t)}</li>`).join("")}
          </ul>

          <strong style="display:block;margin-bottom:8px;font-size:13px;">Opções de Resposta Prontas:</strong>
          <div class="list-stack" style="margin-bottom:12px;">
            ${res.suggested_replies
              .map(
                (r, idx) => `
              <div class="list-item" style="flex-direction:column;align-items:stretch;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                  <span class="badge ${r.recommended ? "badge-success" : ""}">Tom ${esc(r.tone)} ${r.recommended ? "• Recomendada" : ""}</span>
                  <button class="btn btn-sm btn-outline" data-copy-reply="${idx}">Copiar resposta</button>
                </div>
                <div style="font-size:13px;">${esc(r.text)}</div>
              </div>
            `
              )
              .join("")}
          </div>

          <div class="alert alert-warning" style="margin-bottom:0;font-size:12px;">
            <strong>Próximo passo sugerido:</strong> ${esc(res.recommended_next_step)}<br />
            <span>${esc(res.compliance_note)}</span>
          </div>
        `;
        resEl.querySelectorAll("[data-copy-reply]").forEach((b) => {
          b.addEventListener("click", () => {
            const idx = Number(b.dataset.copyReply);
            copyText(res.suggested_replies[idx].text, "Resposta copiada!");
          });
        });
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  function renderObjections() {
    contentEl.innerHTML = `
      <div class="list-stack">
        ${playbook.objections
          .map(
            (o, idx) => `
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">${esc(o.objection)}</h3>
              <button class="btn btn-sm btn-outline" data-copy-obj="${idx}">${icon("copy", 13)} Copiar resposta</button>
            </div>
            <p style="margin:0 0 6px;"><strong>O que está por trás:</strong> ${esc(o.what_happens)}</p>
            <p style="margin:0 0 6px;"><strong>Abordagem recomendada:</strong> ${esc(o.how_to_handle)}</p>
            <div class="alert alert-info" style="margin:8px 0;"><strong>Exemplo natural:</strong> "${esc(o.sample_reply)}"</div>
            <p class="muted" style="margin:0;font-size:12.5px;"><strong>Evitar:</strong> ${esc(o.avoid)}</p>
          </div>
        `
          )
          .join("")}
      </div>
    `;
    contentEl.querySelectorAll("[data-copy-obj]").forEach((b) => {
      b.addEventListener("click", () => copyText(playbook.objections[Number(b.dataset.copyObj)].sample_reply));
    });
  }

  function renderScripts() {
    contentEl.innerHTML = `
      <div class="grid grid-2">
        ${playbook.call_scripts
          .map(
            (sc) => `
          <div class="card">
            <h3 class="card-title">${esc(sc.title)}</h3>
            <p class="card-subtitle" style="margin-bottom:10px;">Objetivo: ${esc(sc.goal)}</p>
            <ol style="margin:0 0 0 18px;padding:0;">
              ${sc.steps.map((st) => `<li style="margin-bottom:8px;">${esc(st)}</li>`).join("")}
            </ol>
          </div>
        `
          )
          .join("")}
      </div>
    `;
  }

  function renderPrep() {
    const p = playbook.negotiation_prep;
    contentEl.innerHTML = `
      <div class="grid grid-3">
        <div class="card">
          <h3 class="card-title" style="margin-bottom:10px;">Antes do Contato</h3>
          <ul style="margin:0 0 0 18px;padding:0;">
            ${p.before_contact.map((i) => `<li style="margin-bottom:8px;">${esc(i)}</li>`).join("")}
          </ul>
        </div>
        <div class="card">
          <h3 class="card-title" style="margin-bottom:10px;">Durante o Atendimento</h3>
          <ul style="margin:0 0 0 18px;padding:0;">
            ${p.during_service.map((i) => `<li style="margin-bottom:8px;">${esc(i)}</li>`).join("")}
          </ul>
        </div>
        <div class="card">
          <h3 class="card-title" style="margin-bottom:10px;">Recuperação Ética de Clientes</h3>
          <ul style="margin:0 0 0 18px;padding:0;">
            ${p.recovery_strategies.map((i) => `<li style="margin-bottom:8px;">${esc(i)}</li>`).join("")}
          </ul>
        </div>
      </div>
    `;
  }

  function renderProductsGuide() {
    contentEl.innerHTML = `
      <div class="grid grid-2">
        ${playbook.product_explanations
          .map(
            (item) => `
          <div class="card">
            <h3 class="card-title" style="margin-bottom:6px;">${esc(item.product)}</h3>
            <p style="margin:0 0 8px;"><strong>Explicação simples para o cliente:</strong> ${esc(item.simple_pitch)}</p>
            <p class="muted" style="margin:0;font-size:12.5px;"><strong>Cuidado essencial:</strong> ${esc(item.key_care)}</p>
          </div>
        `
          )
          .join("")}
      </div>
    `;
  }

  bindTabs();
  renderTab();
}

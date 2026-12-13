import { api, downloadSupabaseBackupJson, esc, isSupabaseMode, showToast } from "../api.js";
import { icon } from "../icons.js";

function bindPasswordToggle(inputEl, toggleBtn) {
  if (!inputEl || !toggleBtn) return;
  toggleBtn.addEventListener("click", () => {
    const showing = inputEl.type === "text";
    inputEl.type = showing ? "password" : "text";
    toggleBtn.innerHTML = icon(showing ? "eye" : "eyeOff", 16);
    toggleBtn.setAttribute("aria-label", showing ? "Mostrar senha" : "Ocultar senha");
    toggleBtn.setAttribute("aria-pressed", String(!showing));
  });
}

export async function renderSettings(container, ctx) {
  const [authStatus, dashData] = await Promise.all([api("/api/auth/status"), api("/api/dashboard")]);
  const settings = ctx.bootstrap.settings;
  const goals = dashData.goals;
  const sbMode = isSupabaseMode();

  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  const canInstall = Boolean(ctx.pwa?.deferredPrompt);

  const accountBadge = sbMode
    ? `<span class="badge badge-success">Conta protegida</span>`
    : `<span class="badge ${authStatus.auth_configured ? "badge-success" : "badge-warning"}">${authStatus.auth_configured ? "Protegido por senha" : "Sem senha local"}</span>`;

  const accountSubtext = sbMode
    ? `${authStatus.is_https ? "Conexão criptografada (HTTPS)" : "Ambiente local"} • Sincronizado na nuvem`
    : authStatus.auth_configured
      ? `Sessão local protegida • ${authStatus.is_https ? "HTTPS ativo" : "HTTP local"}`
      : "Acesso local aberto • Recomendado definir senha para acesso remoto";

  container.innerHTML = `
    <div class="grid grid-2" style="align-items:start;">
      <!-- Perfil e Metas -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Perfil do Consultor &amp; Metas</h2>
            <p class="card-subtitle">Aplicado igualmente no aplicativo mobile e no desktop.</p>
          </div>
        </div>
        <form id="set-goals-form" class="form-grid">
          <div class="field">
            <label for="st-consultant">Nome do Consultor</label>
            <input id="st-consultant" class="input" value="${esc(settings.consultant_name || "")}" required />
          </div>
          <div class="field">
            <label for="st-stale">Alerta de inatividade (dias)</label>
            <input id="st-stale" type="number" min="1" max="60" class="input" value="${esc(settings.stale_days_threshold || "5")}" required />
          </div>
          <div class="field">
            <label for="st-daily">Meta Diária (R$)</label>
            <input id="st-daily" type="number" step="0.01" min="0" class="input" value="${goals.daily_goal.toFixed(2)}" required />
          </div>
          <div class="field">
            <label for="st-weekly">Meta Semanal (R$)</label>
            <input id="st-weekly" type="number" step="0.01" min="0" class="input" value="${goals.weekly_goal.toFixed(2)}" required />
          </div>
          <div class="field">
            <label for="st-monthly">Meta Mensal (R$)</label>
            <input id="st-monthly" type="number" step="0.01" min="0" class="input" value="${goals.monthly_goal.toFixed(2)}" required />
          </div>
          <div class="field">
            <label for="st-deals">Meta Mensal de Contratos</label>
            <input id="st-deals" type="number" min="1" class="input" value="${goals.monthly_deals_goal}" required />
          </div>
          <div class="field-full form-actions">
            <button type="submit" class="btn btn-primary">Salvar Configurações</button>
          </div>
        </form>
      </div>

      <!-- Conta e Segurança -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Conta e Segurança</h2>
            <p class="card-subtitle">Gerencie sua senha e o acesso aos seus dispositivos.</p>
          </div>
          ${accountBadge}
        </div>

        <div class="account-summary-bar">
          <div class="account-summary-icon">${icon("shield", 18)}</div>
          <div class="account-summary-info">
            <strong>${esc(authStatus.username || "Conta pessoal")}</strong>
            <span>${esc(accountSubtext)}</span>
          </div>
        </div>

        <h3 class="settings-section-title">${authStatus.auth_configured ? "Alterar senha" : "Criar senha de acesso"}</h3>
        <form id="set-auth-form" class="form-grid">
          ${
            !sbMode
              ? `<div class="field field-full">
                   <label for="sa-user">Usuário de Acesso *</label>
                   <input id="sa-user" class="input" minlength="3" required value="${esc(authStatus.username || "consultor")}" />
                 </div>`
              : ""
          }
          ${
            authStatus.auth_configured
              ? `<div class="field field-full">
                   <label for="sa-current-pass">Senha atual</label>
                   <div class="password-wrap">
                     <input id="sa-current-pass" type="password" class="input" autocomplete="current-password" required placeholder="••••••••" />
                     <button type="button" id="sa-current-pass-toggle" class="password-toggle" aria-label="Mostrar senha" aria-pressed="false">${icon("eye", 16)}</button>
                   </div>
                 </div>`
              : ""
          }
          <div class="field">
            <label for="sa-pass">Nova senha (mín. 8 caracteres)</label>
            <div class="password-wrap">
              <input id="sa-pass" type="password" class="input" autocomplete="new-password" minlength="8" required placeholder="••••••••" />
              <button type="button" id="sa-pass-toggle" class="password-toggle" aria-label="Mostrar senha" aria-pressed="false">${icon("eye", 16)}</button>
            </div>
          </div>
          <div class="field">
            <label for="sa-pass-confirm">Confirmar nova senha</label>
            <div class="password-wrap">
              <input id="sa-pass-confirm" type="password" class="input" autocomplete="new-password" minlength="8" required placeholder="••••••••" />
              <button type="button" id="sa-pass-confirm-toggle" class="password-toggle" aria-label="Mostrar senha" aria-pressed="false">${icon("eye", 16)}</button>
            </div>
          </div>
          <div class="field-full form-actions" style="margin-top:0;">
            <button type="submit" class="btn btn-primary">${authStatus.auth_configured ? "Atualizar senha" : "Ativar proteção por senha"}</button>
          </div>
        </form>

        ${
          authStatus.auth_configured
            ? `
          <hr class="settings-divider" />
          <h3 class="settings-section-title">Sessões e dispositivos</h3>
          <p class="card-subtitle" style="margin:0 0 12px;">
            Encerre o acesso em todos os aparelhos caso troque ou perca seu celular.
          </p>
          <div class="row-actions">
            <button type="button" id="sa-logout-btn" class="btn btn-outline">Sair deste aparelho</button>
            <button type="button" id="sa-logout-all-btn" class="btn btn-danger-outline">Encerrar em todos os aparelhos</button>
          </div>
        `
            : ""
        }
      </div>

      <!-- PWA & Sincronização -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Aplicativo Mobile (PWA) &amp; Sincronização</h2>
            <p class="card-subtitle">Computador e Android utilizam os mesmos dados em tempo real.</p>
          </div>
        </div>

        <p style="margin:0 0 12px;font-size:13px;">
          <strong>Estado do App:</strong>
          ${isStandalone ? `<span class="badge badge-success">Instalado (Modo App)</span>` : `<span class="badge">Navegador Web</span>`}
          ${ctx.lastSyncAt ? ` • Última sincronização: <strong>${esc(ctx.lastSyncAt)}</strong>` : ""}
        </p>

        ${
          !isStandalone && canInstall
            ? `<button id="st-install-btn" class="btn btn-primary" style="margin-bottom:12px;">Instalar Nexo na Tela Inicial</button>`
            : ""
        }

        <div class="alert alert-info" style="font-size:12.5px;margin-bottom:0;">
          <strong>Sincronização automática (PC + Android):</strong><br />
          Clientes, funil, agenda, vendas, mensagens, base de conhecimento e metas ficam salvos na nuvem da sua conta, mantendo os dois dispositivos atualizados sempre que houver conexão com a internet.
        </div>
      </div>

      <!-- Backup Rápido -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Backup e Privacidade (LGPD)</h2>
            <p class="card-subtitle">Exporte uma cópia de segurança dos seus dados a qualquer momento.</p>
          </div>
        </div>
        <div class="row-actions" style="flex-wrap:wrap;gap:10px;">
          <button id="st-backup-json" type="button" class="btn btn-outline">${icon("download", 15)} Baixar Backup (JSON)</button>
          ${!sbMode ? `<a class="btn btn-outline" href="/api/backup/export.db" download>Baixar Banco (.db)</a>` : ""}
          <button id="st-goto-reports" class="btn btn-outline">Abrir Relatórios</button>
        </div>
      </div>
    </div>
  `;

  bindPasswordToggle(container.querySelector("#sa-current-pass"), container.querySelector("#sa-current-pass-toggle"));
  bindPasswordToggle(container.querySelector("#sa-pass"), container.querySelector("#sa-pass-toggle"));
  bindPasswordToggle(container.querySelector("#sa-pass-confirm"), container.querySelector("#sa-pass-confirm-toggle"));

  container.querySelector("#set-goals-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/settings", {
        method: "PUT",
        body: {
          consultant_name: container.querySelector("#st-consultant").value.trim(),
          stale_days_threshold: Number(container.querySelector("#st-stale").value),
          daily_goal: container.querySelector("#st-daily").value,
          weekly_goal: container.querySelector("#st-weekly").value,
          monthly_goal: container.querySelector("#st-monthly").value,
          monthly_deals_goal: Number(container.querySelector("#st-deals").value),
        },
      });
      await ctx.refreshBootstrap();
      showToast("Configurações salvas!", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  container.querySelector("#set-auth-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const currentPassEl = container.querySelector("#sa-current-pass");
    const currentPass = currentPassEl ? currentPassEl.value : "";
    const pass = container.querySelector("#sa-pass").value;
    const confirmPass = container.querySelector("#sa-pass-confirm").value;
    if (authStatus.auth_configured && !currentPass) {
      showToast("Informe sua senha atual para confirmar a alteração.", "warning");
      return;
    }
    if (pass.length < 8) {
      showToast("A nova senha deve ter pelo menos 8 caracteres.", "warning");
      return;
    }
    if (pass !== confirmPass) {
      showToast("A confirmação da senha não confere.", "warning");
      return;
    }
    if (authStatus.auth_configured && pass === currentPass) {
      showToast("A nova senha deve ser diferente da senha atual.", "warning");
      return;
    }
    try {
      if (sbMode) {
        await api("/api/auth/password", {
          method: "POST",
          body: { current_password: currentPass, password: pass },
        });
        showToast("Senha atualizada com sucesso!", "success");
      } else {
        await api("/api/auth/setup", {
          method: "POST",
          body: {
            username: container.querySelector("#sa-user").value.trim(),
            current_password: currentPass,
            password: pass,
          },
        });
        showToast(authStatus.auth_configured ? "Senha atualizada com sucesso!" : "Proteção por senha configurada!", "success");
      }
      await ctx.refreshBootstrap();
      await renderSettings(container, ctx);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  container.querySelector("#st-backup-json")?.addEventListener("click", async () => {
    if (sbMode) {
      try {
        await downloadSupabaseBackupJson();
      } catch (err) {
        showToast(err.message, "error");
      }
    } else {
      window.location.href = "/api/backup/export.json";
    }
  });

  container.querySelector("#sa-logout-btn")?.addEventListener("click", async () => {
    await ctx.logout();
  });

  container.querySelector("#sa-logout-all-btn")?.addEventListener("click", async () => {
    if (!window.confirm("Encerrar todas as sessões ativas em todos os aparelhos?")) return;
    try {
      await api("/api/auth/logout-all", { method: "POST" });
      await ctx.logout();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  container.querySelector("#st-install-btn")?.addEventListener("click", async () => {
    await ctx.promptInstallPwa();
    await renderSettings(container, ctx);
  });

  container.querySelector("#st-goto-reports")?.addEventListener("click", () => {
    ctx.navigate("reports");
  });
}

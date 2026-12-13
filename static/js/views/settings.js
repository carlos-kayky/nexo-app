import { api, downloadSupabaseBackupJson, esc, isSupabaseMode, showToast } from "../api.js";
import { icon } from "../icons.js";

export async function renderSettings(container, ctx) {
  const [authStatus, dashData] = await Promise.all([api("/api/auth/status"), api("/api/dashboard")]);
  const settings = ctx.bootstrap.settings;
  const goals = dashData.goals;
  const sbMode = isSupabaseMode();

  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  const canInstall = Boolean(ctx.pwa?.deferredPrompt);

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

      <!-- Segurança e Autenticação -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Segurança, Conta e Banco Compartilhado</h2>
            <p class="card-subtitle">${sbMode ? "Autenticação Supabase Auth + RLS por usuário." : "Proteção obrigatória antes de acessar pelo celular via rede/HTTPS."}</p>
          </div>
          <span class="badge ${authStatus.auth_configured ? "badge-success" : "badge-warning"}">
            ${sbMode ? "Supabase Auth Ativo" : authStatus.auth_configured ? "Protegido por senha" : "Sem senha local"}
          </span>
        </div>

        <div class="alert alert-info" style="font-size:12.5px;">
          <strong>Conta pessoal ativa:</strong>
          ${
            sbMode
              ? `<strong>${esc(authStatus.username || "")}</strong>.<br />Banco compartilhado: <code>${esc(authStatus.project_url || "")}</code> (PostgreSQL + RLS).`
              : authStatus.auth_configured
                ? `Usuário ativo: <strong>${esc(authStatus.username || "configurado")}</strong>. Sessão via cookie HttpOnly.`
                : "Em modo local (127.0.0.1) a senha é opcional."
          }
          <br />
          <span>Conexão HTTPS: <strong>${authStatus.is_https ? "Ativa" : "HTTP local (no Android, acesse pela URL HTTPS da Vercel para instalar o app)"}</strong>.</span>
        </div>

        <form id="set-auth-form" class="form-grid">
          <div class="field">
            <label for="sa-user">${sbMode ? "E-mail da Conta" : "Usuário de Acesso *"}</label>
            <input id="sa-user" class="input" minlength="3" ${sbMode ? "disabled" : "required"} value="${esc(authStatus.username || "consultor")}" />
          </div>
          <div class="field">
            <label for="sa-pass">${authStatus.auth_configured ? "Nova Senha (mín. 6 caracteres)" : "Criar Senha (mín. 6 caracteres)"}</label>
            <div class="password-wrap">
              <input id="sa-pass" type="password" class="input" minlength="6" required placeholder="••••••" />
              <button type="button" id="sa-pass-toggle" class="password-toggle" aria-label="Mostrar senha" aria-pressed="false">${icon("eye", 16)}</button>
            </div>
          </div>
          <div class="field-full form-actions" style="justify-content:space-between;flex-wrap:wrap;">
            <div class="row-actions">
              ${
                authStatus.auth_configured
                  ? `<button type="button" id="sa-logout-btn" class="btn btn-outline">Sair da Conta</button>
                     <button type="button" id="sa-logout-all-btn" class="btn btn-danger">Encerrar todas sessões</button>`
                  : ""
              }
            </div>
            <button type="submit" class="btn btn-primary">${authStatus.auth_configured ? "Atualizar Senha" : "Ativar Proteção por Senha"}</button>
          </div>
        </form>
      </div>

      <!-- PWA & Sincronização -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Aplicativo Mobile (PWA) &amp; Sincronização</h2>
            <p class="card-subtitle">Computador e Android compartilham o mesmo banco ${sbMode ? "no Supabase" : "local"}.</p>
          </div>
        </div>

        <p style="margin:0 0 10px;font-size:13px;">
          <strong>Estado do App:</strong>
          ${isStandalone ? `<span class="badge badge-success">Instalado (Modo App)</span>` : `<span class="badge">Navegador Web</span>`}
          ${ctx.lastSyncAt ? `• Última sincronização: <strong>${esc(ctx.lastSyncAt)}</strong>` : ""}
        </p>

        ${
          !isStandalone && canInstall
            ? `<button id="st-install-btn" class="btn btn-primary" style="margin-bottom:12px;">Instalar Nexo na Tela Inicial</button>`
            : ""
        }

        <div class="alert alert-warning" style="font-size:12.5px;margin-bottom:0;">
          <strong>Sincronização Única (PC + Android):</strong><br />
          Todos os dados de clientes, funil, agenda, vendas, mensagens, base de conhecimento e metas são salvos direto no ${sbMode ? "Supabase" : "banco único"}, sem armazenamento paralelo no navegador. Requer conexão com a internet para gravar e consultar dados atualizados.
        </div>
      </div>

      <!-- Backup Rápido -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Backup Rápido &amp; LGPD</h2>
            <p class="card-subtitle">Mantenha cópias de segurança do banco único.</p>
          </div>
        </div>
        <div class="row-actions" style="flex-wrap:wrap;gap:10px;">
          <button id="st-backup-json" type="button" class="btn btn-outline">Baixar Backup (JSON)</button>
          ${!sbMode ? `<a class="btn btn-outline" href="/api/backup/export.db" download>Baixar Banco (.db)</a>` : ""}
          <button id="st-goto-reports" class="btn btn-outline">Abrir Relatórios</button>
        </div>
      </div>
    </div>
  `;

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

  const saPass = container.querySelector("#sa-pass");
  const saToggle = container.querySelector("#sa-pass-toggle");
  if (saPass && saToggle) {
    saToggle.addEventListener("click", () => {
      const showing = saPass.type === "text";
      saPass.type = showing ? "password" : "text";
      saToggle.innerHTML = icon(showing ? "eye" : "eyeOff", 16);
      saToggle.setAttribute("aria-label", showing ? "Mostrar senha" : "Ocultar senha");
      saToggle.setAttribute("aria-pressed", String(!showing));
    });
  }

  container.querySelector("#set-auth-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      if (sbMode) {
        await api("/api/auth/password", {
          method: "POST",
          body: { password: container.querySelector("#sa-pass").value },
        });
        showToast("Senha da conta Supabase atualizada!", "success");
      } else {
        await api("/api/auth/setup", {
          method: "POST",
          body: {
            username: container.querySelector("#sa-user").value.trim(),
            password: container.querySelector("#sa-pass").value,
          },
        });
        showToast("Proteção por senha configurada!", "success");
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
    if (!window.confirm("Encerrar todas as sessões ativas em todos os dispositivos?")) return;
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

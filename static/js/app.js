import { api, closeModal, esc, formatDateTime, showToast } from "./api.js";
import { icon } from "./icons.js";
import { renderDashboard } from "./views/dashboard.js";
import { openClientDetailModal, openClientFormModal, renderCRM } from "./views/crm.js";
import { renderKanban } from "./views/kanban.js";
import { renderMessages } from "./views/messages.js";
import { renderSimulator } from "./views/simulator.js";
import { renderAgenda } from "./views/agenda.js";
import { renderSales } from "./views/sales.js";
import { renderAssistant } from "./views/assistant.js";
import { renderKnowledge } from "./views/knowledge.js";
import { renderReports } from "./views/reports.js";
import { renderMore } from "./views/more.js";
import { renderSettings } from "./views/settings.js";

const ROUTES = {
  dashboard: {
    title: "Dashboard",
    subtitle: "Visão geral da rotina comercial e metas",
    render: renderDashboard,
  },
  crm: {
    title: "CRM de Clientes",
    subtitle: "Cadastro, histórico de atendimentos e alertas de inatividade",
    render: renderCRM,
  },
  kanban: {
    title: "Funil de Vendas",
    subtitle: "Acompanhamento visual por etapa da negociação",
    render: renderKanban,
  },
  agenda: {
    title: "Agenda e Follow-up",
    subtitle: "Calendário de retornos, pendências e compromissos",
    render: renderAgenda,
  },
  messages: {
    title: "Mensagens WhatsApp",
    subtitle: "Modelos comerciais naturais e abertura rápida no WhatsApp",
    render: renderMessages,
  },
  assistant: {
    title: "Nexo AI",
    subtitle: "Assistente pessoal para abordagem, objeções e produtividade",
    render: renderAssistant,
  },
  simulator: {
    title: "Simulador Financeiro",
    subtitle: "Cálculos verificados, comparação de propostas e portabilidade",
    render: renderSimulator,
  },
  knowledge: {
    title: "Base de Conhecimento",
    subtitle: "Produtos financeiros, regras e procedimentos operacionais",
    render: renderKnowledge,
  },
  sales: {
    title: "Vendas e Comissões",
    subtitle: "Operações concluídas e controle manual de comissões",
    render: renderSales,
  },
  reports: {
    title: "Relatórios e Backup",
    subtitle: "Análises gerenciais, exportação Excel/CSV, impressão e backup",
    render: renderReports,
  },
  more: {
    title: "Mais Opções",
    subtitle: "Agenda, Simulador, Vendas, Relatórios, Nexo AI e Configurações",
    render: renderMore,
  },
  settings: {
    title: "Configurações",
    subtitle: "Perfil, metas, conta, segurança e aplicativo",
    render: renderSettings,
  },
};

const BOTTOM_PRIMARY_ROUTES = new Set(["dashboard", "crm", "kanban", "messages"]);

const state = {
  route: "dashboard",
  routeParams: {},
  bootstrap: null,
  lastSyncAt: null,
  lastSyncMs: 0,
  pwa: {
    deferredPrompt: null,
  },
};

const ctx = {
  get bootstrap() {
    return state.bootstrap;
  },
  get lastSyncAt() {
    return state.lastSyncAt;
  },
  get pwa() {
    return state.pwa;
  },
  async promptInstallPwa() {
    if (!state.pwa.deferredPrompt) {
      showToast("Use o menu do navegador ('Adicionar à tela inicial') para instalar.", "info");
      return false;
    }
    state.pwa.deferredPrompt.prompt();
    const choice = await state.pwa.deferredPrompt.userChoice;
    state.pwa.deferredPrompt = null;
    if (choice && choice.outcome === "accepted") {
      showToast("Aplicativo Nexo instalado!", "success");
      return true;
    }
    return false;
  },
  async refreshBootstrap() {
    state.bootstrap = await api("/api/bootstrap");
    state.lastSyncMs = Date.now();
    state.lastSyncAt = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    updateHeaderBadges();
  },
  async navigate(route, params = {}) {
    if (!ROUTES[route]) route = "dashboard";
    state.route = route;
    state.routeParams = params;
    window.location.hash = route;
    closeMobileSidebar();
    await renderCurrentRoute();
  },
  async reloadCurrent() {
    await renderCurrentRoute();
  },
  async openClientById(clientId) {
    await openClientDetailModal(ctx, clientId, () => renderCurrentRoute());
  },
  async logout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignora erro de rede no logout
    }
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: "CLEAR_API_CACHE" });
    }
    state.bootstrap = null;
    await checkAuthAndBoot();
  },
};

function updateHeaderBadges() {
  const notif = state.bootstrap?.notifications;
  const totalAlerts = notif?.total_alerts || 0;
  const pendingFollowups = (notif?.overdue_followups?.length || 0) + (notif?.today_followups?.length || 0);

  const notifBadge = document.getElementById("notif-count");
  notifBadge.textContent = String(totalAlerts);
  notifBadge.hidden = totalAlerts === 0;

  const agendaBadge = document.getElementById("nav-badge-agenda");
  agendaBadge.textContent = String(pendingFollowups);
  agendaBadge.hidden = pendingFollowups === 0;

  const bottomDot = document.getElementById("bottom-badge-more");
  if (bottomDot) {
    bottomDot.hidden = pendingFollowups === 0;
  }

  const demoBanner = document.getElementById("demo-banner");
  demoBanner.hidden = !state.bootstrap?.has_demo_data;

  const authLabel = document.getElementById("sidebar-auth-status");
  if (authLabel && state.bootstrap?.auth) {
    if (state.bootstrap.auth.mode === "supabase") {
      authLabel.textContent = `Nexo conectado (${state.bootstrap.auth.username || "conta pessoal"}).`;
    } else {
      authLabel.textContent = state.bootstrap.auth.auth_configured
        ? `Sessão protegida (${state.bootstrap.auth.username || "pessoal"}).`
        : "Modo local aberto. Ative senha em Configurações.";
    }
  }
}

function updateBottomNav() {
  const activeBottom = BOTTOM_PRIMARY_ROUTES.has(state.route) ? state.route : "more";
  document.querySelectorAll(".bottom-nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.bottomRoute === activeBottom);
  });
}

async function renderCurrentRoute() {
  const meta = ROUTES[state.route];
  document.getElementById("page-title").textContent = meta.title;
  document.getElementById("page-subtitle").textContent = meta.subtitle;

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.route === state.route);
  });
  updateBottomNav();
  closeMobileSearch();

  const content = document.getElementById("app-content");
  content.classList.remove("route-enter");
  content.innerHTML = `<div class="loading-box">Carregando ${esc(meta.title)}...</div>`;
  try {
    await meta.render(content, ctx, state.routeParams);
    void content.offsetWidth;
    content.classList.add("route-enter");
  } catch (err) {
    content.innerHTML = `<div class="alert alert-danger">Erro ao carregar tela: ${esc(err.message)}</div>`;
  }
}

function closeMobileSearch() {
  const wrap = document.querySelector(".global-search-wrap");
  const btn = document.getElementById("mobile-search-btn");
  const drop = document.getElementById("global-search-results");
  if (wrap) wrap.classList.remove("mobile-search-open");
  if (btn) btn.setAttribute("aria-expanded", "false");
  if (drop) drop.hidden = true;
}

function openMobileSidebar() {
  document.getElementById("sidebar").classList.add("open");
  document.getElementById("sidebar-backdrop").hidden = false;
}

function closeMobileSidebar() {
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("sidebar-backdrop").hidden = true;
}

function renderNotificationsPopover() {
  const pop = document.getElementById("notif-popover");
  const notif = state.bootstrap?.notifications;
  if (!notif || notif.total_alerts === 0) {
    pop.innerHTML = `<div style="padding:10px;" class="muted">Nenhum alerta pendente no momento.</div>`;
    return;
  }

  let html = "";
  if (notif.overdue_followups.length > 0) {
    html += `<div class="search-group-title" style="color:var(--danger);">Follow-ups Atrasados (${notif.overdue_followups.length})</div>`;
    html += notif.overdue_followups
      .slice(0, 5)
      .map(
        (f) => `
      <button class="search-hit" data-notif-route="agenda">
        <strong>${esc(f.title)}</strong>
        <span>${esc(f.client_name)} • ${esc(formatDateTime(f.scheduled_at))}</span>
      </button>
    `
      )
      .join("");
  }
  if (notif.today_followups.length > 0) {
    html += `<div class="search-group-title">Retornos de Hoje (${notif.today_followups.length})</div>`;
    html += notif.today_followups
      .slice(0, 5)
      .map(
        (f) => `
      <button class="search-hit" data-notif-route="agenda">
        <strong>${esc(f.title)}</strong>
        <span>${esc(f.client_name)} • ${esc(formatDateTime(f.scheduled_at))}</span>
      </button>
    `
      )
      .join("");
  }
  if (notif.stale_clients.length > 0) {
    html += `<div class="search-group-title">Clientes sem acompanhamento (${notif.stale_clients.length})</div>`;
    html += notif.stale_clients
      .slice(0, 5)
      .map(
        (c) => `
      <button class="search-hit" data-notif-client="${c.id}">
        <strong>${esc(c.name)}</strong>
        <span>${esc(c.product_interest)} • ${esc(c.stage)}</span>
      </button>
    `
      )
      .join("");
  }

  pop.innerHTML = html;
  pop.querySelectorAll("[data-notif-route]").forEach((b) => {
    b.addEventListener("click", () => {
      pop.hidden = true;
      ctx.navigate(b.dataset.notifRoute);
    });
  });
  pop.querySelectorAll("[data-notif-client]").forEach((b) => {
    b.addEventListener("click", () => {
      pop.hidden = true;
      ctx.openClientById(Number(b.dataset.notifClient));
    });
  });
}

function renderAuthScreen(authStatus) {
  const screen = document.getElementById("auth-screen");
  const body = document.getElementById("auth-screen-body");
  const isSupabase = authStatus.mode === "supabase";

  if (isSupabase) {
    let authTab = "login";

    const renderSupabaseAuthForm = () => {
      const isSignup = authTab === "signup";
      const minPassLen = isSignup ? 8 : 6;
      body.innerHTML = `
        <div class="tabs tabs-segmented">
          <button type="button" class="tab-btn ${!isSignup ? "active" : ""}" data-auth-tab="login">Entrar</button>
          <button type="button" class="tab-btn ${isSignup ? "active" : ""}" data-auth-tab="signup">Criar Conta</button>
        </div>
        <h2 class="auth-title">
          ${isSignup ? "Criar conta no NEXO" : "Bem-vindo ao NEXO"}
        </h2>
        <p class="auth-desc">
          ${
            isSignup
              ? "Crie sua conta gratuita para usar o Nexo no computador e no Android com seus próprios dados."
              : "Entre com seu e-mail e senha para manter seu trabalho conectado entre computador e Android."
          }
        </p>
        <form id="auth-form" class="auth-form">
          <div class="field">
            <label for="auth-email">E-mail</label>
            <input id="auth-email" type="email" class="input" autocomplete="email" required placeholder="seu@email.com" />
          </div>
          <div class="field">
            <label for="auth-pass">${isSignup ? "Senha (mín. 8 caracteres)" : "Senha"}</label>
            <div class="password-wrap">
              <input id="auth-pass" type="password" class="input" autocomplete="${isSignup ? "new-password" : "current-password"}" minlength="${minPassLen}" required />
              <button type="button" id="auth-pass-toggle" class="password-toggle" aria-label="Mostrar senha" aria-pressed="false">${icon("eye", 16)}</button>
            </div>
          </div>
          ${
            isSignup
              ? `<div class="field">
                   <label for="auth-pass-confirm">Confirmar senha</label>
                   <div class="password-wrap">
                     <input id="auth-pass-confirm" type="password" class="input" autocomplete="new-password" minlength="8" required />
                     <button type="button" id="auth-pass-confirm-toggle" class="password-toggle" aria-label="Mostrar senha" aria-pressed="false">${icon("eye", 16)}</button>
                   </div>
                 </div>
                 <div class="auth-lgpd-box">
                   <strong>Privacidade (LGPD):</strong> Seus dados ficam isolados na sua conta com conexão criptografada (HTTPS) e nunca devem incluir CPF, RG ou senhas bancárias. Você pode exportar ou excluir clientes a qualquer momento.
                 </div>`
              : ""
          }
          <div id="auth-info" class="alert alert-info" style="margin:0;" hidden></div>
          <div id="auth-error" class="alert alert-danger" style="margin:0;" hidden></div>
          <button type="submit" id="auth-submit-btn" class="btn btn-primary" style="width:100%;">
            ${isSignup ? "Criar conta e entrar" : "Entrar no Nexo"}
          </button>
          <p class="auth-footnote">
            Cada conta possui seus próprios dados isolados com segurança.
          </p>
        </form>
      `;

      body.querySelectorAll("[data-auth-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          authTab = btn.dataset.authTab;
          renderSupabaseAuthForm();
        });
      });

      const errEl = body.querySelector("#auth-error");
      const infoEl = body.querySelector("#auth-info");
      const submitBtn = body.querySelector("#auth-submit-btn");
      const passInput = body.querySelector("#auth-pass");
      const passConfirmInput = body.querySelector("#auth-pass-confirm");

      const bindEyeToggle = (inputEl, toggleBtn) => {
        if (!inputEl || !toggleBtn) return;
        toggleBtn.addEventListener("click", () => {
          const showing = inputEl.type === "text";
          inputEl.type = showing ? "password" : "text";
          toggleBtn.innerHTML = icon(showing ? "eye" : "eyeOff", 16);
          toggleBtn.setAttribute("aria-label", showing ? "Mostrar senha" : "Ocultar senha");
          toggleBtn.setAttribute("aria-pressed", String(!showing));
        });
      };

      bindEyeToggle(passInput, body.querySelector("#auth-pass-toggle"));
      bindEyeToggle(passConfirmInput, body.querySelector("#auth-pass-confirm-toggle"));

      body.querySelector("#auth-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        errEl.hidden = true;
        infoEl.hidden = true;
        const email = body.querySelector("#auth-email").value.trim();
        const password = passInput.value;
        if (isSignup) {
          if (password.length < 8) {
            errEl.textContent = "A senha deve ter pelo menos 8 caracteres.";
            errEl.hidden = false;
            return;
          }
          if (password !== (passConfirmInput?.value || "")) {
            errEl.textContent = "A confirmação da senha não confere.";
            errEl.hidden = false;
            return;
          }
        }
        submitBtn.disabled = true;
        try {
          const endpoint = isSignup ? "/api/auth/signup" : "/api/auth/login";
          const res = await api(endpoint, { method: "POST", body: { email, password } });
          if (res.confirmation_required) {
            infoEl.textContent = res.message;
            infoEl.hidden = false;
            submitBtn.disabled = false;
            return;
          }
          screen.hidden = true;
          await startAuthenticatedApp();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.hidden = false;
          submitBtn.disabled = false;
        }
      });
    };

    renderSupabaseAuthForm();
    screen.hidden = false;
    return;
  }

  const needsInitialSetup = !authStatus.auth_configured;

  body.innerHTML = `
    <h2 style="margin:0 0 6px;font-size:18px;">
      ${needsInitialSetup ? "Configurar Senha de Acesso" : "Bem-vindo ao NEXO"}
    </h2>
    <p class="muted" style="margin:0 0 16px;font-size:13px;">
      ${
        needsInitialSetup
          ? "O acesso remoto está ativo. Crie seu usuário e senha para proteger os dados comerciais."
          : "Informe seu usuário e senha para acessar o CRM e os dados sincronizados."
      }
    </p>
    <form id="auth-form" style="display:flex;flex-direction:column;gap:12px;">
      <div class="field">
        <label for="auth-user">Usuário</label>
        <input id="auth-user" class="input" autocomplete="username" minlength="3" required value="${needsInitialSetup ? "consultor" : ""}" />
      </div>
      <div class="field">
        <label for="auth-pass">Senha</label>
        <input id="auth-pass" type="password" class="input" autocomplete="${needsInitialSetup ? "new-password" : "current-password"}" minlength="6" required />
      </div>
      <div id="auth-error" class="alert alert-danger" style="margin:0;" hidden></div>
      <button type="submit" class="btn btn-primary" style="width:100%;">
        ${needsInitialSetup ? "Criar Acesso e Entrar" : "Entrar"}
      </button>
    </form>
  `;

  screen.hidden = false;
  const errEl = body.querySelector("#auth-error");
  body.querySelector("#auth-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const username = body.querySelector("#auth-user").value.trim();
    const password = body.querySelector("#auth-pass").value;
    try {
      const endpoint = needsInitialSetup ? "/api/auth/setup" : "/api/auth/login";
      await api(endpoint, { method: "POST", body: { username, password } });
      screen.hidden = true;
      await startAuthenticatedApp();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

function updateOnlineBanner(forceOffline = false) {
  const banner = document.getElementById("offline-banner");
  if (!banner) return;
  banner.hidden = navigator.onLine && !forceOffline;
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {
        // Registro silencioso caso ambiente bloqueie SW
      });
  }
}

function setupGlobalEvents() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => ctx.navigate(btn.dataset.route));
  });

  document.querySelectorAll(".bottom-nav-item").forEach((btn) => {
    btn.addEventListener("click", () => ctx.navigate(btn.dataset.bottomRoute));
  });

  document.getElementById("menu-toggle-btn").addEventListener("click", openMobileSidebar);
  document.getElementById("close-sidebar-btn").addEventListener("click", closeMobileSidebar);
  document.getElementById("sidebar-backdrop").addEventListener("click", closeMobileSidebar);

  document.getElementById("modal-close-btn").addEventListener("click", closeModal);
  document.getElementById("modal-overlay").addEventListener("click", (e) => {
    if (e.target.id === "modal-overlay") closeModal();
  });

  document.getElementById("quick-new-client-btn").addEventListener("click", () => {
    openClientFormModal(ctx);
  });

  document.getElementById("clear-demo-banner-btn").addEventListener("click", async () => {
    if (!window.confirm("Remover os dados fictícios de demonstração?")) return;
    try {
      await api("/api/demo/clear", { method: "POST" });
      showToast("Dados de demonstração removidos!", "success");
      await ctx.refreshBootstrap();
      await ctx.reloadCurrent();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // PWA install prompt
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.pwa.deferredPrompt = e;
  });

  // Online / Offline, Auto-sync & Auth events
  async function autoSyncIfNeeded(forceReload = false) {
    if (!state.bootstrap || !navigator.onLine) return;
    const modal = document.getElementById("modal-overlay");
    if (modal && !modal.hidden) return;
    if (!forceReload && Date.now() - state.lastSyncMs < 15000) return;
    try {
      await ctx.refreshBootstrap();
      await renderCurrentRoute();
    } catch {
      // Silencioso em auto-sync
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      autoSyncIfNeeded(false);
    }
  });

  window.addEventListener("online", () => {
    updateOnlineBanner(false);
    showToast("Conexão restabelecida. Sincronizando dados...", "success");
    autoSyncIfNeeded(true);
  });
  window.addEventListener("offline", () => {
    updateOnlineBanner(true);
  });
  window.addEventListener("nexo:offline-cache", () => {
    updateOnlineBanner(true);
  });
  window.addEventListener("nexo:auth-required", async () => {
    try {
      const authStatus = await api("/api/auth/status");
      if (authStatus.auth_required && !authStatus.authenticated) {
        renderAuthScreen(authStatus);
      }
    } catch {
      // Ignora em modo offline
    }
  });

  // Notificações
  const notifBtn = document.getElementById("notif-btn");
  const notifPop = document.getElementById("notif-popover");
  notifBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (notifPop.hidden) {
      renderNotificationsPopover();
      notifPop.hidden = false;
    } else {
      notifPop.hidden = true;
    }
  });

  // Busca global
  const searchWrap = document.querySelector(".global-search-wrap");
  const mobileSearchBtn = document.getElementById("mobile-search-btn");
  const searchInp = document.getElementById("global-search-input");
  const searchDrop = document.getElementById("global-search-results");
  let timer = null;

  if (mobileSearchBtn && searchWrap) {
    mobileSearchBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = !searchWrap.classList.contains("mobile-search-open");
      if (willOpen) {
        searchWrap.classList.add("mobile-search-open");
        mobileSearchBtn.setAttribute("aria-expanded", "true");
        setTimeout(() => searchInp.focus(), 20);
      } else {
        closeMobileSearch();
      }
    });
  }

  searchInp.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMobileSearch();
  });

  searchInp.addEventListener("input", () => {
    clearTimeout(timer);
    const q = searchInp.value.trim();
    if (q.length < 2) {
      searchDrop.hidden = true;
      return;
    }
    timer = setTimeout(async () => {
      try {
        const res = await api(`/api/search?q=${encodeURIComponent(q)}`);
        const hasAny =
          res.clients.length || res.templates.length || res.knowledge.length || res.sales.length;
        if (!hasAny) {
          searchDrop.innerHTML = `<div style="padding:10px;" class="muted">Nenhum resultado para "${esc(q)}".</div>`;
          searchDrop.hidden = false;
          return;
        }
        let html = "";
        if (res.clients.length) {
          html += `<div class="search-group-title">Clientes</div>`;
          html += res.clients
            .map(
              (c) => `
            <button class="search-hit" data-gs-client="${c.id}">
              <strong>${esc(c.name)}</strong>
              <span>${esc(c.product_interest)} • ${esc(c.stage)}</span>
            </button>
          `
            )
            .join("");
        }
        if (res.templates.length) {
          html += `<div class="search-group-title">Mensagens WhatsApp</div>`;
          html += res.templates
            .map(
              (t) => `
            <button class="search-hit" data-gs-route="messages">
              <strong>${esc(t.title)}</strong>
              <span>${esc(t.category)} • Tom ${esc(t.tone)}</span>
            </button>
          `
            )
            .join("");
        }
        if (res.knowledge.length) {
          html += `<div class="search-group-title">Base de Conhecimento</div>`;
          html += res.knowledge
            .map(
              (k) => `
            <button class="search-hit" data-gs-route="knowledge">
              <strong>${esc(k.title)}</strong>
              <span>${esc(k.category)} • ${esc(k.verification_status)}</span>
            </button>
          `
            )
            .join("");
        }
        if (res.sales.length) {
          html += `<div class="search-group-title">Vendas</div>`;
          html += res.sales
            .map(
              (s) => `
            <button class="search-hit" data-gs-route="sales">
              <strong>${esc(s.client_name)}</strong>
              <span>${esc(s.product)} • ${esc(s.partner_bank)}</span>
            </button>
          `
            )
            .join("");
        }
        searchDrop.innerHTML = html;
        searchDrop.hidden = false;

        searchDrop.querySelectorAll("[data-gs-client]").forEach((b) => {
          b.addEventListener("click", () => {
            searchDrop.hidden = true;
            ctx.openClientById(Number(b.dataset.gsClient));
          });
        });
        searchDrop.querySelectorAll("[data-gs-route]").forEach((b) => {
          b.addEventListener("click", () => {
            searchDrop.hidden = true;
            ctx.navigate(b.dataset.gsRoute);
          });
        });
      } catch {
        searchDrop.hidden = true;
      }
    }, 220);
  });

  document.addEventListener("keydown", (e) => {
    const modalOverlay = document.getElementById("modal-overlay");
    if (e.key === "Escape") {
      if (modalOverlay && !modalOverlay.hidden) {
        closeModal();
        return;
      }
      notifPop.hidden = true;
      closeMobileSearch();
      return;
    }

    const isCtrlK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";
    const isSlash = e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "");
    if (isCtrlK || isSlash) {
      const authScreen = document.getElementById("auth-screen");
      if (authScreen && !authScreen.hidden) return;
      e.preventDefault();
      if (window.innerWidth <= 640 && searchWrap) {
        searchWrap.classList.add("mobile-search-open");
        if (mobileSearchBtn) mobileSearchBtn.setAttribute("aria-expanded", "true");
      }
      searchInp.focus();
      searchInp.select();
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".notif-wrap")) notifPop.hidden = true;
    if (!e.target.closest(".global-search-wrap") && !e.target.closest("#mobile-search-btn")) {
      closeMobileSearch();
    }
  });

  window.addEventListener("hashchange", () => {
    const h = window.location.hash.replace("#", "");
    if (ROUTES[h] && h !== state.route) {
      state.route = h;
      state.routeParams = {};
      renderCurrentRoute();
    }
  });
}

async function startAuthenticatedApp() {
  await ctx.refreshBootstrap();
  const initialRoute = window.location.hash.replace("#", "");
  state.route = ROUTES[initialRoute] ? initialRoute : "dashboard";
  await renderCurrentRoute();
}

async function checkAuthAndBoot() {
  try {
    const authStatus = await api("/api/auth/status");
    if (authStatus.auth_required && !authStatus.authenticated) {
      renderAuthScreen(authStatus);
      return;
    }
    document.getElementById("auth-screen").hidden = true;
    await startAuthenticatedApp();
  } catch (err) {
    // Se offline com cache de bootstrap disponível, tenta abrir em modo leitura
    try {
      await startAuthenticatedApp();
    } catch {
      document.getElementById("app-content").innerHTML = `
        <div class="alert alert-danger">
          Falha ao conectar ao servidor: ${esc(err.message)}
        </div>
      `;
    }
  }
}

function hideSplash() {
  const splash = document.getElementById("app-splash");
  if (splash) {
    splash.hidden = true;
  }
}

async function init() {
  registerServiceWorker();
  setupGlobalEvents();
  updateOnlineBanner(false);
  await checkAuthAndBoot();
  hideSplash();
}

init();

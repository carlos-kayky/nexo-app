import { esc, isSupabaseMode, showToast } from "../api.js";
import { icon } from "../icons.js";

export async function renderMore(container, ctx) {
  const pendingFollowups =
    (ctx.bootstrap?.notifications?.overdue_followups?.length || 0) +
    (ctx.bootstrap?.notifications?.today_followups?.length || 0);

  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  const canInstall = Boolean(ctx.pwa?.deferredPrompt);
  const isOnline = navigator.onLine;
  const sbMode = isSupabaseMode();

  const items = [
    {
      route: "agenda",
      iconName: "calendar",
      title: "Agenda e Follow-up",
      desc: pendingFollowups > 0 ? `${pendingFollowups} retorno(s) pendente(s)` : "Calendário e compromissos",
    },
    {
      route: "simulator",
      iconName: "calculator",
      title: "Simulador Financeiro",
      desc: "Parcelas, CET, comparador e portabilidade",
    },
    {
      route: "sales",
      iconName: "dollar",
      title: "Vendas e Comissões",
      desc: "Operações concluídas e resultados",
    },
    {
      route: "reports",
      iconName: "chart",
      title: "Relatórios",
      desc: "Indicadores, Excel, CSV e impressão",
    },
    {
      route: "assistant",
      iconName: "sparkles",
      title: "Nexo AI",
      desc: "Respostas práticas, objeções e roteiros",
    },
    {
      route: "knowledge",
      iconName: "book",
      title: "Base de Conhecimento",
      desc: "Produtos, regras e procedimentos",
    },
    {
      route: "settings",
      iconName: "settings",
      title: "Configurações",
      desc: "Perfil, metas, conta e aplicativo",
    },
  ];

  container.innerHTML = `
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div>
          <strong style="font-size:15px;">${sbMode ? "Nexo Nuvem (Supabase)" : "Sincronização &amp; Banco Único"}</strong>
          <div class="muted" style="font-size:12.5px;margin-top:2px;">
            Status: <span class="badge ${isOnline ? "badge-success" : "badge-warning"}">${isOnline ? "Sincronizado online" : "Sem internet"}</span>
            ${ctx.lastSyncAt ? `• Última sincronização: <strong>${esc(ctx.lastSyncAt)}</strong>` : ""}
          </div>
        </div>
        <button id="more-sync-btn" class="btn btn-sm btn-outline">${icon("refresh", 14)} Sincronizar agora</button>
      </div>
    </div>

    ${
      !isStandalone
        ? `
      <div class="card" style="margin-bottom:14px;background:var(--nexo-blue-50);border-color:var(--nexo-blue-200);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div style="display:flex;align-items:flex-start;gap:10px;">
            <span style="color:var(--primary);margin-top:2px;">${icon("smartphone", 20)}</span>
            <div>
              <strong style="color:var(--nexo-navy-950);">Instalar Nexo no Android</strong>
              <div style="font-size:12.5px;color:#1E3A8A;margin-top:2px;">
                ${
                  canInstall
                    ? "Toque ao lado para instalar o Nexo com ícone próprio na tela inicial."
                    : "No Chrome do Android, toque no menu (⋮) e escolha 'Instalar aplicativo' ou 'Adicionar à tela inicial'."
                }
              </div>
            </div>
          </div>
          ${canInstall ? `<button id="more-install-btn" class="btn btn-primary">Instalar App</button>` : ""}
        </div>
      </div>
    `
        : ""
    }

    <div class="more-grid">
      ${items
        .map(
          (it) => `
        <button class="more-tile" data-more-route="${it.route}">
          <div class="more-tile-icon">${icon(it.iconName, 20)}</div>
          <div>
            <strong>${esc(it.title)}</strong>
            <span>${esc(it.desc)}</span>
          </div>
        </button>
      `
        )
        .join("")}
    </div>
  `;

  container.querySelectorAll("[data-more-route]").forEach((btn) => {
    btn.addEventListener("click", () => ctx.navigate(btn.dataset.moreRoute));
  });

  container.querySelector("#more-sync-btn")?.addEventListener("click", async () => {
    try {
      await ctx.refreshBootstrap();
      showToast("Dados sincronizados com o Nexo!", "success");
      await renderMore(container, ctx);
    } catch (err) {
      showToast(err.message || "Sem conexão para sincronizar.", "warning");
    }
  });

  container.querySelector("#more-install-btn")?.addEventListener("click", async () => {
    const installed = await ctx.promptInstallPwa();
    if (installed) {
      await renderMore(container, ctx);
    }
  });
}

import {
  api,
  downloadSupabaseBackupJson,
  downloadSupabaseReportCsv,
  downloadSupabaseReportExcel,
  esc,
  formatBRL,
  isSupabaseMode,
  showToast,
} from "../api.js";
import { renderHorizontalBars } from "../charts.js";

const REPORT_LABELS = [
  { id: "clientes", label: "Relatório de Clientes" },
  { id: "vendas", label: "Relatório de Vendas" },
  { id: "produtividade", label: "Relatório de Produtividade" },
  { id: "followups", label: "Relatório de Follow-ups" },
  { id: "conversao", label: "Relatório de Conversão" },
];

const SUMMARY_NAMES = {
  total_clients: "Total de Clientes",
  active_pipeline: "Em Andamento no Funil",
  closed_won: "Vendas Concluídas",
  stale_clients: "Sem Acompanhamento",
  total_sales: "Vendas no Período",
  total_operation: "Produção Total (R$)",
  average_ticket: "Ticket Médio (R$)",
  expected_commission: "Comissão Prevista (R$)",
  received_commission: "Comissão Recebida (R$)",
  pending_commission: "Comissão Pendente (R$)",
  interactions_logged: "Interações Registradas",
  new_leads: "Novos Leads",
  simulations_and_proposals: "Simulações / Propostas",
  followups_completed: "Follow-ups Concluídos",
  followups_total_period: "Follow-ups no Período",
  total_followups: "Total de Follow-ups",
  completed: "Concluídos",
  pending: "Pendentes",
  overdue: "Atrasados",
  due_today: "Para Hoje",
  completion_rate_pct: "Taxa de Conclusão (%)",
  total_leads: "Total de Leads",
  reached_simulation_or_beyond: "Chegaram à Simulação+",
  closed_lost: "Perdidos",
  conversion_rate_pct: "Taxa de Conversão (%)",
};

export async function renderReports(container, ctx) {
  let reportType = "clientes";
  let startDate = "";
  let endDate = "";

  const sbMode = isSupabaseMode();

  container.innerHTML = `
    <div class="card no-print" style="margin-bottom:16px;">
      <div class="toolbar">
        <select id="rep-type" class="select">
          ${REPORT_LABELS.map((r) => `<option value="${r.id}">${r.label}</option>`).join("")}
        </select>
        <div style="display:flex;align-items:center;gap:6px;">
          <label for="rep-start" style="font-size:12px;">De:</label>
          <input id="rep-start" type="date" class="input" style="width:auto;" />
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <label for="rep-end" style="font-size:12px;">Até:</label>
          <input id="rep-end" type="date" class="input" style="width:auto;" />
        </div>
        <button id="rep-apply" class="btn btn-outline">Atualizar</button>
        <div class="toolbar-spacer"></div>
        <a id="rep-csv" class="btn btn-outline" href="#">Exportar CSV</a>
        <a id="rep-xlsx" class="btn btn-primary" href="#">Exportar Excel</a>
        <button id="rep-print" class="btn btn-outline">Imprimir / PDF</button>
      </div>
    </div>

    <div id="rep-preview" class="card" style="margin-bottom:16px;">Carregando relatório...</div>

    <div class="card no-print">
      <div class="card-header">
        <div>
          <h2 class="card-title">Backup, Restauração e Limpeza de Dados</h2>
          <p class="card-subtitle">Exporte seus dados com segurança (LGPD) ou limpe os dados fictícios iniciais.</p>
        </div>
      </div>
      <div class="row-actions" style="flex-wrap:wrap;gap:10px;">
        <button id="bk-export-json" type="button" class="btn btn-outline">Baixar Backup Completo (JSON)</button>
        ${!sbMode ? `<a class="btn btn-outline" href="/api/backup/export.db" download>Baixar Banco SQLite (.db)</a>` : ""}
        <label class="btn btn-outline" style="cursor:pointer;">
          Restaurar Backup (JSON)
          <input id="bk-import-file" type="file" accept=".json,application/json" hidden />
        </label>
        <button id="bk-clear-demo" class="btn btn-danger">Remover Dados Demo Fictícios</button>
        <button id="bk-seed-demo" class="btn btn-ghost">Recarregar Dados Demo</button>
      </div>
    </div>
  `;

  function updateExportLinks() {
    if (sbMode) return;
    const qs = new URLSearchParams();
    if (startDate) qs.set("start_date", startDate);
    if (endDate) qs.set("end_date", endDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    container.querySelector("#rep-csv").href = `/api/reports/${reportType}/export.csv${suffix}`;
    container.querySelector("#rep-xlsx").href = `/api/reports/${reportType}/export.xlsx${suffix}`;
  }

  function formatSummaryVal(key, val) {
    if (typeof val === "number" && (key.includes("operation") || key.includes("commission") || key.includes("ticket"))) {
      return formatBRL(val);
    }
    if (key.endsWith("_pct")) return `${val}%`;
    return String(val);
  }

  async function loadReport() {
    updateExportLinks();
    const qs = new URLSearchParams();
    if (startDate) qs.set("start_date", startDate);
    if (endDate) qs.set("end_date", endDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const rep = await api(`/api/reports/${reportType}${suffix}`);

    const summaryCards = Object.entries(rep.summary)
      .map(
        ([k, v]) => `
      <div class="kpi-card">
        <div class="kpi-label">${esc(SUMMARY_NAMES[k] || k)}</div>
        <div class="kpi-value" style="font-size:20px;">${esc(formatSummaryVal(k, v))}</div>
      </div>
    `
      )
      .join("");

    let breakdownHtml = "";
    if (rep.breakdowns?.by_stage) {
      breakdownHtml = `<div style="margin-bottom:16px;">${renderHorizontalBars(rep.breakdowns.by_stage, { labelKey: "label", valueKey: "value" })}</div>`;
    } else if (rep.breakdowns?.by_channel) {
      breakdownHtml = `<div style="margin-bottom:16px;">${renderHorizontalBars(rep.breakdowns.by_channel, { labelKey: "label", valueKey: "value" })}</div>`;
    } else if (rep.breakdowns?.by_origin) {
      breakdownHtml = `
        <div class="grid grid-2" style="margin-bottom:16px;">
          <div>
            <h3 style="font-size:13.5px;margin:0 0 8px;">Conversão por Origem</h3>
            ${renderHorizontalBars(rep.breakdowns.by_origin, { labelKey: "label", valueKey: "total", formatValue: (v, it) => `${it.won}/${v} (${it.rate_pct}%)` })}
          </div>
          <div>
            <h3 style="font-size:13.5px;margin:0 0 8px;">Conversão por Produto</h3>
            ${renderHorizontalBars(rep.breakdowns.by_product, { labelKey: "label", valueKey: "total", formatValue: (v, it) => `${it.won}/${v} (${it.rate_pct}%)` })}
          </div>
        </div>
      `;
    }

    container.querySelector("#rep-preview").innerHTML = `
      <div class="card-header">
        <div>
          <h2 class="card-title">${esc(rep.title)}</h2>
          <p class="card-subtitle">NEXO • Gerado em ${esc(rep.generated_at)}</p>
        </div>
      </div>
      ${rep.note ? `<div class="alert alert-info">${esc(rep.note)}</div>` : ""}
      <div class="grid grid-4" style="margin-bottom:16px;">${summaryCards}</div>
      ${breakdownHtml}
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>${rep.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>
          </thead>
          <tbody>
            ${
              rep.rows.length === 0
                ? `<tr><td colspan="${rep.columns.length}" class="muted">Nenhum registro encontrado para este filtro.</td></tr>`
                : rep.rows.map((r) => `<tr>${r.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("")
            }
          </tbody>
        </table>
      </div>
    `;
  }

  container.querySelector("#rep-type").addEventListener("change", (e) => {
    reportType = e.target.value;
    loadReport();
  });
  container.querySelector("#rep-apply").addEventListener("click", () => {
    startDate = container.querySelector("#rep-start").value;
    endDate = container.querySelector("#rep-end").value;
    loadReport();
  });
  container.querySelector("#rep-print").addEventListener("click", () => window.print());

  if (sbMode) {
    container.querySelector("#rep-csv").addEventListener("click", async (e) => {
      e.preventDefault();
      try {
        await downloadSupabaseReportCsv(reportType, startDate, endDate);
      } catch (err) {
        showToast(err.message, "error");
      }
    });
    container.querySelector("#rep-xlsx").addEventListener("click", async (e) => {
      e.preventDefault();
      try {
        await downloadSupabaseReportExcel(reportType, startDate, endDate);
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  container.querySelector("#bk-export-json").addEventListener("click", async () => {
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

  container.querySelector("#bk-clear-demo").addEventListener("click", async () => {
    if (!window.confirm("Remover todos os clientes e vendas fictícios de demonstração?")) return;
    try {
      await api("/api/demo/clear", { method: "POST" });
      showToast("Dados de demonstração removidos!", "success");
      await ctx.refreshBootstrap();
      await loadReport();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  container.querySelector("#bk-seed-demo").addEventListener("click", async () => {
    if (!window.confirm("Recarregar os dados fictícios de demonstração? (Seus registros reais não serão apagados.)")) return;
    try {
      await api("/api/demo/seed", { method: "POST" });
      showToast("Dados de demonstração recarregados!", "success");
      await ctx.refreshBootstrap();
      await loadReport();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  container.querySelector("#bk-import-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!window.confirm("Restaurar backup substituirá os dados atuais deste banco local. Continuar?")) {
      e.target.value = "";
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await api("/api/backup/import", { method: "POST", body: parsed });
      showToast("Backup restaurado com sucesso!", "success");
      await ctx.refreshBootstrap();
      await loadReport();
    } catch (err) {
      showToast(err.message || "Falha ao importar backup.", "error");
    } finally {
      e.target.value = "";
    }
  });

  await loadReport();
}

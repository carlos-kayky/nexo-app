/**
 * Gráficos SVG discretos e legíveis seguindo o Design System NEXO.
 */

import { esc, formatBRL } from "./api.js";

export function renderHorizontalBars(items, { valueKey = "value", labelKey = "label", formatValue = null, color = "#2563EB" } = {}) {
  if (!items || items.length === 0) {
    return `<div class="empty-state"><strong>Sem dados para exibir</strong><span>Os indicadores aparecerão conforme os registros forem criados.</span></div>`;
  }
  const maxVal = Math.max(...items.map((i) => Number(i[valueKey] || 0)), 1);

  return `
    <div style="display:flex;flex-direction:column;gap:10px;">
      ${items
        .map((item) => {
          const val = Number(item[valueKey] || 0);
          const pct = Math.max(0, Math.min(100, (val / maxVal) * 100));
          const displayVal = formatValue ? formatValue(val, item) : val;
          return `
            <div>
              <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:12.5px;margin-bottom:5px;">
                <span style="color:var(--text);font-weight:500;">${esc(item[labelKey])}</span>
                <strong class="tabular-nums" style="color:${val > 0 ? "var(--text)" : "var(--nexo-text-muted)"};">${esc(displayVal)}</strong>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width:${pct.toFixed(1)}%;background:${color};"></div>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

export function renderMonthlySalesSvg(months) {
  if (!months || months.length === 0) {
    return `<div class="empty-state"><strong>Nenhuma venda no período</strong><span>Registre vendas concluídas para acompanhar a evolução mensal.</span></div>`;
  }
  const width = 560;
  const height = 220;
  const padLeft = 56;
  const padBottom = 34;
  const padTop = 22;
  const padRight = 16;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const maxOp = Math.max(...months.map((m) => Number(m.operation_value || 0)), 1000);
  const slotW = chartW / months.length;
  const barW = Math.min(36, slotW * 0.44);

  const gridLines = [0, 0.5, 1].map((frac) => {
    const y = padTop + chartH * (1 - frac);
    const val = maxOp * frac;
    const label = val >= 1000 ? `${(val / 1000).toFixed(0)}k` : `${val.toFixed(0)}`;
    const dash = frac === 0 ? "" : `stroke-dasharray="3 3"`;
    return `
      <line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" stroke="#E6E4DD" stroke-width="1" ${dash} />
      <text x="${padLeft - 10}" y="${y + 4}" text-anchor="end" font-family="Inter, sans-serif" font-size="10.5" fill="#7C8594">R$ ${label}</text>
    `;
  });

  const bars = months
    .map((m, idx) => {
      const op = Number(m.operation_value || 0);
      const h = (op / maxOp) * chartH;
      const x = padLeft + idx * slotW + (slotW - barW) / 2;
      const y = padTop + chartH - h;
      const title = `${m.label}: ${formatBRL(op)} (${m.count} venda(s))`;
      return `
        <g>
          <title>${esc(title)}</title>
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(3, h).toFixed(1)}" rx="5" fill="#2563EB" />
          <text x="${(x + barW / 2).toFixed(1)}" y="${height - 13}" text-anchor="middle" font-family="Inter, sans-serif" font-size="11" font-weight="500" fill="#525D6D">${esc(m.label)}</text>
          ${op > 0 ? `<text x="${(x + barW / 2).toFixed(1)}" y="${Math.max(13, y - 6).toFixed(1)}" text-anchor="middle" font-family="Inter, sans-serif" font-size="10" font-weight="700" fill="#0B172A">${m.count}x</text>` : ""}
        </g>
      `;
    })
    .join("");

  return `
    <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block;" role="img" aria-label="Evolução mensal de vendas concluídas">
      ${gridLines.join("")}
      ${bars}
    </svg>
  `;
}

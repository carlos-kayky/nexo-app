/**
 * Utilitários compartilhados de API, formatação, segurança LGPD, WhatsApp e UI.
 */
import { SUPABASE_CONFIG } from "./supabase_config.js";
import {
  dispatchSupabaseApi,
  downloadSupabaseBackupJson,
  downloadSupabaseReportCsv,
  downloadSupabaseReportExcel,
} from "./supabase_adapter.js";

export function isSupabaseMode() {
  return Boolean(SUPABASE_CONFIG?.enabled);
}

export {
  downloadSupabaseBackupJson,
  downloadSupabaseReportCsv,
  downloadSupabaseReportExcel,
};

export async function api(path, options = {}) {
  if (isSupabaseMode()) {
    return dispatchSupabaseApi(path, options);
  }
  const config = {
    method: options.method || "GET",
    credentials: "same-origin",
    headers: { ...(options.headers || {}) },
  };
  if (options.body !== undefined) {
    config.headers["Content-Type"] = "application/json";
    config.body = JSON.stringify(options.body);
  }
  const resp = await fetch(path, config);

  if (resp.headers.get("X-Offline-Cache") === "1") {
    window.dispatchEvent(new CustomEvent("nexo:offline-cache", { detail: { path } }));
  }

  const contentType = resp.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const data = await resp.json();
    if (resp.status === 401 && !path.startsWith("/api/auth/")) {
      window.dispatchEvent(new CustomEvent("nexo:auth-required", { detail: data }));
    }
    if (!resp.ok) {
      throw new Error(data.error || `Erro HTTP ${resp.status}`);
    }
    return data;
  }
  if (!resp.ok) {
    throw new Error(`Erro HTTP ${resp.status}`);
  }
  return resp;
}

export function esc(val) {
  return String(val ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatBRL(value) {
  const num = Number(value || 0);
  return num.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatCents(cents) {
  return formatBRL(Number(cents || 0) / 100);
}

export function centsToDecimalStr(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

export function formatDate(iso) {
  if (!iso) return "—";
  const part = String(iso).slice(0, 10);
  const [y, m, d] = part.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function formatDateTime(iso) {
  if (!iso) return "—";
  const s = String(iso);
  const datePart = formatDate(s);
  if (s.includes("T") && s.length >= 16) {
    return `${datePart} às ${s.slice(11, 16)}`;
  }
  return datePart;
}

export function todayInputDate() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

export function nowInputDateTime() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 16);
}

export function detectSensitiveData(text) {
  if (!text) return false;
  const cpfPattern = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/;
  const cardPattern = /\b(?:\d[ -]*?){13,16}\b/;
  return cpfPattern.test(text) || cardPattern.test(text);
}

/**
 * Normaliza telefone brasileiro para formato internacional wa.me (somente dígitos).
 * Nunca envia mensagens automaticamente — apenas abre a conversa preparada para o usuário revisar e enviar.
 */
export function sanitizeWhatsAppPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    return digits;
  }
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits.length >= 8 ? digits : "";
}

export function buildWhatsAppUrl(phone, text = "") {
  const cleanPhone = sanitizeWhatsAppPhone(phone);
  if (!cleanPhone) return "";
  const base = `https://wa.me/${cleanPhone}`;
  if (text && text.trim()) {
    return `${base}?text=${encodeURIComponent(text.trim())}`;
  }
  return base;
}

export function openWhatsAppChat(phone, text = "") {
  const url = buildWhatsAppUrl(phone, text);
  if (!url) {
    return { ok: false, url: "" };
  }
  window.open(url, "_blank", "noopener,noreferrer");
  return { ok: true, url };
}

export function stageBadgeClass(stage) {
  if (stage === "Venda concluída") return "badge-success";
  if (stage === "Perdido") return "badge-danger";
  if (stage === "Em negociação" || stage === "Proposta enviada") return "badge-primary";
  if (stage === "Simulação realizada" || stage === "Interessado") return "badge-warning";
  return "";
}

export function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3600);
}

export async function copyText(text, successMsg = "Copiado para a área de transferência!") {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(successMsg, "success");
  } catch {
    showToast("Não foi possível copiar automaticamente. Selecione o texto manualmente.", "warning");
  }
}

export function openModal(title, htmlContent, onBind) {
  const overlay = document.getElementById("modal-overlay");
  const titleEl = document.getElementById("modal-title");
  const bodyEl = document.getElementById("modal-body");
  titleEl.textContent = title;
  bodyEl.innerHTML = htmlContent;
  overlay.hidden = false;
  if (typeof onBind === "function") {
    onBind(bodyEl);
  }
  if (window.innerWidth > 768) {
    const firstField = bodyEl.querySelector("input:not([type='hidden']):not([disabled]), select:not([disabled]), textarea:not([disabled])");
    if (firstField) {
      setTimeout(() => firstField.focus({ preventScroll: true }), 20);
    }
  }
}

export function closeModal() {
  const overlay = document.getElementById("modal-overlay");
  const bodyEl = document.getElementById("modal-body");
  overlay.hidden = true;
  bodyEl.innerHTML = "";
}

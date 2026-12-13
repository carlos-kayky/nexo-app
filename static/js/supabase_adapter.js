/**
 * Adaptador Supabase (Auth + PostgREST + RLS) para o NEXO.
 * Mantém o mesmo contrato REST das views existentes, conectando Desktop e Android
 * ao banco PostgreSQL único no Supabase com isolamento por usuário (auth.uid()).
 */

import { SUPABASE_CONFIG } from "./supabase_config.js";
import { analyzePortability, compareProposals, simulateLoan } from "./finance_local.js";
import { analyzeSituation, getPlaybook } from "./assistant_local.js";

const SESSION_KEY = "nexo_sb_session_v1";

export const STAGES = [
  "Novo lead",
  "Primeiro contato",
  "Em atendimento",
  "Interessado",
  "Simulação realizada",
  "Proposta enviada",
  "Em negociação",
  "Venda concluída",
  "Perdido",
];

export const ORIGINS = [
  "WhatsApp",
  "Indicação",
  "Instagram",
  "Facebook",
  "Tráfego Pago",
  "Carteira / Retorno",
  "Presencial",
  "Outro",
];

export const PRODUCTS = [
  "Consignado",
  "Portabilidade",
  "Refinanciamento",
  "Amortização",
  "Quitação",
  "Consórcio",
  "Seguro",
  "Outro",
];

export const MESSAGE_CATEGORIES = [
  "Primeiro contato",
  "Apresentação profissional",
  "Oferta de consignado",
  "Portabilidade",
  "Refinanciamento",
  "Recuperação de clientes",
  "Follow-up",
  "Objeções",
  "Envio de propostas",
  "Fechamento",
  "Pós-venda",
];

export const KNOWLEDGE_CATEGORIES = [
  "Consignado",
  "Portabilidade",
  "Refinanciamento",
  "Amortização",
  "Quitação",
  "Bancos parceiros",
  "Regras comerciais",
  "Documentos necessários",
  "Procedimentos internos",
];

const DEFAULT_SETTINGS = {
  consultant_name: "Meu Perfil",
  daily_goal_cents: "1500000",
  weekly_goal_cents: "7500000",
  monthly_goal_cents: "30000000",
  monthly_deals_goal: "12",
  stale_days_threshold: "5",
  ai_integration_status: "disabled",
};

function nowIso() {
  const d = new Date();
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - off).toISOString().slice(0, 16);
}

function todayStr(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - off).toISOString().slice(0, 10);
}

function dtStr(offsetDays = 0, hour = 10, minute = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  d.setHours(hour, minute, 0, 0);
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - off).toISOString().slice(0, 16);
}

function toCents(value, label, required = false) {
  if (value === null || value === undefined || String(value).trim() === "") {
    if (required) throw new Error(`O campo '${label}' é obrigatório.`);
    return 0;
  }
  const num = Number(String(value).replace(",", "."));
  if (!Number.isFinite(num)) throw new Error(`Valor inválido em '${label}'.`);
  if (num < 0) throw new Error(`O campo '${label}' não pode ser negativo.`);
  return Math.round(num * 100);
}

function isValidCpfDigits(digits) {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
  let check1 = (sum * 10) % 11;
  if (check1 === 10) check1 = 0;
  if (check1 !== Number(digits[9])) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(digits[i]) * (11 - i);
  let check2 = (sum * 10) % 11;
  if (check2 === 10) check2 = 0;
  return check2 === Number(digits[10]);
}

function isValidLuhn(digits) {
  let sum = 0;
  let alternate = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alternate) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alternate = !alternate;
  }
  return sum % 10 === 0;
}

function checkSensitivePatterns(...texts) {
  const combined = texts.filter((t) => t !== null && t !== undefined).map(String).join(" ");
  if (!combined) return;
  if (/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.test(combined)) {
    throw new Error("Por conformidade com a LGPD, não registre número de CPF neste ambiente comercial.");
  }
  const digitTokens11 = combined.match(/\b\d{11}\b/g) || [];
  if (digitTokens11.some(isValidCpfDigits)) {
    throw new Error("Por conformidade com a LGPD, não registre número de CPF neste ambiente comercial.");
  }
  if (/\b(?:\d{4}[ -]){3}\d{4}\b/.test(combined)) {
    throw new Error("Por conformidade com a LGPD, não registre número de cartão neste ambiente comercial.");
  }
  const cardCandidates = combined.match(/\b(?:\d[ -]*?){13,19}\b/g) || [];
  for (const cand of cardCandidates) {
    const clean = cand.replace(/\D/g, "");
    if (clean.length >= 13 && clean.length <= 19 && isValidLuhn(clean)) {
      throw new Error("Por conformidade com a LGPD, não registre número de cartão neste ambiente comercial.");
    }
  }
}

function pickAllowed(obj, allowedKeys) {
  const out = {};
  for (const key of allowedKeys) {
    if (key in obj && obj[key] !== undefined) {
      out[key] = obj[key];
    }
  }
  return out;
}

function getStoredSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setStoredSession(session) {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function saveAuthPayload(data) {
  if (!data?.access_token || !data?.user) return null;
  const expiresAt = data.expires_at
    ? Number(data.expires_at) * 1000
    : Date.now() + Number(data.expires_in || 3600) * 1000;
  const session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || "",
    expires_at_ms: expiresAt,
    user: {
      id: data.user.id,
      email: data.user.email || "",
    },
  };
  setStoredSession(session);
  return session;
}

async function sbAuthFetch(path, body = null, token = null, method = "POST") {
  const headers = {
    apikey: SUPABASE_CONFIG.publishableKey,
    "Content-Type": "application/json",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(`${SUPABASE_CONFIG.url}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }
  if (!resp.ok) {
    const msg = data.error_description || data.msg || data.message || `Erro na autenticação (${resp.status})`;
    throw new Error(translateAuthError(msg));
  }
  return data;
}

function translateAuthError(msg) {
  const m = String(msg || "");
  if (m.includes("Invalid login credentials")) return "E-mail ou senha incorretos.";
  if (m.includes("Email not confirmed")) return "Confirme seu e-mail no link enviado antes de entrar.";
  if (m.includes("User already registered")) return "Este e-mail já está cadastrado. Use a aba 'Entrar'.";
  if (m.includes("Signups not allowed")) return "Novos cadastros estão desativados no momento.";
  if (m.includes("Password should be at least")) return "A senha não atende ao tamanho mínimo exigido.";
  return m;
}

async function getValidSession() {
  let session = getStoredSession();
  if (!session?.access_token) return null;

  // Renova com 90s de antecedência se estiver perto de expirar
  if (session.expires_at_ms && Date.now() > session.expires_at_ms - 90_000 && session.refresh_token) {
    try {
      const refreshed = await sbAuthFetch("/auth/v1/token?grant_type=refresh_token", {
        refresh_token: session.refresh_token,
      });
      session = saveAuthPayload(refreshed);
    } catch {
      setStoredSession(null);
      return null;
    }
  }
  return session;
}

async function requireSession() {
  const session = await getValidSession();
  if (!session) {
    window.dispatchEvent(new CustomEvent("nexo:auth-required", { detail: { auth_required: true } }));
    throw new Error("Autenticação necessária.");
  }
  return session;
}

async function sbRest(tableAndQuery, { method = "GET", body = undefined, prefer = null } = {}) {
  const session = await requireSession();
  const headers = {
    apikey: SUPABASE_CONFIG.publishableKey,
    Authorization: `Bearer ${session.access_token}`,
    "Content-Type": "application/json",
  };
  if (prefer) headers.Prefer = prefer;

  const resp = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/${tableAndQuery}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (resp.status === 401) {
    setStoredSession(null);
    window.dispatchEvent(new CustomEvent("nexo:auth-required", { detail: { auth_required: true } }));
    throw new Error("Sessão expirada. Entre novamente.");
  }

  const text = await resp.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!resp.ok) {
    throw new Error(data?.message || data?.hint || `Erro ao sincronizar dados (${resp.status})`);
  }
  return { data, session };
}

function normClient(c) {
  return {
    ...c,
    consent_basis: c.consent_basis || "Contato solicitado",
    opt_out: c.opt_out ? 1 : 0,
    opt_out_at: c.opt_out_at || "",
    is_demo: c.is_demo ? 1 : 0,
  };
}

function normFollowup(f) {
  return { ...f, completed: f.completed ? 1 : 0 };
}

function normTemplate(t) {
  return { ...t, is_favorite: t.is_favorite ? 1 : 0 };
}

function normSale(s) {
  return { ...s, is_demo: s.is_demo ? 1 : 0 };
}

let seedCheckPromise = null;
let seededUserId = null;

async function ensureUserSeeded() {
  const session = await requireSession();
  const uid = session.user.id;
  if (seededUserId === uid) return;
  if (seedCheckPromise) return seedCheckPromise;

  seedCheckPromise = (async () => {
    const [{ data: tplExisting }, { data: knExisting }, { data: setExisting }] = await Promise.all([
      sbRest("message_templates?select=id&limit=1"),
      sbRest("knowledge_entries?select=id&limit=1"),
      sbRest("user_settings?select=key&limit=1"),
    ]);

    if ((setExisting || []).length === 0) {
      const settingsRows = Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({
        user_id: uid,
        key,
        value,
      }));
      await sbRest("user_settings?on_conflict=user_id,key", {
        method: "POST",
        body: settingsRows,
        prefer: "resolution=merge-duplicates",
      });
    }

    if ((tplExisting || []).length === 0 && (knExisting || []).length === 0) {
      await seedDemoDataForCurrentUser(false);
    }
    seededUserId = uid;
  })().finally(() => {
    seedCheckPromise = null;
  });

  return seedCheckPromise;
}

async function clearDemoDataForCurrentUser() {
  const { data: demoClients } = await sbRest("clients?is_demo=eq.true&select=id");
  const ids = (demoClients || []).map((c) => Number(c.id)).filter(Boolean);
  if (ids.length > 0) {
    const idList = ids.join(",");
    await Promise.all([
      sbRest(`interactions?client_id=in.(${idList})`, { method: "DELETE" }),
      sbRest(`proposals?client_id=in.(${idList})`, { method: "DELETE" }),
      sbRest(`followups?client_id=in.(${idList})`, { method: "DELETE" }),
    ]);
  }
  await Promise.all([
    sbRest("proposals?client_id=is.null&label=ilike.*(Demo)*", { method: "DELETE" }),
    sbRest("followups?client_id=is.null&title=ilike.*(Demo)*", { method: "DELETE" }),
    sbRest("sales?is_demo=eq.true", { method: "DELETE" }),
  ]);
  await sbRest("clients?is_demo=eq.true", { method: "DELETE" });
}

async function seedDemoDataForCurrentUser(force = false) {
  const session = await requireSession();
  const uid = session.user.id;
  const ts = nowIso();

  if (force) {
    await clearDemoDataForCurrentUser();
  }

  const { data: existingClients } = await sbRest("clients?select=id&limit=1");
  let clientsCreated = 0;

  if (force || (existingClients || []).length === 0) {
    const demoClients = [
      { name: "Maria Helena (Demo)", phone: "(11) 99999-0101", origin: "WhatsApp", product_interest: "Consignado", stage: "Novo lead", notes: "Perfil fictício: aposentada, perguntou sobre margem disponível.", last_contact_at: dtStr(-1, 15, 0), next_followup_at: dtStr(0, 10, 30), loss_reason: "", stage_updated_at: dtStr(-1, 15, 0) },
      { name: "João Batista (Demo)", phone: "(11) 99999-0102", origin: "Indicação", product_interest: "Portabilidade", stage: "Primeiro contato", notes: "Perfil fictício: servidor estadual buscando reduzir parcela atual.", last_contact_at: dtStr(-2, 11, 0), next_followup_at: dtStr(0, 14, 0), loss_reason: "", stage_updated_at: dtStr(-2, 11, 0) },
      { name: "Sônia Aparecida (Demo)", phone: "(21) 99999-0103", origin: "Instagram", product_interest: "Refinanciamento", stage: "Em atendimento", notes: "Perfil fictício: já possui contrato antigo e avalia liberação de troco.", last_contact_at: dtStr(-6, 16, 20), next_followup_at: dtStr(-1, 9, 30), loss_reason: "", stage_updated_at: dtStr(-6, 16, 20) },
      { name: "Carlos Eduardo (Demo)", phone: "(31) 99999-0104", origin: "Carteira / Retorno", product_interest: "Portabilidade", stage: "Interessado", notes: "Perfil fictício: quer comparar redução de taxa sem aumentar prazo.", last_contact_at: dtStr(-1, 9, 15), next_followup_at: dtStr(1, 11, 0), loss_reason: "", stage_updated_at: dtStr(-1, 9, 15) },
      { name: "Francisca Lima (Demo)", phone: "(85) 99999-0105", origin: "WhatsApp", product_interest: "Consignado", stage: "Simulação realizada", notes: "Perfil fictício: enviada simulação estimativa de 72x; pediu para conversar com filha.", last_contact_at: dtStr(-3, 14, 10), next_followup_at: dtStr(0, 16, 0), loss_reason: "", stage_updated_at: dtStr(-3, 14, 10) },
      { name: "Roberto Nogueira (Demo)", phone: "(41) 99999-0106", origin: "Tráfego Pago", product_interest: "Amortização", stage: "Proposta enviada", notes: "Perfil fictício: avaliando condição entre manter parcela ou reduzir prazo.", last_contact_at: dtStr(-2, 17, 0), next_followup_at: dtStr(0, 11, 30), loss_reason: "", stage_updated_at: dtStr(-2, 17, 0) },
      { name: "Lúcia Ferreira (Demo)", phone: "(51) 99999-0107", origin: "Indicação", product_interest: "Refinanciamento", stage: "Em negociação", notes: "Perfil fictício: aguardando confirmação de preferência de prazo.", last_contact_at: dtStr(-7, 10, 0), next_followup_at: dtStr(-2, 15, 0), loss_reason: "", stage_updated_at: dtStr(-7, 10, 0) },
      { name: "Antônio Marcos (Demo)", phone: "(71) 99999-0108", origin: "Carteira / Retorno", product_interest: "Consignado", stage: "Venda concluída", notes: "Perfil fictício: operação averbada com sucesso (registro ilustrativo).", last_contact_at: dtStr(-4, 15, 30), next_followup_at: dtStr(25, 10, 0), loss_reason: "", stage_updated_at: dtStr(-4, 15, 30) },
      { name: "Patrícia Rocha (Demo)", phone: "(19) 99999-0109", origin: "Facebook", product_interest: "Consórcio", stage: "Venda concluída", notes: "Perfil fictício: cota contratada e acompanhamento pós-venda agendado.", last_contact_at: dtStr(-12, 11, 45), next_followup_at: dtStr(18, 10, 0), loss_reason: "", stage_updated_at: dtStr(-12, 11, 45) },
      { name: "Eduardo Campos (Demo)", phone: "(61) 99999-0110", origin: "WhatsApp", product_interest: "Quitação", stage: "Perdido", notes: "Perfil fictício: optou por adiar a operação para o próximo semestre.", last_contact_at: dtStr(-10, 13, 0), next_followup_at: "", loss_reason: "Decidiu adiar por motivos pessoais", stage_updated_at: dtStr(-10, 13, 0) },
    ].map((c) => ({ ...c, user_id: uid, is_demo: true, created_at: ts, updated_at: ts }));

    const { data: insertedClients } = await sbRest("clients", {
      method: "POST",
      body: demoClients,
      prefer: "return=representation",
    });
    clientsCreated = insertedClients.length;

    const cid = (idx) => insertedClients[idx]?.id || null;

    await sbRest("interactions", {
      method: "POST",
      body: [
        { user_id: uid, client_id: cid(0), channel: "WhatsApp", summary: "Lead entrou via anúncio solicitando informações iniciais sobre consignado.", occurred_at: dtStr(-1, 15, 0), created_at: ts },
        { user_id: uid, client_id: cid(1), channel: "Ligação", summary: "Explicado funcionamento da portabilidade e quais dados são analisados.", occurred_at: dtStr(-2, 11, 0), created_at: ts },
        { user_id: uid, client_id: cid(2), channel: "WhatsApp", summary: "Cliente mencionou contrato atual com parcela pesada; aguardando retorno sobre objetivo.", occurred_at: dtStr(-6, 16, 20), created_at: ts },
        { user_id: uid, client_id: cid(4), channel: "WhatsApp", summary: "Enviada simulação comparativa de prazos (deixando claro que depende de análise formal).", occurred_at: dtStr(-3, 14, 10), created_at: ts },
        { user_id: uid, client_id: cid(5), channel: "WhatsApp", summary: "Apresentado comparativo de proposta estimativa; cliente ficou de confirmar hoje.", occurred_at: dtStr(-2, 17, 0), created_at: ts },
        { user_id: uid, client_id: cid(6), channel: "Ligação", summary: "Cliente comparando duas opções de prazo antes da formalização.", occurred_at: dtStr(-7, 10, 0), created_at: ts },
        { user_id: uid, client_id: cid(7), channel: "WhatsApp", summary: "Agradecimento após conclusão e envio do checklist de acompanhamento.", occurred_at: dtStr(-4, 15, 30), created_at: ts },
      ],
    });

    await sbRest("proposals", {
      method: "POST",
      body: [
        { user_id: uid, client_id: cid(4), record_type: "Simulação", label: "Simulação Inicial Consignado 72x (Demo)", product: "Consignado", partner_bank: "Banco Parceiro Exemplo A", requested_cents: 1200000, financed_cents: 1200000, monthly_rate: 1.75, term_months: 72, installment_cents: 29457, total_paid_cents: 2120904, cet_monthly: null, cet_annual: null, status: "Apresentada", notes: "Valores fictícios apenas para demonstração do histórico.", created_at: ts },
        { user_id: uid, client_id: cid(5), record_type: "Proposta oficial", label: "Comparativo Portabilidade 48x (Demo)", product: "Portabilidade", partner_bank: "Banco Parceiro Exemplo B", requested_cents: 1850000, financed_cents: 1850000, monthly_rate: 1.58, term_months: 48, installment_cents: 55210, total_paid_cents: 2650080, cet_monthly: 1.66, cet_annual: 21.85, status: "Em análise", notes: "Registro demonstrativo. Não representa tabela vigente de banco.", created_at: ts },
        { user_id: uid, client_id: cid(3), record_type: "Simulação", label: "Cenário Portabilidade Prazo Mantido (Demo)", product: "Portabilidade", partner_bank: "Banco Parceiro Exemplo A", requested_cents: 2400000, financed_cents: 2400000, monthly_rate: 1.62, term_months: 60, installment_cents: 62803, total_paid_cents: 3768180, cet_monthly: null, cet_annual: null, status: "Rascunho", notes: "Simulação para estudo antes da abordagem.", created_at: ts },
      ],
    });

    await sbRest("followups", {
      method: "POST",
      body: [
        { user_id: uid, client_id: cid(2), title: "Retomar atendimento com Sônia (Demo)", description: "Perguntar se conseguiu verificar o extrato do contrato atual.", activity_type: "Retorno WhatsApp", scheduled_at: dtStr(-1, 9, 30), priority: "Alta", completed: false, completed_at: "", created_at: ts },
        { user_id: uid, client_id: cid(6), title: "Confirmar decisão de prazo com Lúcia (Demo)", description: "Tirar dúvidas finais antes da etapa de proposta formal.", activity_type: "Ligação", scheduled_at: dtStr(-2, 15, 0), priority: "Alta", completed: false, completed_at: "", created_at: ts },
        { user_id: uid, client_id: cid(0), title: "Primeiro retorno Maria Helena (Demo)", description: "Entender necessidade e verificar se prefere parcela menor ou maior valor.", activity_type: "Retorno WhatsApp", scheduled_at: dtStr(0, 10, 30), priority: "Média", completed: false, completed_at: "", created_at: ts },
        { user_id: uid, client_id: cid(1), title: "Retorno João Batista (Demo)", description: "Apresentar explicação clara de como funciona a portabilidade.", activity_type: "Ligação", scheduled_at: dtStr(0, 14, 0), priority: "Média", completed: false, completed_at: "", created_at: ts },
        { user_id: uid, client_id: cid(4), title: "Retorno pós-simulação Francisca (Demo)", description: "Confirmar se conversou com a filha e se restou alguma dúvida.", activity_type: "Retorno WhatsApp", scheduled_at: dtStr(0, 16, 0), priority: "Alta", completed: false, completed_at: "", created_at: ts },
        { user_id: uid, client_id: cid(5), title: "Acompanhar decisão Roberto (Demo)", description: "Verificar retorno sobre comparativo apresentado.", activity_type: "Retorno WhatsApp", scheduled_at: dtStr(0, 11, 30), priority: "Média", completed: false, completed_at: "", created_at: ts },
        { user_id: uid, client_id: cid(3), title: "Enviar resumo comparativo Carlos (Demo)", description: "Mandar resumo por escrito com juros vs. CET explicados.", activity_type: "Envio de Proposta", scheduled_at: dtStr(1, 11, 0), priority: "Baixa", completed: false, completed_at: "", created_at: ts },
        { user_id: uid, client_id: cid(7), title: "Checklist pós-venda Antônio (Demo)", description: "Confirmar se o crédito caiu conforme combinado.", activity_type: "Pós-venda", scheduled_at: dtStr(-3, 14, 0), priority: "Baixa", completed: true, completed_at: dtStr(-3, 14, 15), created_at: ts },
      ],
    });

    await sbRest("sales", {
      method: "POST",
      body: [
        { user_id: uid, client_id: cid(7), client_name: "Antônio Marcos (Demo)", product: "Consignado", partner_bank: "Banco Parceiro Exemplo A", operation_cents: 1800000, sale_date: todayStr(-4), commission_rate: 2.5, expected_commission_cents: 45000, received_commission_cents: 0, commission_status: "Prevista", received_date: "", notes: "Venda fictícia para demonstração de metas e comissões.", is_demo: true, created_at: ts },
        { user_id: uid, client_id: cid(8), client_name: "Patrícia Rocha (Demo)", product: "Consórcio", partner_bank: "Administradora Exemplo C", operation_cents: 3500000, sale_date: todayStr(-12), commission_rate: 1.8, expected_commission_cents: 63000, received_commission_cents: 63000, commission_status: "Recebida", received_date: todayStr(-5), notes: "Venda fictícia do mês atual.", is_demo: true, created_at: ts },
        { user_id: uid, client_id: null, client_name: "Cliente Exemplo Anterior 1 (Demo)", product: "Portabilidade", partner_bank: "Banco Parceiro Exemplo B", operation_cents: 2200000, sale_date: todayStr(-35), commission_rate: 2.0, expected_commission_cents: 44000, received_commission_cents: 44000, commission_status: "Recebida", received_date: todayStr(-20), notes: "Histórico fictício do mês anterior.", is_demo: true, created_at: ts },
        { user_id: uid, client_id: null, client_name: "Cliente Exemplo Anterior 2 (Demo)", product: "Refinanciamento", partner_bank: "Banco Parceiro Exemplo A", operation_cents: 1450000, sale_date: todayStr(-65), commission_rate: 2.2, expected_commission_cents: 31900, received_commission_cents: 31900, commission_status: "Recebida", received_date: todayStr(-50), notes: "Histórico fictício de 2 meses atrás.", is_demo: true, created_at: ts },
      ],
    });
  }

  const { data: existingTpl } = await sbRest("message_templates?select=id&limit=1");
  if ((existingTpl || []).length === 0) {
    const templates = [
      ["Primeiro contato", "Abertura humana após solicitação", "Direto", "Olá, {{nome}}, tudo bem? Aqui é {{consultor}}. Vi seu contato sobre {{produto}} e te chamei para entender o que você precisa e ver a melhor opção sem compromisso. Como prefere conversar?"],
      ["Primeiro contato", "Primeiro contato por indicação", "Acolhedor", "Oi, {{nome}}! Tudo certo? Aqui é {{consultor}}. {{detalhe}} Me avisa quando tiver um tempinho rápido para entendermos sua necessidade com tranquilidade."],
      ["Apresentação profissional", "Apresentação objetiva da consultoria", "Consultivo", "{{nome}}, só para me apresentar melhor: trabalho com análise transparente de soluções como consignado, portabilidade e refinanciamento entre bancos parceiros, explicando parcela, prazo e custo total antes de qualquer decisão."],
      ["Apresentação profissional", "Diferencial de atendimento claro", "Direto", "Nosso papel aqui é comparar cenários com você em linguagem simples, sem letra miúda. Só avançamos se a condição fizer sentido real para o seu orçamento, {{nome}}."],
      ["Oferta de consignado", "Qualificação para consignado", "Consultivo", "{{nome}}, para avaliar um consignado de forma responsável, me conta rapidinho: você busca priorizar uma parcela menor no mês ou precisa de um valor específico liberado? Assim já filtro o cenário ideal para você."],
      ["Oferta de consignado", "Retorno sobre possibilidade de contratação", "Direto", "Oi, {{nome}}. Conforme conversamos sobre {{produto}}, o próximo passo é confirmar seu vínculo/convênio e seu objetivo de parcela para montar uma simulação clara para você avaliar."],
      ["Portabilidade", "Explicação simples de portabilidade", "Consultivo", "{{nome}}, na portabilidade a ideia é trazer um contrato que você já paga para uma instituição com taxa menor, buscando reduzir o valor da parcela ou o custo total, mantendo transparência sobre o prazo restante."],
      ["Portabilidade", "Pedido de dados básicos para comparar", "Direto", "Para ver se a portabilidade compensa mesmo no seu caso, {{nome}}, precisamos olhar três pontos do contrato atual: valor da parcela, quantas faltam e o saldo devedor aproximado. Você tem essas informações à mão?"],
      ["Refinanciamento", "Apresentação de refinanciamento consciente", "Consultivo", "{{nome}}, o refinanciamento reorganiza um contrato que você já possui no mesmo banco para liberar um valor extra ou ajustar a parcela. O importante é sempre comparar o novo prazo e o CET antes de decidir."],
      ["Refinanciamento", "Avaliação custo vs. necessidade", "Acolhedor", "Oi, {{nome}}! Antes de simularmos o refinanciamento, quero confirmar se a sua prioridade hoje é aliviar o orçamento mensal ou levantar um recurso específico. Assim evito te apresentar algo fora do que você precisa."],
      ["Recuperação de clientes", "Retomada leve após pausa", "Acolhedor", "Oi, {{nome}}, tudo bem? Faz uns dias que conversamos sobre {{produto}} e não quis ficar insistindo. Ainda faz sentido avaliarmos aquela condição ou mudou alguma coisa por aí?"],
      ["Recuperação de clientes", "Reabertura com utilidade", "Consultivo", "{{nome}}, passando só para saber como ficou sua programação em relação a {{produto}}. Se ainda estiver comparando opções e quiser tirar alguma dúvida técnica sobre parcela ou CET, fico à disposição."],
      ["Follow-up", "Follow-up de simulação enviada", "Direto", "Oi, {{nome}}, conseguiu dar uma olhada na simulação que te enviei? Se quiser, te explico ponto a ponto por áudio ou texto para ficar bem claro."],
      ["Follow-up", "Confirmação de retorno combinado", "Consultivo", "Olá, {{nome}}! Como combinamos de conversar hoje sobre {{produto}}, estou passando por aqui. Prefere falar agora ou em outro horário mais tranquilo?"],
      ["Objeções", "Resposta a 'vou pensar / falar com a família'", "Acolhedor", "Faz todo sentido conversar com calma antes, {{nome}}. Crédito é decisão séria. Se ajudar, te mando um resumo simples com valor da parcela, prazo e custo total para vocês analisarem juntos, sem pressa."],
      ["Objeções", "Resposta a 'a taxa parece alta'", "Consultivo", "Entendo sua preocupação, {{nome}}. O mais importante não é só olhar a parcela isolada, mas o Custo Efetivo Total (CET) e o prazo. Posso abrir os números com você para vermos se realmente compensa no seu caso."],
      ["Objeções", "Resposta a receio de golpe / segurança", "Consultivo", "Você está certíssimo em ter cuidado, {{nome}}. Nunca pedimos pagamento antecipado, depósito prévio ou senha pessoal para liberar crédito. Qualquer dúvida, você confere tudo antes de assinar."],
      ["Envio de propostas", "Envio organizado de simulação/proposta", "Consultivo", "{{nome}}, preparei o resumo do cenário de {{produto}} para você avaliar com calma:\n• Valor de referência: {{detalhe}}\nLembrando que esta é uma simulação estimativa para análise — a contratação só acontece após sua confirmação e aprovação formal."],
      ["Envio de propostas", "Explicação de diferença entre Juros e CET", "Consultivo", "Só um ponto importante na proposta que te mandei, {{nome}}: a taxa nominal mostra os juros da operação, enquanto o CET inclui todos os encargos envolvidos. Sempre gosto de deixar os dois claros para você decidir com segurança."],
      ["Fechamento", "Confirmação respeitosa para avançar", "Direto", "{{nome}}, se as condições estiverem claras e confortáveis no seu orçamento, o próximo passo é conferir a documentação básica e seguir com a formalização. Quer que eu te envie a lista certinha?"],
      ["Pós-venda", "Acompanhamento após conclusão", "Acolhedor", "Oi, {{nome}}, tudo bem? Passando para confirmar se deu tudo certo com a conclusão do seu {{produto}} e agradecer pela confiança no meu trabalho. Qualquer dúvida no dia a dia, pode contar comigo."],
      ["Pós-venda", "Pedido natural de indicação (após boa experiência)", "Acolhedor", "Fico muito feliz que tenha dado tudo certo, {{nome}}! Se algum familiar ou amigo precisar de orientação transparente sobre consignado ou portabilidade, pode passar meu contato. Um abraço!"],
    ].map(([category, title, tone, content]) => ({
      user_id: uid,
      category,
      title,
      tone,
      content,
      is_favorite: false,
      usage_count: 0,
      created_at: ts,
      updated_at: ts,
    }));
    await sbRest("message_templates", { method: "POST", body: templates });
  }

  const { data: existingKn } = await sbRest("knowledge_entries?select=id&limit=1");
  if ((existingKn || []).length === 0) {
    const entries = [
      ["Consignado", "Empréstimo Consignado — Visão Geral e Cuidados", "Conceito Geral", "Crédito com desconto das parcelas diretamente em folha de pagamento ou benefício.", "O QUE É: Modalidade de empréstimo em que as parcelas são descontadas diretamente do salário, provento ou benefício.\n\nREQUISITOS E BANCOS: [Aguardando preenchimento oficial da empresa — inserir convênios ativos e tabelas vigentes].\n\nCUIDADOS: Conferir sempre o CET, margem disponível e nunca cobrar valores antecipados.", "Convênios ativos, prazos máximos vigentes e tabelas oficiais."],
      ["Portabilidade", "Portabilidade de Crédito — Regras e Análise de Vantagem", "Conceito Geral", "Transferência de dívida de um banco para outro buscando melhores condições.", "O QUE É: Direito de transferir um contrato ativo para outra instituição com condições mais favoráveis.\n\nREGRAS DOS PARCEIROS: [Aguardando preenchimento oficial da empresa — parcela mínima paga e regras de troco].\n\nCUIDADOS: Comparar total restante atual vs. total da nova proposta e checar CET.", "Quantidade mínima de parcelas pagas e regras de troco por banco."],
      ["Refinanciamento", "Refinanciamento (Renovação no Mesmo Banco)", "Conceito Geral", "Renegociação de contrato ativo na mesma instituição com possível liberação de troco.", "O QUE É: Operação no mesmo banco do contrato ativo, renovando o prazo e liberando diferença líquida.\n\nREGRAS OPERACIONAIS: [Aguardando preenchimento oficial da empresa].", "Percentual mínimo de quitação por banco e faixas de troco."],
      ["Amortização", "Amortização de Contratos — Redução de Prazo vs. Parcela", "Conceito Geral", "Pagamento antecipado de parte do saldo devedor para abater juros futuros.", "COMO FUNCIONA: Redução de prazo (maior economia de juros) ou redução do valor da parcela.\n\nPROCEDIMENTO INTERNO: [Aguardando preenchimento oficial da empresa].", "Fluxo oficial de solicitação junto aos bancos."],
      ["Quitação", "Quitação Antecipada de Contratos", "Conceito Geral", "Liquidação integral do saldo devedor com desconto proporcional de juros.", "DIREITO DO CLIENTE: Desconto proporcional dos juros vincendos (CDC).\n\nPROCEDIMENTOS: [Aguardando preenchimento oficial da empresa].", "Prazos médios de baixa de margem e conferência de boleto."],
      ["Bancos parceiros", "Bancos Parceiros e Produtos Disponíveis", "Aguardando Preenchimento", "Espaço reservado para instituições parceiras homologadas.", "IMPORTANTE: Nenhuma condição bancária deve ser presumida.\n\n- Bancos parceiros homologados: [Aguardando preenchimento oficial]\n- Convênios aceitos: [Aguardando preenchimento oficial]", "Lista de bancos parceiros, convênios e tabelas."],
      ["Regras comerciais", "Regras Comerciais, Ética e Boas Práticas", "Aguardando Preenchimento", "Diretrizes de conduta comercial e limites operacionais.", "PRINCÍPIOS: Diferenciar simulação de proposta oficial; explicar juros vs. CET; respeitar LGPD.\n\nREGRAS DA EMPRESA: [Aguardando preenchimento oficial].", "Política comercial interna, SLAs e comissionamento."],
      ["Documentos necessários", "Checklist de Documentação por Modalidade", "Aguardando Preenchimento", "Relação oficial de documentos conforme convênio e banco.", "LGPD: Solicite documentos apenas pelos canais oficiais da empresa; nunca armazene CPF ou senhas neste app.\n\nLISTA: [Aguardando preenchimento oficial].", "Checklist documental por convênio e produto."],
      ["Procedimentos internos", "Fluxo Interno de Atendimento e Esteira", "Aguardando Preenchimento", "Passo a passo operacional da empresa do lead à averbação.", "ESTEIRA INTERNA: [Aguardando preenchimento oficial — sistema de digitação, mesa e formalização digital].", "Canais internos autorizados e fluxo de digitação."],
    ].map(([category, title, verification_status, summary, content, pending_fields]) => ({
      user_id: uid,
      category,
      title,
      verification_status,
      summary,
      content,
      pending_fields,
      updated_at: ts,
    }));
    await sbRest("knowledge_entries", { method: "POST", body: entries });
  }

  return { clients: clientsCreated };
}

async function getSettingsMap() {
  const { data } = await sbRest("user_settings?select=key,value");
  const result = { ...DEFAULT_SETTINGS };
  for (const r of data || []) {
    result[r.key] = r.value;
  }
  return result;
}

function computeNotifications(clients, followups, settings) {
  const nowCmp = nowIso();
  const todayPrefix = todayStr();
  const staleDays = parseInt(settings.stale_days_threshold || "5", 10) || 5;
  const clientMap = new Map(clients.map((c) => [c.id, c]));

  const overdue = [];
  const dueToday = [];
  for (const f of followups) {
    if (f.completed) continue;
    const cname = clientMap.get(f.client_id)?.name || "Geral";
    const row = { id: f.id, client_id: f.client_id, client_name: cname, title: f.title, scheduled_at: f.scheduled_at, priority: f.priority };
    if (f.scheduled_at < nowCmp) overdue.push(row);
    else if ((f.scheduled_at || "").startsWith(todayPrefix)) dueToday.push(row);
  }
  overdue.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  dueToday.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));

  const cutoffDate = todayStr(-staleDays);
  const staleClients = clients
    .filter((c) => !c.opt_out && !["Venda concluída", "Perdido"].includes(c.stage))
    .filter((c) => {
      const ref = (c.last_contact_at || c.created_at || "").slice(0, 10);
      return ref && ref <= cutoffDate;
    })
    .map((c) => ({
      id: c.id,
      name: c.name,
      stage: c.stage,
      product_interest: c.product_interest,
      last_contact_at: c.last_contact_at,
      created_at: c.created_at,
    }));

  return {
    total_alerts: overdue.length + dueToday.length + staleClients.length,
    overdue_followups: overdue,
    today_followups: dueToday,
    stale_clients: staleClients,
    stale_days_threshold: staleDays,
  };
}

function enrichClientRow(c, interactions, proposals, followups, staleDays) {
  const todayMs = new Date(`${todayStr()}T00:00:00`).getTime();
  const refStr = (c.last_contact_at || c.created_at || "").slice(0, 10);
  let daysWithout = 0;
  if (refStr) {
    const refMs = new Date(`${refStr}T00:00:00`).getTime();
    if (Number.isFinite(refMs)) {
      daysWithout = Math.max(0, Math.floor((todayMs - refMs) / 86400000));
    }
  }
  const isStale = !c.opt_out && !["Venda concluída", "Perdido"].includes(c.stage) && daysWithout >= staleDays;
  return {
    ...normClient(c),
    interaction_count: interactions.filter((i) => i.client_id === c.id).length,
    proposal_count: proposals.filter((p) => p.client_id === c.id).length,
    pending_followups: followups.filter((f) => f.client_id === c.id && !f.completed).length,
    days_without_contact: daysWithout,
    is_stale: isStale,
  };
}

async function buildDashboardData() {
  const [settings, clientsRes, proposalsRes, salesRes, intsRes, fuRes] = await Promise.all([
    getSettingsMap(),
    sbRest("clients?select=*&order=updated_at.desc"),
    sbRest("proposals?select=*"),
    sbRest("sales?select=*&order=sale_date.desc"),
    sbRest("interactions?select=*&order=occurred_at.desc,id.desc&limit=8"),
    sbRest("followups?select=*"),
  ]);

  const clients = clientsRes.data || [];
  const proposals = proposalsRes.data || [];
  const sales = salesRes.data || [];
  const ints = intsRes.data || [];
  const followups = fuRes.data || [];

  const notifications = computeNotifications(clients, followups, settings);
  const totalClients = clients.length;
  const activeLeads = clients.filter((c) => !["Venda concluída", "Perdido"].includes(c.stage)).length;
  const closedClients = clients.filter((c) => c.stage === "Venda concluída").length;
  const conversionRate = totalClients ? Math.round((closedClients / totalClients) * 1000) / 10 : 0;

  const todayPrefix = todayStr();
  const nowObj = new Date();
  const weekday = (nowObj.getDay() + 6) % 7;
  const weekStart = todayStr(-weekday);
  const monthPrefix = todayPrefix.slice(0, 7);

  const dailyProd = sales.filter((s) => s.sale_date === todayPrefix).reduce((a, s) => a + Number(s.operation_cents || 0), 0);
  const weeklyProd = sales.filter((s) => s.sale_date >= weekStart).reduce((a, s) => a + Number(s.operation_cents || 0), 0);
  const monthSales = sales.filter((s) => (s.sale_date || "").startsWith(monthPrefix));
  const monthlyProd = monthSales.reduce((a, s) => a + Number(s.operation_cents || 0), 0);
  const monthlyExpComm = monthSales.reduce((a, s) => a + Number(s.expected_commission_cents || 0), 0);
  const monthlyRecComm = monthSales.reduce((a, s) => a + Number(s.received_commission_cents || 0), 0);

  const stageCounts = {};
  for (const s of STAGES) stageCounts[s] = 0;
  for (const c of clients) stageCounts[c.stage] = (stageCounts[c.stage] || 0) + 1;

  const monthlyChart = [];
  for (let back = 5; back >= 0; back -= 1) {
    const ref = new Date(nowObj.getFullYear(), nowObj.getMonth() - back, 15);
    const ym = `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, "0")}`;
    const label = `${String(ref.getMonth() + 1).padStart(2, "0")}/${ref.getFullYear()}`;
    const mSales = sales.filter((s) => (s.sale_date || "").startsWith(ym));
    monthlyChart.push({
      month: ym,
      label,
      count: mSales.length,
      operation_value: Math.round(mSales.reduce((a, s) => a + Number(s.operation_cents || 0), 0)) / 100,
      commission_value: Math.round(mSales.reduce((a, s) => a + Number(s.expected_commission_cents || 0), 0)) / 100,
    });
  }

  const clientMap = new Map(clients.map((c) => [c.id, c]));
  const recentActivities = ints.map((i) => ({
    ...i,
    client_name: clientMap.get(i.client_id)?.name || "Cliente",
  }));

  const needReturn = clients
    .filter((c) => !c.opt_out && !["Venda concluída", "Perdido"].includes(c.stage) && (c.next_followup_at || c.last_contact_at))
    .sort((a, b) => (a.next_followup_at || "9999-12-31").localeCompare(b.next_followup_at || "9999-12-31"))
    .slice(0, 8);

  return {
    kpis: {
      total_clients: totalClients,
      active_leads: activeLeads,
      proposals_count: proposals.length,
      official_proposals_count: proposals.filter((p) => p.record_type === "Proposta oficial").length,
      sales_count: sales.length,
      conversion_rate_pct: conversionRate,
      monthly_production: monthlyProd / 100,
      monthly_sales_count: monthSales.length,
      monthly_expected_commission: monthlyExpComm / 100,
      monthly_received_commission: monthlyRecComm / 100,
    },
    goals: {
      daily_goal: Number(settings.daily_goal_cents) / 100,
      daily_actual: dailyProd / 100,
      weekly_goal: Number(settings.weekly_goal_cents) / 100,
      weekly_actual: weeklyProd / 100,
      monthly_goal: Number(settings.monthly_goal_cents) / 100,
      monthly_actual: monthlyProd / 100,
      monthly_deals_goal: Number(settings.monthly_deals_goal),
      monthly_deals_actual: monthSales.length,
    },
    funnel: STAGES.map((stage) => ({ stage, count: stageCounts[stage] || 0 })),
    monthly_sales_chart: monthlyChart,
    recent_activities: recentActivities,
    clients_needing_return: needReturn,
    notifications,
  };
}

function filterByDateRange(rows, col, startDate, endDate) {
  return rows.filter((r) => {
    const val = String(r[col] || "").slice(0, 10);
    if (startDate && val < startDate) return false;
    if (endDate && val > endDate) return false;
    return true;
  });
}

async function generateSupabaseReport(reportType, startDate, endDate) {
  const genAt = nowIso().replace("T", " ");
  const settings = await getSettingsMap();
  const staleDays = parseInt(settings.stale_days_threshold || "5", 10) || 5;

  if (reportType === "clientes") {
    const { data: allClients } = await sbRest("clients?select=*&order=created_at.desc,id.desc");
    const rows = filterByDateRange(allClients || [], "created_at", startDate, endDate);
    const byStage = Object.fromEntries(STAGES.map((s) => [s, 0]));
    const byOrigin = {};
    const byProduct = {};
    let staleCount = 0;
    const todayMs = new Date(`${todayStr()}T00:00:00`).getTime();

    const enriched = rows.map((r) => {
      byStage[r.stage] = (byStage[r.stage] || 0) + 1;
      byOrigin[r.origin] = (byOrigin[r.origin] || 0) + 1;
      byProduct[r.product_interest] = (byProduct[r.product_interest] || 0) + 1;
      const refStr = (r.last_contact_at || r.created_at || "").slice(0, 10);
      let isStale = false;
      if (!["Venda concluída", "Perdido"].includes(r.stage) && refStr) {
        const diffDays = Math.floor((todayMs - new Date(`${refStr}T00:00:00`).getTime()) / 86400000);
        if (diffDays >= staleDays) {
          isStale = true;
          staleCount += 1;
        }
      }
      return { ...r, isStale };
    });

    return {
      report_type: "clientes",
      title: "Relatório de Clientes e Carteira",
      generated_at: genAt,
      summary: {
        total_clients: enriched.length,
        active_pipeline: enriched.filter((r) => !["Venda concluída", "Perdido"].includes(r.stage)).length,
        closed_won: byStage["Venda concluída"] || 0,
        stale_clients: staleCount,
      },
      breakdowns: {
        by_stage: Object.entries(byStage).map(([label, value]) => ({ label, value })),
        by_origin: Object.entries(byOrigin).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
        by_product: Object.entries(byProduct).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
      },
      columns: ["ID", "Nome", "Telefone", "Origem", "Produto", "Etapa", "Último Contato", "Próximo Retorno", "Sem Acompanhamento", "Cadastro"],
      rows: enriched.map((r) => [
        r.id,
        r.name,
        r.phone,
        r.origin,
        r.product_interest,
        r.stage,
        (r.last_contact_at || "").slice(0, 10),
        r.next_followup_at ? r.next_followup_at.slice(0, 16).replace("T", " ") : "",
        r.isStale ? "Sim" : "Não",
        (r.created_at || "").slice(0, 10),
      ]),
    };
  }

  if (reportType === "vendas") {
    const { data: allSales } = await sbRest("sales?select=*&order=sale_date.desc,id.desc");
    const rows = filterByDateRange(allSales || [], "sale_date", startDate, endDate);
    const totalOp = rows.reduce((a, r) => a + Number(r.operation_cents || 0), 0);
    const totalExp = rows.reduce((a, r) => a + Number(r.expected_commission_cents || 0), 0);
    const totalRec = rows.reduce((a, r) => a + Number(r.received_commission_cents || 0), 0);
    const avgTicket = rows.length ? Math.round(totalOp / rows.length) : 0;

    return {
      report_type: "vendas",
      title: "Relatório de Vendas Concluídas e Comissões",
      note: "Considera exclusivamente vendas efetivamente concluídas (nunca mistura simulações).",
      generated_at: genAt,
      summary: {
        total_sales: rows.length,
        total_operation: totalOp / 100,
        average_ticket: avgTicket / 100,
        expected_commission: totalExp / 100,
        received_commission: totalRec / 100,
        pending_commission: Math.max(0, totalOp ? totalExp - totalRec : 0) / 100,
      },
      breakdowns: {},
      columns: ["ID", "Cliente", "Produto", "Banco Parceiro", "Valor Operação (R$)", "Data Venda", "Taxa Comissão (%)", "Comissão Prevista (R$)", "Comissão Recebida (R$)", "Status", "Data Recebimento"],
      rows: rows.map((r) => [
        r.id,
        r.client_name,
        r.product,
        r.partner_bank,
        r.operation_cents / 100,
        r.sale_date,
        r.commission_rate,
        r.expected_commission_cents / 100,
        r.received_commission_cents / 100,
        r.commission_status,
        r.received_date || "",
      ]),
    };
  }

  if (reportType === "produtividade") {
    const [{ data: ints }, { data: clients }, { data: props }, { data: fus }] = await Promise.all([
      sbRest("interactions?select=*&order=occurred_at.desc"),
      sbRest("clients?select=id,name,created_at"),
      sbRest("proposals?select=id,created_at"),
      sbRest("followups?select=id,completed,scheduled_at"),
    ]);
    const clientMap = new Map((clients || []).map((c) => [c.id, c.name]));
    const fInts = filterByDateRange(ints || [], "occurred_at", startDate, endDate);
    const fClients = filterByDateRange(clients || [], "created_at", startDate, endDate);
    const fProps = filterByDateRange(props || [], "created_at", startDate, endDate);
    const fFus = filterByDateRange(fus || [], "scheduled_at", startDate, endDate);
    const byChannel = {};
    for (const r of fInts) byChannel[r.channel] = (byChannel[r.channel] || 0) + 1;

    return {
      report_type: "produtividade",
      title: "Relatório de Produtividade Comercial",
      generated_at: genAt,
      summary: {
        interactions_logged: fInts.length,
        new_leads: fClients.length,
        simulations_and_proposals: fProps.length,
        followups_completed: fFus.filter((f) => f.completed).length,
        followups_total_period: fFus.length,
      },
      breakdowns: {
        by_channel: Object.entries(byChannel).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
      },
      columns: ["ID", "Cliente", "Canal", "Resumo do Atendimento", "Data/Hora"],
      rows: fInts.map((r) => [
        r.id,
        clientMap.get(r.client_id) || "Cliente removido",
        r.channel,
        r.summary,
        (r.occurred_at || "").slice(0, 16).replace("T", " "),
      ]),
    };
  }

  if (reportType === "followups") {
    const [{ data: fus }, { data: clients }] = await Promise.all([
      sbRest("followups?select=*&order=completed.asc,scheduled_at.asc"),
      sbRest("clients?select=id,name"),
    ]);
    const clientMap = new Map((clients || []).map((c) => [c.id, c.name]));
    const rows = filterByDateRange(fus || [], "scheduled_at", startDate, endDate);
    const nowCmp = nowIso();
    const todayPrefix = todayStr();
    const overdue = rows.filter((r) => !r.completed && r.scheduled_at < nowCmp).length;
    const dueToday = rows.filter((r) => !r.completed && (r.scheduled_at || "").startsWith(todayPrefix)).length;
    const completedCnt = rows.filter((r) => r.completed).length;

    return {
      report_type: "followups",
      title: "Relatório de Agenda e Follow-ups",
      generated_at: genAt,
      summary: {
        total_followups: rows.length,
        completed: completedCnt,
        pending: rows.length - completedCnt,
        overdue,
        due_today: dueToday,
        completion_rate_pct: rows.length ? Math.round((completedCnt / rows.length) * 1000) / 10 : 0,
      },
      breakdowns: {},
      columns: ["ID", "Cliente", "Atividade", "Tipo", "Data/Hora", "Prioridade", "Status", "Concluído em"],
      rows: rows.map((r) => [
        r.id,
        clientMap.get(r.client_id) || "Sem cliente vinculado",
        r.title,
        r.activity_type,
        (r.scheduled_at || "").slice(0, 16).replace("T", " "),
        r.priority,
        r.completed ? "Concluído" : r.scheduled_at < nowCmp ? "Atrasado" : "Pendente",
        r.completed_at ? r.completed_at.slice(0, 16).replace("T", " ") : "",
      ]),
    };
  }

  if (reportType === "conversao") {
    const { data: allClients } = await sbRest("clients?select=id,origin,product_interest,stage,loss_reason,created_at");
    const clients = filterByDateRange(allClients || [], "created_at", startDate, endDate);
    const total = clients.length;
    const stageCounts = Object.fromEntries(STAGES.map((s) => [s, 0]));
    const originStats = {};
    const productStats = {};

    for (const c of clients) {
      stageCounts[c.stage] = (stageCounts[c.stage] || 0) + 1;
      const ob = (originStats[c.origin] = originStats[c.origin] || { total: 0, won: 0 });
      ob.total += 1;
      if (c.stage === "Venda concluída") ob.won += 1;
      const pb = (productStats[c.product_interest] = productStats[c.product_interest] || { total: 0, won: 0 });
      pb.total += 1;
      if (c.stage === "Venda concluída") pb.won += 1;
    }

    const won = stageCounts["Venda concluída"] || 0;
    const proposalsReached = ["Simulação realizada", "Proposta enviada", "Em negociação", "Venda concluída"].reduce(
      (acc, st) => acc + (stageCounts[st] || 0),
      0
    );

    return {
      report_type: "conversao",
      title: "Relatório de Conversão e Gargalos do Funil",
      generated_at: genAt,
      summary: {
        total_leads: total,
        reached_simulation_or_beyond: proposalsReached,
        closed_won: won,
        closed_lost: stageCounts["Perdido"] || 0,
        conversion_rate_pct: total ? Math.round((won / total) * 1000) / 10 : 0,
      },
      breakdowns: {
        by_origin: Object.entries(originStats).map(([label, v]) => ({
          label,
          total: v.total,
          won: v.won,
          rate_pct: v.total ? Math.round((v.won / v.total) * 1000) / 10 : 0,
        })),
        by_product: Object.entries(productStats).map(([label, v]) => ({
          label,
          total: v.total,
          won: v.won,
          rate_pct: v.total ? Math.round((v.won / v.total) * 1000) / 10 : 0,
        })),
      },
      columns: ["Etapa do Funil", "Quantidade de Leads", "% da Carteira"],
      rows: STAGES.map((st) => {
        const cnt = stageCounts[st] || 0;
        const pct = total ? Math.round((cnt / total) * 1000) / 10 : 0;
        return [st, cnt, `${pct}%`];
      }),
    };
  }

  throw new Error(`Tipo de relatório desconhecido: ${reportType}`);
}

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeSpreadsheetText(val) {
  const s = String(val ?? "");
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export async function downloadSupabaseReportCsv(reportType, startDate = "", endDate = "") {
  const rep = await generateSupabaseReport(reportType, startDate, endDate);
  const escapeCsv = (val) => {
    const s = safeSpreadsheetText(val);
    return /[;"\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const lines = [
    [rep.title, `Gerado em: ${rep.generated_at}`].map(escapeCsv).join(";"),
    "",
    rep.columns.map(escapeCsv).join(";"),
    ...rep.rows.map((r) => r.map(escapeCsv).join(";")),
  ];
  triggerDownload(`nexo_${reportType}.csv`, `\uFEFF${lines.join("\r\n")}`, "text/csv;charset=utf-8");
}

export async function downloadSupabaseReportExcel(reportType, startDate = "", endDate = "") {
  const rep = await generateSupabaseReport(reportType, startDate, endDate);
  const escXml = (v) =>
    String(v ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");

  const rowXml = (cells, styleId = "") =>
    `<Row>${cells
      .map((val) => {
        const isNum = typeof val === "number" && Number.isFinite(val);
        const stAttr = styleId ? ` ss:StyleID="${styleId}"` : "";
        const cellText = isNum ? val : safeSpreadsheetText(val);
        return `<Cell${stAttr}><Data ss:Type="${isNum ? "Number" : "String"}">${escXml(cellText)}</Data></Cell>`;
      })
      .join("")}</Row>`;

  const summaryRows = Object.entries(rep.summary).map(([k, v]) => rowXml([k, v]));
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0B172A" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Title"><Font ss:Bold="1" ss:Size="13" ss:Color="#0B172A"/></Style>
 </Styles>
 <Worksheet ss:Name="Dados">
  <Table>
   ${rowXml([`NEXO — ${rep.title}`], "Title")}
   ${rowXml([`Gerado em: ${rep.generated_at}`])}
   ${rowXml([])}
   ${rowXml(rep.columns, "Header")}
   ${rep.rows.map((r) => rowXml(r)).join("\n   ")}
  </Table>
 </Worksheet>
 <Worksheet ss:Name="Resumo">
  <Table>
   ${rowXml(["Indicador", "Valor"], "Header")}
   ${summaryRows.join("\n   ")}
  </Table>
 </Worksheet>
</Workbook>`;

  triggerDownload(`nexo_${reportType}.xls`, xml, "application/vnd.ms-excel;charset=utf-8");
}

export async function downloadSupabaseBackupJson() {
  const tables = ["clients", "interactions", "proposals", "followups", "sales", "message_templates", "knowledge_entries", "user_settings"];
  const results = await Promise.all(tables.map((t) => sbRest(`${t}?select=*`)));
  const payload = {
    app: "NEXO — Backup Completo",
    exported_at: nowIso(),
    tables: {},
  };
  tables.forEach((t, idx) => {
    payload.tables[t] = results[idx].data || [];
  });
  triggerDownload(`backup_nexo_${todayStr()}.json`, JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
}

export async function dispatchSupabaseApi(rawPath, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const body = options.body || {};
  const urlObj = new URL(rawPath, "http://local");
  const path = urlObj.pathname.replace(/\/+$/, "") || "/";
  const q1 = (k, def = "") => (urlObj.searchParams.get(k) ?? def).trim();

  // HEALTH & AUTH
  if (method === "GET" && path === "/api/health") {
    return { status: "ok", mode: "supabase" };
  }

  if (method === "GET" && path === "/api/auth/status") {
    const session = await getValidSession();
    return {
      auth_required: true,
      auth_configured: true,
      authenticated: Boolean(session),
      username: session?.user?.email || null,
      mode: "supabase",
      is_https: window.location.protocol === "https:",
    };
  }

  if (method === "POST" && path === "/api/auth/login") {
    const email = String(body.email || body.username || "").trim();
    const password = String(body.password || "");
    if (!email || !password) throw new Error("Informe e-mail e senha.");
    const data = await sbAuthFetch("/auth/v1/token?grant_type=password", { email, password });
    const session = saveAuthPayload(data);
    seededUserId = null;
    return { authenticated: true, username: session.user.email };
  }

  if (method === "POST" && path === "/api/auth/signup") {
    const email = String(body.email || body.username || "").trim();
    const password = String(body.password || "");
    if (!email.includes("@")) throw new Error("Informe um e-mail válido para criar a conta.");
    if (password.length < 8) throw new Error("A senha deve ter pelo menos 8 caracteres.");
    const data = await sbAuthFetch("/auth/v1/signup", { email, password });
    if (data?.access_token) {
      const session = saveAuthPayload(data);
      seededUserId = null;
      return { authenticated: true, confirmation_required: false, username: session.user.email };
    }
    return {
      authenticated: false,
      confirmation_required: true,
      message: "Conta criada! Verifique seu e-mail para confirmar o cadastro e depois faça login.",
    };
  }

  if (method === "POST" && path === "/api/auth/password") {
    const session = await requireSession();
    const currentPassword = String(body.current_password || "");
    const password = String(body.password || "");
    if (!currentPassword) throw new Error("Informe sua senha atual para confirmar a alteração.");
    if (password.length < 8) throw new Error("A nova senha deve ter pelo menos 8 caracteres.");
    if (password === currentPassword) throw new Error("A nova senha deve ser diferente da senha atual.");
    let freshSession = session;
    try {
      const verified = await sbAuthFetch("/auth/v1/token?grant_type=password", {
        email: session.user.email,
        password: currentPassword,
      });
      freshSession = saveAuthPayload(verified) || session;
    } catch {
      throw new Error("Senha atual incorreta.");
    }
    await sbAuthFetch("/auth/v1/user", { password }, freshSession.access_token, "PUT");
    return { updated: true };
  }

  if (method === "POST" && (path === "/api/auth/logout" || path === "/api/auth/logout-all")) {
    const session = getStoredSession();
    const scope = path === "/api/auth/logout-all" ? "global" : "local";
    if (session?.access_token) {
      try {
        await sbAuthFetch(`/auth/v1/logout?scope=${scope}`, null, session.access_token, "POST");
      } catch {
        // Segue limpando localmente
      }
    }
    setStoredSession(null);
    seededUserId = null;
    return { authenticated: false };
  }

  // Garante seed inicial seguro na primeira sessão do usuário autenticado
  await ensureUserSeeded();

  // BOOTSTRAP & DASHBOARD
  if (method === "GET" && path === "/api/bootstrap") {
    const session = await requireSession();
    const [settings, clientsRes, followupsRes] = await Promise.all([
      getSettingsMap(),
      sbRest("clients?select=id,name,stage,product_interest,last_contact_at,created_at,is_demo,opt_out"),
      sbRest("followups?select=id,client_id,title,scheduled_at,priority,completed"),
    ]);
    const clients = clientsRes.data || [];
    const followups = followupsRes.data || [];
    const notif = computeNotifications(clients, followups, settings);
    return {
      app_name: "NEXO",
      stages: STAGES,
      origins: ORIGINS,
      products: PRODUCTS,
      message_categories: MESSAGE_CATEGORIES,
      knowledge_categories: KNOWLEDGE_CATEGORIES,
      settings,
      notifications: notif,
      has_demo_data: clients.some((c) => c.is_demo),
      auth: {
        auth_required: true,
        auth_configured: true,
        authenticated: true,
        username: session.user.email,
        mode: "supabase",
        is_https: window.location.protocol === "https:",
      },
    };
  }

  if (method === "GET" && path === "/api/dashboard") {
    return buildDashboardData();
  }

  // BUSCA GLOBAL
  if (method === "GET" && path === "/api/search") {
    const term = q1("q").toLowerCase();
    if (term.length < 2) return { clients: [], templates: [], knowledge: [], sales: [] };
    const [{ data: cls }, { data: tpls }, { data: kns }, { data: sls }] = await Promise.all([
      sbRest("clients?select=id,name,phone,product_interest,stage,notes&order=updated_at.desc"),
      sbRest("message_templates?select=id,category,title,tone,content"),
      sbRest("knowledge_entries?select=id,category,title,verification_status,summary,content"),
      sbRest("sales?select=id,client_name,product,partner_bank,sale_date,operation_cents"),
    ]);
    return {
      clients: (cls || []).filter((c) => `${c.name} ${c.phone} ${c.product_interest} ${c.notes}`.toLowerCase().includes(term)).slice(0, 6),
      templates: (tpls || []).filter((t) => `${t.title} ${t.category} ${t.content}`.toLowerCase().includes(term)).slice(0, 5),
      knowledge: (kns || []).filter((k) => `${k.title} ${k.category} ${k.summary} ${k.content}`.toLowerCase().includes(term)).slice(0, 5),
      sales: (sls || []).filter((s) => `${s.client_name} ${s.product} ${s.partner_bank}`.toLowerCase().includes(term)).slice(0, 5),
    };
  }

  // CLIENTS
  if (path === "/api/clients") {
    if (method === "GET") {
      const search = q1("q").toLowerCase();
      const stage = q1("stage");
      const origin = q1("origin");
      const product = q1("product");
      const staleOnly = q1("stale") === "1";

      const [settings, { data: cls }, { data: ints }, { data: props }, { data: fus }] = await Promise.all([
        getSettingsMap(),
        sbRest("clients?select=*&order=updated_at.desc,id.desc"),
        sbRest("interactions?select=id,client_id"),
        sbRest("proposals?select=id,client_id"),
        sbRest("followups?select=id,client_id,completed"),
      ]);
      const staleDays = parseInt(settings.stale_days_threshold || "5", 10) || 5;
      let list = (cls || []).map((c) => enrichClientRow(c, ints || [], props || [], fus || [], staleDays));

      if (search) list = list.filter((c) => `${c.name} ${c.phone} ${c.notes} ${c.product_interest}`.toLowerCase().includes(search));
      if (stage) list = list.filter((c) => c.stage === stage);
      if (origin) list = list.filter((c) => c.origin === origin);
      if (product) list = list.filter((c) => c.product_interest === product);
      if (staleOnly) list = list.filter((c) => c.is_stale);

      return { clients: list, stale_days_threshold: staleDays };
    }

    if (method === "POST") {
      const session = await requireSession();
      const name = String(body.name || "").trim();
      if (!name) throw new Error("O campo 'Nome / Identificação' é obrigatório.");
      const notes = String(body.notes || "").trim();
      const lossReason = String(body.loss_reason || "").trim();
      checkSensitivePatterns(name, notes, lossReason);
      const stage = String(body.stage || "Novo lead");
      if (!STAGES.includes(stage)) throw new Error("Etapa de negociação inválida.");
      const ts = nowIso();
      const consentBasis = String(body.consent_basis || "Contato solicitado").trim() || "Contato solicitado";
      const optOut = Boolean(body.opt_out);
      const optOutAt = optOut ? String(body.opt_out_at || ts) : "";
      const row = {
        user_id: session.user.id,
        name,
        phone: String(body.phone || "").trim(),
        origin: String(body.origin || "WhatsApp"),
        product_interest: String(body.product_interest || "Consignado"),
        stage,
        notes,
        last_contact_at: String(body.last_contact_at || ts),
        next_followup_at: String(body.next_followup_at || ""),
        loss_reason: lossReason,
        consent_basis: consentBasis,
        opt_out: optOut,
        opt_out_at: optOutAt,
        stage_updated_at: ts,
        is_demo: Boolean(body.is_demo),
        created_at: ts,
        updated_at: ts,
      };
      const { data } = await sbRest("clients", { method: "POST", body: row, prefer: "return=representation" });
      const created = normClient(data[0]);
      if (row.next_followup_at) {
        await sbRest("followups", {
          method: "POST",
          body: {
            user_id: session.user.id,
            client_id: created.id,
            title: `Retorno com ${name}`,
            description: `Acompanhamento de ${row.product_interest}`,
            activity_type: "Retorno WhatsApp",
            scheduled_at: row.next_followup_at,
            priority: "Média",
            completed: false,
            completed_at: "",
            created_at: ts,
          },
        });
      }
      return { client: created };
    }
  }

  const mClient = path.match(/^\/api\/clients\/(\d+)$/);
  if (mClient) {
    const cid = Number(mClient[1]);
    if (method === "GET") {
      const [{ data: cls }, { data: ints }, { data: props }, { data: fus }] = await Promise.all([
        sbRest(`clients?id=eq.${cid}&select=*`),
        sbRest(`interactions?client_id=eq.${cid}&select=*&order=occurred_at.desc,id.desc`),
        sbRest(`proposals?client_id=eq.${cid}&select=*&order=created_at.desc,id.desc`),
        sbRest(`followups?client_id=eq.${cid}&select=*&order=completed.asc,scheduled_at.asc`),
      ]);
      if (!cls || cls.length === 0) throw new Error("Cliente não encontrado.");
      return {
        client: normClient(cls[0]),
        interactions: ints || [],
        proposals: props || [],
        followups: (fus || []).map(normFollowup),
      };
    }

    if (method === "PUT") {
      const { data: exList } = await sbRest(`clients?id=eq.${cid}&select=*`);
      if (!exList || exList.length === 0) throw new Error("Cliente não encontrado.");
      const ex = exList[0];
      const name = "name" in body ? String(body.name || "").trim() : ex.name;
      if (!name) throw new Error("O campo 'Nome / Identificação' é obrigatório.");
      const notes = "notes" in body ? String(body.notes || "").trim() : ex.notes;
      const lossReason = "loss_reason" in body ? String(body.loss_reason || "").trim() : ex.loss_reason;
      checkSensitivePatterns(name, notes, lossReason);
      const stage = "stage" in body ? String(body.stage || ex.stage) : ex.stage;
      if (!STAGES.includes(stage)) throw new Error("Etapa de negociação inválida.");
      const ts = nowIso();
      const consentBasis = "consent_basis" in body ? (String(body.consent_basis || "Contato solicitado").trim() || "Contato solicitado") : (ex.consent_basis || "Contato solicitado");
      const optOut = "opt_out" in body ? Boolean(body.opt_out) : Boolean(ex.opt_out);
      const optOutAt = "opt_out" in body ? (optOut ? String(body.opt_out_at || ex.opt_out_at || ts) : "") : (ex.opt_out_at || "");
      const patch = {
        name,
        phone: "phone" in body ? String(body.phone || "").trim() : ex.phone,
        origin: "origin" in body ? String(body.origin || ex.origin) : ex.origin,
        product_interest: "product_interest" in body ? String(body.product_interest || ex.product_interest) : ex.product_interest,
        stage,
        notes,
        last_contact_at: "last_contact_at" in body ? String(body.last_contact_at || "") : ex.last_contact_at,
        next_followup_at: "next_followup_at" in body ? String(body.next_followup_at || "") : ex.next_followup_at,
        loss_reason: lossReason,
        consent_basis: consentBasis,
        opt_out: optOut,
        opt_out_at: optOutAt,
        stage_updated_at: stage !== ex.stage ? ts : ex.stage_updated_at,
        updated_at: ts,
      };
      const { data } = await sbRest(`clients?id=eq.${cid}`, { method: "PATCH", body: patch, prefer: "return=representation" });
      return { client: normClient(data[0]) };
    }

    if (method === "DELETE") {
      // Anonimiza referência pessoal em vendas mantendo integridade financeira (LGPD Art. 18, VI)
      await sbRest(`sales?client_id=eq.${cid}`, {
        method: "PATCH",
        body: { client_name: "Titular excluído (LGPD)", notes: "" },
      });
      await sbRest(`clients?id=eq.${cid}`, { method: "DELETE" });
      return { deleted: true, id: cid };
    }
  }

  const mClientExport = path.match(/^\/api\/clients\/(\d+)\/export$/);
  if (mClientExport && method === "GET") {
    const cid = Number(mClientExport[1]);
    const [{ data: cls }, { data: ints }, { data: props }, { data: fus }, { data: sls }] = await Promise.all([
      sbRest(`clients?id=eq.${cid}&select=*`),
      sbRest(`interactions?client_id=eq.${cid}&select=*&order=occurred_at.desc`),
      sbRest(`proposals?client_id=eq.${cid}&select=*&order=created_at.desc`),
      sbRest(`followups?client_id=eq.${cid}&select=*&order=scheduled_at.asc`),
      sbRest(`sales?client_id=eq.${cid}&select=*&order=sale_date.desc`),
    ]);
    if (!cls || cls.length === 0) throw new Error("Cliente não encontrado.");
    return {
      exported_at: nowIso(),
      lgpd_notice: "Portabilidade individual dos dados do titular (Art. 18, II e V da Lei nº 13.709/2018).",
      client: normClient(cls[0]),
      interactions: ints || [],
      proposals: props || [],
      followups: (fus || []).map(normFollowup),
      sales: (sls || []).map(normSale),
    };
  }

  const mStage = path.match(/^\/api\/clients\/(\d+)\/stage$/);
  if (mStage && method === "PATCH") {
    const cid = Number(mStage[1]);
    const stage = String(body.stage || "").trim();
    if (!STAGES.includes(stage)) throw new Error("Etapa inválida.");
    const ts = nowIso();
    const patch = { stage, stage_updated_at: ts, updated_at: ts };
    if (body.loss_reason) patch.loss_reason = String(body.loss_reason).trim();
    const { data } = await sbRest(`clients?id=eq.${cid}`, { method: "PATCH", body: patch, prefer: "return=representation" });
    if (!data || data.length === 0) throw new Error("Cliente não encontrado.");
    return { client: normClient(data[0]) };
  }

  // INTERACTIONS
  const mInt = path.match(/^\/api\/clients\/(\d+)\/interactions$/);
  if (mInt) {
    const cid = Number(mInt[1]);
    if (method === "GET") {
      const { data } = await sbRest(`interactions?client_id=eq.${cid}&select=*&order=occurred_at.desc,id.desc`);
      return { interactions: data || [] };
    }
    if (method === "POST") {
      const session = await requireSession();
      const summary = String(body.summary || "").trim();
      if (!summary) throw new Error("O campo 'Resumo do atendimento' é obrigatório.");
      checkSensitivePatterns(summary);
      const ts = nowIso();
      const occurredAt = String(body.occurred_at || ts);
      const { data } = await sbRest("interactions", {
        method: "POST",
        body: { user_id: session.user.id, client_id: cid, channel: String(body.channel || "WhatsApp"), summary, occurred_at: occurredAt, created_at: ts },
        prefer: "return=representation",
      });
      await sbRest(`clients?id=eq.${cid}`, { method: "PATCH", body: { last_contact_at: occurredAt, updated_at: ts } });
      return { interaction: data[0] };
    }
  }

  const mIntDel = path.match(/^\/api\/interactions\/(\d+)$/);
  if (mIntDel && method === "DELETE") {
    await sbRest(`interactions?id=eq.${Number(mIntDel[1])}`, { method: "DELETE" });
    return { deleted: true };
  }

  // SIMULATOR
  if (path === "/api/simulator/calculate" && method === "POST") {
    return simulateLoan(body);
  }
  if (path === "/api/simulator/compare" && method === "POST") {
    return compareProposals(body.scenarios || []);
  }
  if (path === "/api/simulator/portability" && method === "POST") {
    return analyzePortability(body);
  }

  // PROPOSALS
  if (path === "/api/proposals") {
    if (method === "GET") {
      const cidFilter = q1("client_id");
      const query = cidFilter ? `proposals?client_id=eq.${Number(cidFilter)}&select=*&order=created_at.desc,id.desc` : "proposals?select=*&order=created_at.desc,id.desc";
      const [{ data: props }, { data: cls }] = await Promise.all([sbRest(query), sbRest("clients?select=id,name")]);
      const cmap = new Map((cls || []).map((c) => [c.id, c.name]));
      return {
        proposals: (props || []).map((p) => ({ ...p, client_name: cmap.get(p.client_id) || "Sem cliente vinculado" })),
      };
    }
    if (method === "POST") {
      const session = await requireSession();
      const recordType = String(body.record_type || "Simulação");
      const label = String(body.label || "").trim();
      if (!label) throw new Error("Identificação da simulação/proposta é obrigatória.");
      const notes = String(body.notes || "").trim();
      checkSensitivePatterns(label, notes);
      const clientId = body.client_id ? Number(body.client_id) : null;
      const ts = nowIso();
      const row = {
        user_id: session.user.id,
        client_id: clientId,
        record_type: recordType,
        label,
        product: String(body.product || "Consignado"),
        partner_bank: String(body.partner_bank || "").trim(),
        requested_cents: toCents(body.requested_value, "Valor solicitado", true),
        financed_cents: toCents(body.financed_value || body.requested_value, "Valor financiado"),
        monthly_rate: Number(String(body.monthly_rate_pct || 0).replace(",", ".")),
        term_months: parseInt(body.term_months || 1, 10),
        installment_cents: toCents(body.installment, "Parcela"),
        total_paid_cents: toCents(body.total_paid, "Total pago"),
        cet_monthly: body.cet_monthly_pct !== null && body.cet_monthly_pct !== undefined && body.cet_monthly_pct !== "" ? Number(String(body.cet_monthly_pct).replace(",", ".")) : null,
        cet_annual: body.cet_annual_pct !== null && body.cet_annual_pct !== undefined && body.cet_annual_pct !== "" ? Number(String(body.cet_annual_pct).replace(",", ".")) : null,
        status: String(body.status || (recordType === "Simulação" ? "Rascunho" : "Apresentada")),
        notes,
        created_at: ts,
      };
      const { data } = await sbRest("proposals", { method: "POST", body: row, prefer: "return=representation" });
      if (clientId && body.advance_client_stage) {
        const targetStage = recordType === "Proposta oficial" ? "Proposta enviada" : "Simulação realizada";
        await sbRest(`clients?id=eq.${clientId}`, { method: "PATCH", body: { stage: targetStage, stage_updated_at: ts, updated_at: ts } });
      }
      return { proposal: data[0] };
    }
  }

  const mProp = path.match(/^\/api\/proposals\/(\d+)$/);
  if (mProp && method === "DELETE") {
    await sbRest(`proposals?id=eq.${Number(mProp[1])}`, { method: "DELETE" });
    return { deleted: true };
  }

  // FOLLOWUPS
  if (path === "/api/followups") {
    if (method === "GET") {
      const statusFilter = q1("status");
      const [{ data: fus }, { data: cls }] = await Promise.all([
        sbRest("followups?select=*&order=completed.asc,scheduled_at.asc,id.desc"),
        sbRest("clients?select=id,name,phone,stage"),
      ]);
      const cmap = new Map((cls || []).map((c) => [c.id, c]));
      const nowCmp = nowIso();
      const todayPrefix = todayStr();
      let rows = (fus || []).map((f) => {
        const cli = cmap.get(f.client_id);
        return {
          ...normFollowup(f),
          client_name: cli?.name || "Geral",
          client_phone: cli?.phone || "",
          client_stage: cli?.stage || "",
          is_overdue: !f.completed && f.scheduled_at < nowCmp,
          is_today: (f.scheduled_at || "").startsWith(todayPrefix),
        };
      });
      if (statusFilter === "pending") rows = rows.filter((r) => !r.completed);
      else if (statusFilter === "completed") rows = rows.filter((r) => r.completed);
      else if (statusFilter === "overdue") rows = rows.filter((r) => r.is_overdue);
      else if (statusFilter === "today") rows = rows.filter((r) => !r.completed && r.is_today);
      return { followups: rows };
    }

    if (method === "POST") {
      const session = await requireSession();
      const title = String(body.title || "").trim();
      const description = String(body.description || "").trim();
      const scheduledAt = String(body.scheduled_at || "").trim();
      if (!title || !scheduledAt) throw new Error("Título e data/horário são obrigatórios.");
      checkSensitivePatterns(title, description);
      const clientId = body.client_id ? Number(body.client_id) : null;
      const ts = nowIso();
      const { data } = await sbRest("followups", {
        method: "POST",
        body: {
          user_id: session.user.id,
          client_id: clientId,
          title,
          description,
          activity_type: String(body.activity_type || "Retorno WhatsApp"),
          scheduled_at: scheduledAt,
          priority: String(body.priority || "Média"),
          completed: false,
          completed_at: "",
          created_at: ts,
        },
        prefer: "return=representation",
      });
      if (clientId) {
        await sbRest(`clients?id=eq.${clientId}`, { method: "PATCH", body: { next_followup_at: scheduledAt, updated_at: ts } });
      }
      return { followup: normFollowup(data[0]) };
    }
  }

  const mFu = path.match(/^\/api\/followups\/(\d+)$/);
  if (mFu) {
    const fid = Number(mFu[1]);
    if (method === "PUT") {
      const { data: exList } = await sbRest(`followups?id=eq.${fid}&select=*`);
      if (!exList || exList.length === 0) throw new Error("Compromisso não encontrado.");
      const ex = exList[0];
      const nextTitle = "title" in body ? String(body.title || "").trim() : ex.title;
      const nextDesc = "description" in body ? String(body.description || "").trim() : ex.description;
      checkSensitivePatterns(nextTitle, nextDesc);
      const patch = {
        client_id: "client_id" in body ? (body.client_id ? Number(body.client_id) : null) : ex.client_id,
        title: nextTitle,
        scheduled_at: "scheduled_at" in body ? String(body.scheduled_at || "").trim() : ex.scheduled_at,
        description: nextDesc,
        activity_type: "activity_type" in body ? String(body.activity_type || ex.activity_type) : ex.activity_type,
        priority: "priority" in body ? String(body.priority || ex.priority) : ex.priority,
      };
      const { data } = await sbRest(`followups?id=eq.${fid}`, { method: "PATCH", body: patch, prefer: "return=representation" });
      return { followup: normFollowup(data[0]) };
    }
    if (method === "DELETE") {
      await sbRest(`followups?id=eq.${fid}`, { method: "DELETE" });
      return { deleted: true };
    }
  }

  const mFuToggle = path.match(/^\/api\/followups\/(\d+)\/toggle$/);
  if (mFuToggle && method === "PATCH") {
    const fid = Number(mFuToggle[1]);
    const { data: exList } = await sbRest(`followups?id=eq.${fid}&select=*`);
    if (!exList || exList.length === 0) throw new Error("Compromisso não encontrado.");
    const ex = exList[0];
    const ts = nowIso();
    const newCompleted = !ex.completed;
    const { data } = await sbRest(`followups?id=eq.${fid}`, {
      method: "PATCH",
      body: { completed: newCompleted, completed_at: newCompleted ? ts : "" },
      prefer: "return=representation",
    });
    if (newCompleted && ex.client_id) {
      await sbRest(`clients?id=eq.${ex.client_id}`, { method: "PATCH", body: { last_contact_at: ts, updated_at: ts } });
    }
    return { followup: normFollowup(data[0]) };
  }

  // SALES
  if (path === "/api/sales") {
    if (method === "GET") {
      const month = q1("month");
      const { data: allSales } = await sbRest("sales?select=*&order=sale_date.desc,id.desc");
      let rows = (allSales || []).map(normSale);
      if (month) rows = rows.filter((s) => (s.sale_date || "").startsWith(month));
      const totalOp = rows.reduce((a, r) => a + Number(r.operation_cents || 0), 0);
      const totalExp = rows.reduce((a, r) => a + Number(r.expected_commission_cents || 0), 0);
      const totalRec = rows.reduce((a, r) => a + Number(r.received_commission_cents || 0), 0);
      return {
        sales: rows,
        totals: {
          count: rows.length,
          operation_value: totalOp / 100,
          expected_commission: totalExp / 100,
          received_commission: totalRec / 100,
          pending_commission: Math.max(0, totalExp - totalRec) / 100,
        },
      };
    }

    if (method === "POST") {
      const session = await requireSession();
      const clientId = body.client_id ? Number(body.client_id) : null;
      let clientName = String(body.client_name || "").trim();
      if (clientId && !clientName) {
        const { data: cls } = await sbRest(`clients?id=eq.${clientId}&select=name`);
        if (cls?.[0]) clientName = cls[0].name;
      }
      if (!clientName) throw new Error("Informe o cliente da venda.");
      const notes = String(body.notes || "").trim();
      checkSensitivePatterns(clientName, notes);
      const opCents = toCents(body.operation_value, "Valor da operação", true);
      const commRate = body.commission_rate !== undefined && body.commission_rate !== "" ? Number(String(body.commission_rate).replace(",", ".")) : 0;
      const expCents = body.expected_commission_value !== undefined && body.expected_commission_value !== ""
        ? toCents(body.expected_commission_value, "Comissão prevista")
        : Math.round(opCents * (commRate / 100));
      const recCents = toCents(body.received_commission_value, "Comissão recebida");
      const commStatus = String(body.commission_status || (recCents >= expCents && expCents > 0 ? "Recebida" : recCents > 0 ? "Parcial" : "Prevista"));
      const ts = nowIso();
      const { data } = await sbRest("sales", {
        method: "POST",
        body: {
          user_id: session.user.id,
          client_id: clientId,
          client_name: clientName,
          product: String(body.product || "Consignado"),
          partner_bank: String(body.partner_bank || "").trim(),
          operation_cents: opCents,
          sale_date: String(body.sale_date || todayStr()),
          commission_rate: commRate,
          expected_commission_cents: expCents,
          received_commission_cents: recCents,
          commission_status: commStatus,
          received_date: String(body.received_date || ""),
          notes,
          is_demo: false,
          created_at: ts,
        },
        prefer: "return=representation",
      });
      if (clientId && body.mark_client_won !== false) {
        await sbRest(`clients?id=eq.${clientId}`, { method: "PATCH", body: { stage: "Venda concluída", stage_updated_at: ts, updated_at: ts } });
      }
      return { sale: normSale(data[0]) };
    }
  }

  const mSale = path.match(/^\/api\/sales\/(\d+)$/);
  if (mSale) {
    const sid = Number(mSale[1]);
    if (method === "PUT") {
      const { data: exList } = await sbRest(`sales?id=eq.${sid}&select=*`);
      if (!exList || exList.length === 0) throw new Error("Venda não encontrada.");
      const ex = exList[0];
      const opCents = "operation_value" in body ? toCents(body.operation_value, "Valor da operação", true) : ex.operation_cents;
      const commRate = body.commission_rate !== undefined && body.commission_rate !== "" ? Number(String(body.commission_rate).replace(",", ".")) : ex.commission_rate;
      const expCents = body.expected_commission_value !== undefined && body.expected_commission_value !== ""
        ? toCents(body.expected_commission_value, "Comissão prevista")
        : Math.round(opCents * (commRate / 100));
      const recCents = "received_commission_value" in body ? toCents(body.received_commission_value, "Comissão recebida") : ex.received_commission_cents;
      const nextClientName = String(body.client_name || ex.client_name).trim();
      const nextNotes = "notes" in body ? String(body.notes || "").trim() : ex.notes;
      checkSensitivePatterns(nextClientName, nextNotes);
      const patch = {
        client_name: nextClientName,
        product: String(body.product || ex.product),
        partner_bank: String(body.partner_bank || ex.partner_bank).trim(),
        operation_cents: opCents,
        sale_date: String(body.sale_date || ex.sale_date),
        commission_rate: commRate,
        expected_commission_cents: expCents,
        received_commission_cents: recCents,
        commission_status: String(body.commission_status || ex.commission_status),
        received_date: "received_date" in body ? String(body.received_date || "") : ex.received_date,
        notes: nextNotes,
      };
      const { data } = await sbRest(`sales?id=eq.${sid}`, { method: "PATCH", body: patch, prefer: "return=representation" });
      return { sale: normSale(data[0]) };
    }
    if (method === "DELETE") {
      await sbRest(`sales?id=eq.${sid}`, { method: "DELETE" });
      return { deleted: true };
    }
  }

  // TEMPLATES
  if (path === "/api/templates") {
    if (method === "GET") {
      const cat = q1("category");
      const search = q1("q").toLowerCase();
      const fav = q1("favorite") === "1";
      const { data } = await sbRest("message_templates?select=*&order=is_favorite.desc,category.asc,id.asc");
      let rows = (data || []).map(normTemplate);
      if (cat) rows = rows.filter((t) => t.category === cat);
      if (fav) rows = rows.filter((t) => t.is_favorite);
      if (search) rows = rows.filter((t) => `${t.title} ${t.content} ${t.category}`.toLowerCase().includes(search));
      return { templates: rows };
    }
    if (method === "POST") {
      const session = await requireSession();
      const title = String(body.title || "").trim();
      const content = String(body.content || "").trim();
      checkSensitivePatterns(title, content);
      const ts = nowIso();
      const { data } = await sbRest("message_templates", {
        method: "POST",
        body: {
          user_id: session.user.id,
          category: String(body.category || "").trim(),
          title,
          tone: String(body.tone || "Consultivo"),
          content,
          is_favorite: Boolean(body.is_favorite),
          usage_count: 0,
          created_at: ts,
          updated_at: ts,
        },
        prefer: "return=representation",
      });
      return { template: normTemplate(data[0]) };
    }
  }

  const mTpl = path.match(/^\/api\/templates\/(\d+)$/);
  if (mTpl) {
    const tid = Number(mTpl[1]);
    if (method === "PUT") {
      const { data: exList } = await sbRest(`message_templates?id=eq.${tid}&select=*`);
      if (!exList?.[0]) throw new Error("Modelo não encontrado.");
      const ex = exList[0];
      const nextTitle = String(body.title || ex.title);
      const nextContent = String(body.content || ex.content);
      checkSensitivePatterns(nextTitle, nextContent);
      const patch = {
        category: String(body.category || ex.category),
        title: nextTitle,
        tone: String(body.tone || ex.tone),
        content: nextContent,
        is_favorite: "is_favorite" in body ? Boolean(body.is_favorite) : ex.is_favorite,
        updated_at: nowIso(),
      };
      const { data } = await sbRest(`message_templates?id=eq.${tid}`, { method: "PATCH", body: patch, prefer: "return=representation" });
      return { template: normTemplate(data[0]) };
    }
    if (method === "DELETE") {
      await sbRest(`message_templates?id=eq.${tid}`, { method: "DELETE" });
      return { deleted: true };
    }
  }

  const mTplUse = path.match(/^\/api\/templates\/(\d+)\/use$/);
  if (mTplUse && method === "POST") {
    const tid = Number(mTplUse[1]);
    const { data: exList } = await sbRest(`message_templates?id=eq.${tid}&select=*`);
    if (!exList?.[0]) throw new Error("Modelo não encontrado.");
    const { data } = await sbRest(`message_templates?id=eq.${tid}`, {
      method: "PATCH",
      body: { usage_count: (exList[0].usage_count || 0) + 1 },
      prefer: "return=representation",
    });
    return { template: normTemplate(data[0]) };
  }

  // ASSISTANT
  if (path === "/api/assistant/playbook" && method === "GET") {
    return getPlaybook();
  }
  if (path === "/api/assistant/analyze" && method === "POST") {
    return analyzeSituation(body);
  }

  // KNOWLEDGE
  if (path === "/api/knowledge") {
    if (method === "GET") {
      const cat = q1("category");
      const statusF = q1("status");
      const search = q1("q").toLowerCase();
      const { data } = await sbRest("knowledge_entries?select=*&order=id.asc");
      let rows = data || [];
      if (cat) rows = rows.filter((e) => e.category === cat);
      if (statusF) rows = rows.filter((e) => e.verification_status === statusF);
      if (search) rows = rows.filter((e) => `${e.title} ${e.summary} ${e.content} ${e.pending_fields}`.toLowerCase().includes(search));
      return { entries: rows };
    }
    if (method === "POST") {
      const session = await requireSession();
      const title = String(body.title || "").trim();
      const summary = String(body.summary || "").trim();
      const content = String(body.content || "").trim();
      const pendingFields = String(body.pending_fields || "").trim();
      checkSensitivePatterns(title, summary, content, pendingFields);
      const { data } = await sbRest("knowledge_entries", {
        method: "POST",
        body: {
          user_id: session.user.id,
          category: String(body.category || "").trim(),
          title,
          verification_status: String(body.verification_status || "Conceito Geral"),
          summary,
          content,
          pending_fields: pendingFields,
          updated_at: nowIso(),
        },
        prefer: "return=representation",
      });
      return { entry: data[0] };
    }
  }

  const mKn = path.match(/^\/api\/knowledge\/(\d+)$/);
  if (mKn) {
    const kid = Number(mKn[1]);
    if (method === "PUT") {
      const { data: exList } = await sbRest(`knowledge_entries?id=eq.${kid}&select=*`);
      if (!exList?.[0]) throw new Error("Registro não encontrado.");
      const ex = exList[0];
      const nextTitle = String(body.title || ex.title);
      const nextSummary = "summary" in body ? String(body.summary || "").trim() : ex.summary;
      const nextContent = String(body.content || ex.content);
      const nextPending = "pending_fields" in body ? String(body.pending_fields || "").trim() : ex.pending_fields;
      checkSensitivePatterns(nextTitle, nextSummary, nextContent, nextPending);
      const patch = {
        category: String(body.category || ex.category),
        title: nextTitle,
        verification_status: String(body.verification_status || ex.verification_status),
        summary: nextSummary,
        content: nextContent,
        pending_fields: nextPending,
        updated_at: nowIso(),
      };
      const { data } = await sbRest(`knowledge_entries?id=eq.${kid}`, { method: "PATCH", body: patch, prefer: "return=representation" });
      return { entry: data[0] };
    }
    if (method === "DELETE") {
      await sbRest(`knowledge_entries?id=eq.${kid}`, { method: "DELETE" });
      return { deleted: true };
    }
  }

  // SETTINGS
  if (path === "/api/settings") {
    if (method === "GET") return { settings: await getSettingsMap() };
    if (method === "PUT") {
      const session = await requireSession();
      const uid = session.user.id;
      const updates = [];
      if ("consultant_name" in body) updates.push({ user_id: uid, key: "consultant_name", value: String(body.consultant_name || "Meu Perfil").trim() });
      for (const [mKey, dbKey] of [["daily_goal", "daily_goal_cents"], ["weekly_goal", "weekly_goal_cents"], ["monthly_goal", "monthly_goal_cents"]]) {
        if (mKey in body) updates.push({ user_id: uid, key: dbKey, value: String(toCents(body[mKey], mKey)) });
      }
      if ("monthly_deals_goal" in body) updates.push({ user_id: uid, key: "monthly_deals_goal", value: String(Math.max(1, parseInt(body.monthly_deals_goal || 1, 10))) });
      if ("stale_days_threshold" in body) updates.push({ user_id: uid, key: "stale_days_threshold", value: String(Math.max(1, parseInt(body.stale_days_threshold || 5, 10))) });
      if (updates.length > 0) {
        await sbRest("user_settings?on_conflict=user_id,key", { method: "POST", body: updates, prefer: "resolution=merge-duplicates" });
      }
      return { settings: await getSettingsMap() };
    }
  }

  // REPORTS
  const mRep = path.match(/^\/api\/reports\/([a-z]+)$/);
  if (mRep && method === "GET") {
    return generateSupabaseReport(mRep[1], q1("start_date") || null, q1("end_date") || null);
  }

  // DEMO CLEAR / SEED & BACKUP IMPORT
  if (path === "/api/demo/clear" && method === "POST") {
    await clearDemoDataForCurrentUser();
    return { cleared: true };
  }

  if (path === "/api/demo/seed" && method === "POST") {
    const counts = await seedDemoDataForCurrentUser(true);
    return { seeded: true, counts };
  }

  if (path === "/api/backup/import" && method === "POST") {
    const session = await requireSession();
    const uid = session.user.id;
    const tdata = body?.tables;
    if (!tdata || typeof tdata !== "object" || Array.isArray(tdata)) {
      throw new Error("Arquivo de backup inválido.");
    }

    const BACKUP_ALLOWLISTS = {
      clients: [
        "name", "phone", "origin", "product_interest", "stage", "notes",
        "last_contact_at", "next_followup_at", "loss_reason",
        "consent_basis", "opt_out", "opt_out_at", "stage_updated_at",
        "is_demo", "created_at", "updated_at",
      ],
      interactions: ["client_id", "channel", "summary", "occurred_at", "created_at"],
      proposals: [
        "client_id", "record_type", "label", "product", "partner_bank",
        "requested_cents", "financed_cents", "monthly_rate", "term_months",
        "installment_cents", "total_paid_cents", "cet_monthly", "cet_annual",
        "status", "notes", "created_at",
      ],
      followups: [
        "client_id", "title", "description", "activity_type", "scheduled_at",
        "priority", "completed", "completed_at", "created_at",
      ],
      sales: [
        "client_id", "client_name", "product", "partner_bank", "operation_cents",
        "sale_date", "commission_rate", "expected_commission_cents",
        "received_commission_cents", "commission_status", "received_date",
        "notes", "is_demo", "created_at",
      ],
      message_templates: [
        "category", "title", "tone", "content", "is_favorite",
        "usage_count", "created_at", "updated_at",
      ],
      knowledge_entries: [
        "category", "title", "verification_status", "summary", "content",
        "pending_fields", "updated_at",
      ],
      user_settings: ["key", "value"],
    };

    const ensureObjArray = (val, label) => {
      if (val === undefined || val === null) return [];
      if (!Array.isArray(val) || val.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
        throw new Error(`Estrutura inválida na tabela '${label}' do backup.`);
      }
      return val;
    };

    const rawClients = ensureObjArray(tdata.clients, "clients");
    const rawInteractions = ensureObjArray(tdata.interactions, "interactions");
    const rawProposals = ensureObjArray(tdata.proposals, "proposals");
    const rawFollowups = ensureObjArray(tdata.followups, "followups");
    const rawSales = ensureObjArray(tdata.sales, "sales");
    const rawTemplates = ensureObjArray(tdata.message_templates, "message_templates");
    const rawKnowledge = ensureObjArray(tdata.knowledge_entries, "knowledge_entries");
    const rawSettings = ensureObjArray(tdata.user_settings ?? tdata.settings, "user_settings");

    const tsNow = nowIso();
    const sanitizedClients = rawClients.map((c) => {
      const clean = pickAllowed(c, BACKUP_ALLOWLISTS.clients);
      if (!String(clean.name || "").trim()) throw new Error("Backup contém cliente sem nome.");
      checkSensitivePatterns(clean.name, clean.notes, clean.loss_reason);
      return {
        oldId: c.id,
        row: {
          ...clean,
          name: String(clean.name).trim(),
          stage: STAGES.includes(clean.stage) ? clean.stage : "Novo lead",
          stage_updated_at: String(clean.stage_updated_at || tsNow),
          created_at: String(clean.created_at || tsNow),
          updated_at: String(clean.updated_at || tsNow),
          is_demo: Boolean(clean.is_demo),
          opt_out: Boolean(clean.opt_out),
          consent_basis: String(clean.consent_basis || "Contato solicitado"),
          opt_out_at: String(clean.opt_out_at || ""),
          user_id: uid,
        },
      };
    });

    const checkListSensitive = (rows, fields) => {
      for (const r of rows) {
        checkSensitivePatterns(...fields.map((f) => r[f]));
      }
    };
    checkListSensitive(rawInteractions, ["summary"]);
    checkListSensitive(rawProposals, ["label", "notes"]);
    checkListSensitive(rawFollowups, ["title", "description"]);
    checkListSensitive(rawSales, ["client_name", "notes"]);
    checkListSensitive(rawTemplates, ["title", "content"]);
    checkListSensitive(rawKnowledge, ["title", "summary", "content", "pending_fields"]);

    const sanitizedSettings = rawSettings
      .filter((s) => String(s.key || "").trim())
      .map((s) => ({
        user_id: uid,
        key: String(s.key).trim().slice(0, 80),
        value: String(s.value ?? ""),
      }));

    // Somente após validação completa, substitui os dados do usuário atual
    for (const tbl of ["interactions", "proposals", "followups", "sales", "clients", "message_templates", "knowledge_entries", "user_settings"]) {
      await sbRest(`${tbl}?user_id=eq.${uid}`, { method: "DELETE" });
    }

    const clientIdMap = new Map();
    for (const item of sanitizedClients) {
      const { data } = await sbRest("clients", {
        method: "POST",
        body: item.row,
        prefer: "return=representation",
      });
      if (item.oldId && data?.[0]) clientIdMap.set(item.oldId, data[0].id);
    }

    const remapInsert = async (tbl, rows, boolFields = []) => {
      if (rows.length === 0) return;
      const allowed = BACKUP_ALLOWLISTS[tbl];
      const mapped = rows.map((r) => {
        const clean = pickAllowed(r, allowed);
        if ("client_id" in clean && clean.client_id !== null && clean.client_id !== undefined) {
          clean.client_id = clientIdMap.get(clean.client_id) ?? null;
        }
        for (const bf of boolFields) {
          if (bf in clean) clean[bf] = Boolean(clean[bf]);
        }
        return { ...clean, user_id: uid };
      });
      await sbRest(tbl, { method: "POST", body: mapped });
    };

    await remapInsert("interactions", rawInteractions.filter((r) => clientIdMap.has(r.client_id)));
    await remapInsert("proposals", rawProposals);
    await remapInsert("followups", rawFollowups, ["completed"]);
    await remapInsert("sales", rawSales, ["is_demo"]);
    await remapInsert("message_templates", rawTemplates, ["is_favorite"]);
    await remapInsert("knowledge_entries", rawKnowledge);

    if (sanitizedSettings.length > 0) {
      await sbRest("user_settings?on_conflict=user_id,key", {
        method: "POST",
        body: sanitizedSettings,
        prefer: "resolution=merge-duplicates",
      });
    }

    return { imported: true };
  }

  throw new Error(`Endpoint não suportado no modo Supabase: ${method} ${path}`);
}

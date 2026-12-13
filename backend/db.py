"""Camada de persistência SQLite para o NEXO.

Regras de privacidade (LGPD):
- Não armazena CPF, RG, senhas bancárias ou dados sensíveis de pagamento.
- Dados iniciais são 100% fictícios (marcados com is_demo = 1) e podem ser
  removidos em um clique após o início da operação.
"""

from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Iterator

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = Path(os.environ.get("NEXO_DB_PATH") or (BASE_DIR / "data" / "nexo.db"))

STAGES = [
    "Novo lead",
    "Primeiro contato",
    "Em atendimento",
    "Interessado",
    "Simulação realizada",
    "Proposta enviada",
    "Em negociação",
    "Venda concluída",
    "Perdido",
]

ORIGINS = [
    "WhatsApp",
    "Indicação",
    "Instagram",
    "Facebook",
    "Tráfego Pago",
    "Carteira / Retorno",
    "Presencial",
    "Outro",
]

PRODUCTS = [
    "Consignado",
    "Portabilidade",
    "Refinanciamento",
    "Amortização",
    "Quitação",
    "Consórcio",
    "Seguro",
    "Outro",
]

MESSAGE_CATEGORIES = [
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
]

KNOWLEDGE_CATEGORIES = [
    "Consignado",
    "Portabilidade",
    "Refinanciamento",
    "Amortização",
    "Quitação",
    "Bancos parceiros",
    "Regras comerciais",
    "Documentos necessários",
    "Procedimentos internos",
]

DEFAULT_SETTINGS = {
    "consultant_name": "Meu Perfil",
    "daily_goal_cents": "1500000",     # R$ 15.000,00 (meta editável)
    "weekly_goal_cents": "7500000",    # R$ 75.000,00
    "monthly_goal_cents": "30000000",  # R$ 300.000,00
    "monthly_deals_goal": "12",
    "stale_days_threshold": "5",
    "ai_integration_status": "disabled",
}

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT DEFAULT '',
    origin TEXT NOT NULL DEFAULT 'WhatsApp',
    product_interest TEXT NOT NULL DEFAULT 'Consignado',
    stage TEXT NOT NULL DEFAULT 'Novo lead',
    notes TEXT DEFAULT '',
    last_contact_at TEXT DEFAULT '',
    next_followup_at TEXT DEFAULT '',
    loss_reason TEXT DEFAULT '',
    consent_basis TEXT NOT NULL DEFAULT 'Contato solicitado',
    opt_out INTEGER NOT NULL DEFAULT 0,
    opt_out_at TEXT NOT NULL DEFAULT '',
    stage_updated_at TEXT NOT NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS interactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL,
    channel TEXT NOT NULL DEFAULT 'WhatsApp',
    summary TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER,
    record_type TEXT NOT NULL DEFAULT 'Simulação',
    label TEXT NOT NULL DEFAULT '',
    product TEXT NOT NULL DEFAULT 'Consignado',
    partner_bank TEXT DEFAULT '',
    requested_cents INTEGER NOT NULL DEFAULT 0,
    financed_cents INTEGER NOT NULL DEFAULT 0,
    monthly_rate REAL NOT NULL DEFAULT 0,
    term_months INTEGER NOT NULL DEFAULT 1,
    installment_cents INTEGER NOT NULL DEFAULT 0,
    total_paid_cents INTEGER NOT NULL DEFAULT 0,
    cet_monthly REAL,
    cet_annual REAL,
    status TEXT NOT NULL DEFAULT 'Rascunho',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS followups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    activity_type TEXT NOT NULL DEFAULT 'Retorno WhatsApp',
    scheduled_at TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'Média',
    completed INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER,
    client_name TEXT NOT NULL,
    product TEXT NOT NULL,
    partner_bank TEXT NOT NULL DEFAULT '',
    operation_cents INTEGER NOT NULL DEFAULT 0,
    sale_date TEXT NOT NULL,
    commission_rate REAL NOT NULL DEFAULT 0,
    expected_commission_cents INTEGER NOT NULL DEFAULT 0,
    received_commission_cents INTEGER NOT NULL DEFAULT 0,
    commission_status TEXT NOT NULL DEFAULT 'Prevista',
    received_date TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS message_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    tone TEXT NOT NULL DEFAULT 'Consultivo',
    content TEXT NOT NULL,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    usage_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    verification_status TEXT NOT NULL DEFAULT 'Conceito Geral',
    summary TEXT DEFAULT '',
    content TEXT NOT NULL,
    pending_fields TEXT DEFAULT '',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'consultor',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    user_agent TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_clients_stage ON clients(stage);
CREATE INDEX IF NOT EXISTS idx_interactions_client ON interactions(client_id);
CREATE INDEX IF NOT EXISTS idx_followups_scheduled ON followups(scheduled_at, completed);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
"""


def now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%dT%H:%M")


def today_str(offset_days: int = 0) -> str:
    return (datetime.now() + timedelta(days=offset_days)).strftime("%Y-%m-%d")


def dt_str(offset_days: int = 0, hour: int = 10, minute: int = 0) -> str:
    dt = (datetime.now() + timedelta(days=offset_days)).replace(
        hour=hour, minute=minute, second=0, microsecond=0
    )
    return dt.strftime("%Y-%m-%dT%H:%M")


@contextmanager
def get_conn(db_path: Path | str = DEFAULT_DB_PATH) -> Iterator[sqlite3.Connection]:
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path | str = DEFAULT_DB_PATH, seed_demo: bool = True) -> None:
    with get_conn(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        existing_cols = {r["name"] for r in conn.execute("PRAGMA table_info(clients)").fetchall()}
        if "consent_basis" not in existing_cols:
            conn.execute("ALTER TABLE clients ADD COLUMN consent_basis TEXT NOT NULL DEFAULT 'Contato solicitado'")
        if "opt_out" not in existing_cols:
            conn.execute("ALTER TABLE clients ADD COLUMN opt_out INTEGER NOT NULL DEFAULT 0")
        if "opt_out_at" not in existing_cols:
            conn.execute("ALTER TABLE clients ADD COLUMN opt_out_at TEXT NOT NULL DEFAULT ''")
        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (key, value),
            )
    if seed_demo:
        seed_demo_data(db_path, force=False)


def get_settings(conn: sqlite3.Connection) -> dict[str, str]:
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    result = dict(DEFAULT_SETTINGS)
    for r in rows:
        result[r["key"]] = r["value"]
    return result


def seed_demo_data(db_path: Path | str = DEFAULT_DB_PATH, force: bool = False) -> dict[str, int]:
    """Popula dados fictícios de demonstração apenas se o banco estiver vazio ou force=True."""
    counts = {"clients": 0, "templates": 0, "knowledge": 0, "sales": 0}
    with get_conn(db_path) as conn:
        existing_clients = conn.execute("SELECT COUNT(*) FROM clients").fetchone()[0]
        existing_tpl = conn.execute("SELECT COUNT(*) FROM message_templates").fetchone()[0]
        existing_kn = conn.execute("SELECT COUNT(*) FROM knowledge_entries").fetchone()[0]

        if force:
            conn.execute("DELETE FROM interactions WHERE client_id IN (SELECT id FROM clients WHERE is_demo = 1)")
            conn.execute("DELETE FROM followups WHERE client_id IN (SELECT id FROM clients WHERE is_demo = 1)")
            conn.execute("DELETE FROM proposals WHERE client_id IN (SELECT id FROM clients WHERE is_demo = 1)")
            conn.execute("DELETE FROM sales WHERE is_demo = 1")
            conn.execute("DELETE FROM clients WHERE is_demo = 1")

        should_seed_crm = force or existing_clients == 0

        if should_seed_crm:
            demo_clients = [
                ("Maria Helena (Demo)", "(11) 99999-0101", "WhatsApp", "Consignado", "Novo lead",
                 "Perfil fictício: aposentada, perguntou sobre margem disponível.", dt_str(-1, 15, 0), dt_str(0, 10, 30), "", dt_str(-1, 15, 0)),
                ("João Batista (Demo)", "(11) 99999-0102", "Indicação", "Portabilidade", "Primeiro contato",
                 "Perfil fictício: servidor estadual buscando reduzir parcela atual.", dt_str(-2, 11, 0), dt_str(0, 14, 0), "", dt_str(-2, 11, 0)),
                ("Sônia Aparecida (Demo)", "(21) 99999-0103", "Instagram", "Refinanciamento", "Em atendimento",
                 "Perfil fictício: já possui contrato antigo e avalia liberação de troco.", dt_str(-6, 16, 20), dt_str(-1, 9, 30), "", dt_str(-6, 16, 20)),
                ("Carlos Eduardo (Demo)", "(31) 99999-0104", "Carteira / Retorno", "Portabilidade", "Interessado",
                 "Perfil fictício: quer comparar redução de taxa sem aumentar prazo.", dt_str(-1, 9, 15), dt_str(1, 11, 0), "", dt_str(-1, 9, 15)),
                ("Francisca Lima (Demo)", "(85) 99999-0105", "WhatsApp", "Consignado", "Simulação realizada",
                 "Perfil fictício: enviada simulação estimativa de 72x; pediu para conversar com filha.", dt_str(-3, 14, 10), dt_str(0, 16, 0), "", dt_str(-3, 14, 10)),
                ("Roberto Nogueira (Demo)", "(41) 99999-0106", "Tráfego Pago", "Amortização", "Proposta enviada",
                 "Perfil fictício: avaliando condição entre manter parcela ou reduzir prazo.", dt_str(-2, 17, 0), dt_str(0, 11, 30), "", dt_str(-2, 17, 0)),
                ("Lúcia Ferreira (Demo)", "(51) 99999-0107", "Indicação", "Refinanciamento", "Em negociação",
                 "Perfil fictício: aguardando confirmação de preferência de prazo.", dt_str(-7, 10, 0), dt_str(-2, 15, 0), "", dt_str(-7, 10, 0)),
                ("Antônio Marcos (Demo)", "(71) 99999-0108", "Carteira / Retorno", "Consignado", "Venda concluída",
                 "Perfil fictício: operação averbada com sucesso (registro ilustrativo).", dt_str(-4, 15, 30), dt_str(25, 10, 0), "", dt_str(-4, 15, 30)),
                ("Patrícia Rocha (Demo)", "(19) 99999-0109", "Facebook", "Consórcio", "Venda concluída",
                 "Perfil fictício: cota contratada e acompanhamento pós-venda agendado.", dt_str(-12, 11, 45), dt_str(18, 10, 0), "", dt_str(-12, 11, 45)),
                ("Eduardo Campos (Demo)", "(61) 99999-0110", "WhatsApp", "Quitação", "Perdido",
                 "Perfil fictício: optou por adiar a operação para o próximo semestre.", dt_str(-10, 13, 0), "", "Decidiu adiar por motivos pessoais", dt_str(-10, 13, 0)),
            ]

            client_ids: list[int] = []
            ts = now_iso()
            for row in demo_clients:
                cur = conn.execute(
                    """
                    INSERT INTO clients (
                        name, phone, origin, product_interest, stage, notes,
                        last_contact_at, next_followup_at, loss_reason, stage_updated_at,
                        is_demo, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                    """,
                    (*row, ts, ts),
                )
                client_ids.append(int(cur.lastrowid))
            counts["clients"] = len(client_ids)

            demo_interactions = [
                (client_ids[0], "WhatsApp", "Lead entrou via anúncio solicitando informações iniciais sobre consignado.", dt_str(-1, 15, 0)),
                (client_ids[1], "Ligação", "Explicado funcionamento da portabilidade e quais dados são analisados.", dt_str(-2, 11, 0)),
                (client_ids[2], "WhatsApp", "Cliente mencionou contrato atual com parcela pesada; aguardando retorno sobre objetivo.", dt_str(-6, 16, 20)),
                (client_ids[4], "WhatsApp", "Enviada simulação comparativa de prazos (deixando claro que depende de análise formal).", dt_str(-3, 14, 10)),
                (client_ids[5], "WhatsApp", "Apresentado comparativo de proposta estimativa; cliente ficou de confirmar hoje.", dt_str(-2, 17, 0)),
                (client_ids[6], "Ligação", "Cliente comparando duas opções de prazo antes da formalização.", dt_str(-7, 10, 0)),
                (client_ids[7], "WhatsApp", "Agradecimento após conclusão e envio do checklist de acompanhamento.", dt_str(-4, 15, 30)),
            ]
            for cid, ch, summary, occ in demo_interactions:
                conn.execute(
                    "INSERT INTO interactions (client_id, channel, summary, occurred_at, created_at) VALUES (?, ?, ?, ?, ?)",
                    (cid, ch, summary, occ, ts),
                )

            demo_proposals = [
                (client_ids[4], "Simulação", "Simulação Inicial Consignado 72x (Demo)", "Consignado", "Banco Parceiro Exemplo A",
                 1200000, 1200000, 1.75, 72, 29457, 2120904, None, None, "Apresentada",
                 "Valores fictícios apenas para demonstração do histórico.", ts),
                (client_ids[5], "Proposta oficial", "Comparativo Portabilidade 48x (Demo)", "Portabilidade", "Banco Parceiro Exemplo B",
                 1850000, 1850000, 1.58, 48, 55210, 2650080, 1.66, 21.85, "Em análise",
                 "Registro demonstrativo. Não representa tabela vigente de banco.", ts),
                (client_ids[3], "Simulação", "Cenário Portabilidade Prazo Mantido (Demo)", "Portabilidade", "Banco Parceiro Exemplo A",
                 2400000, 2400000, 1.62, 60, 62803, 3768180, None, None, "Rascunho",
                 "Simulação para estudo antes da abordagem.", ts),
            ]
            for p in demo_proposals:
                conn.execute(
                    """
                    INSERT INTO proposals (
                        client_id, record_type, label, product, partner_bank,
                        requested_cents, financed_cents, monthly_rate, term_months,
                        installment_cents, total_paid_cents, cet_monthly, cet_annual,
                        status, notes, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    p,
                )

            demo_followups = [
                (client_ids[2], "Retomar atendimento com Sônia (Demo)", "Perguntar se conseguiu verificar o extrato do contrato atual.", "Retorno WhatsApp", dt_str(-1, 9, 30), "Alta", 0, ""),
                (client_ids[6], "Confirmar decisão de prazo com Lúcia (Demo)", "Tirar dúvidas finais antes da etapa de proposta formal.", "Ligação", dt_str(-2, 15, 0), "Alta", 0, ""),
                (client_ids[0], "Primeiro retorno Maria Helena (Demo)", "Entender necessidade e verificar se prefere parcela menor ou maior valor.", "Retorno WhatsApp", dt_str(0, 10, 30), "Média", 0, ""),
                (client_ids[1], "Retorno João Batista (Demo)", "Apresentar explicação clara de como funciona a portabilidade.", "Ligação", dt_str(0, 14, 0), "Média", 0, ""),
                (client_ids[4], "Retorno pós-simulação Francisca (Demo)", "Confirmar se conversou com a filha e se restou alguma dúvida.", "Retorno WhatsApp", dt_str(0, 16, 0), "Alta", 0, ""),
                (client_ids[5], "Acompanhar decisão Roberto (Demo)", "Verificar retorno sobre comparativo apresentado.", "Retorno WhatsApp", dt_str(0, 11, 30), "Média", 0, ""),
                (client_ids[3], "Enviar resumo comparativo Carlos (Demo)", "Mandar resumo por escrito com juros vs. CET explicados.", "Envio de Proposta", dt_str(1, 11, 0), "Baixa", 0, ""),
                (client_ids[7], "Checklist pós-venda Antônio (Demo)", "Confirmar se o crédito caiu conforme combinado.", "Pós-venda", dt_str(-3, 14, 0), "Baixa", 1, dt_str(-3, 14, 15)),
            ]
            for f in demo_followups:
                conn.execute(
                    """
                    INSERT INTO followups (
                        client_id, title, description, activity_type, scheduled_at,
                        priority, completed, completed_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (*f, ts),
                )

            demo_sales = [
                (client_ids[7], "Antônio Marcos (Demo)", "Consignado", "Banco Parceiro Exemplo A", 1800000, today_str(-4), 2.5, 45000, 0, "Prevista", "", "Venda fictícia para demonstração de metas e comissões.", ts),
                (client_ids[8], "Patrícia Rocha (Demo)", "Consórcio", "Administradora Exemplo C", 3500000, today_str(-12), 1.8, 63000, 63000, "Recebida", today_str(-5), "Venda fictícia do mês atual.", ts),
                (None, "Cliente Exemplo Anterior 1 (Demo)", "Portabilidade", "Banco Parceiro Exemplo B", 2200000, today_str(-35), 2.0, 44000, 44000, "Recebida", today_str(-20), "Histórico fictício do mês anterior.", ts),
                (None, "Cliente Exemplo Anterior 2 (Demo)", "Refinanciamento", "Banco Parceiro Exemplo A", 1450000, today_str(-65), 2.2, 31900, 31900, "Recebida", today_str(-50), "Histórico fictício de 2 meses atrás.", ts),
            ]
            for s in demo_sales:
                conn.execute(
                    """
                    INSERT INTO sales (
                        client_id, client_name, product, partner_bank, operation_cents,
                        sale_date, commission_rate, expected_commission_cents,
                        received_commission_cents, commission_status, received_date,
                        notes, is_demo, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                    """,
                    s,
                )
            counts["sales"] = len(demo_sales)

        if force or existing_tpl == 0:
            if force:
                conn.execute("DELETE FROM message_templates")
            ts = now_iso()
            templates = [
                ("Primeiro contato", "Abertura humana após solicitação", "Direto",
                 "Olá, {{nome}}, tudo bem? Aqui é {{consultor}}. Vi seu contato sobre {{produto}} e te chamei para entender o que você precisa e ver a melhor opção sem compromisso. Como prefere conversar?"),
                ("Primeiro contato", "Primeiro contato por indicação", "Acolhedor",
                 "Oi, {{nome}}! Tudo certo? Aqui é {{consultor}}. {{detalhe}} Me avisa quando tiver um tempinho rápido para entendermos sua necessidade com tranquilidade."),
                ("Apresentação profissional", "Apresentação objetiva da consultoria", "Consultivo",
                 "{{nome}}, só para me apresentar melhor: trabalho com análise transparente de soluções como consignado, portabilidade e refinanciamento entre bancos parceiros, explicando parcela, prazo e custo total antes de qualquer decisão."),
                ("Apresentação profissional", "Diferencial de atendimento claro", "Direto",
                 "Nosso papel aqui é comparar cenários com você em linguagem simples, sem letra miúda. Só avançamos se a condição fizer sentido real para o seu orçamento, {{nome}}."),
                ("Oferta de consignado", "Qualificação para consignado", "Consultivo",
                 "{{nome}}, para avaliar um consignado de forma responsável, me conta rapidinho: você busca priorizar uma parcela menor no mês ou precisa de um valor específico liberado? Assim já filtro o cenário ideal para você."),
                ("Oferta de consignado", "Retorno sobre possibilidade de contratação", "Direto",
                 "Oi, {{nome}}. Conforme conversamos sobre {{produto}}, o próximo passo é confirmar seu vínculo/convênio e seu objetivo de parcela para montar uma simulação clara para você avaliar."),
                ("Portabilidade", "Explicação simples de portabilidade", "Consultivo",
                 "{{nome}}, na portabilidade a ideia é trazer um contrato que você já paga para uma instituição com taxa menor, buscando reduzir o valor da parcela ou o custo total, mantendo transparência sobre o prazo restante."),
                ("Portabilidade", "Pedido de dados básicos para comparar", "Direto",
                 "Para ver se a portabilidade compensa mesmo no seu caso, {{nome}}, precisamos olhar três pontos do contrato atual: valor da parcela, quantas faltam e o saldo devedor aproximado. Você tem essas informações à mão?"),
                ("Refinanciamento", "Apresentação de refinanciamento consciente", "Consultivo",
                 "{{nome}}, o refinanciamento reorganiza um contrato que você já possui no mesmo banco para liberar um valor extra ou ajustar a parcela. O importante é sempre comparar o novo prazo e o CET antes de decidir."),
                ("Refinanciamento", "Avaliação custo vs. necessidade", "Acolhedor",
                 "Oi, {{nome}}! Antes de simularmos o refinanciamento, quero confirmar se a sua prioridade hoje é aliviar o orçamento mensal ou levantar um recurso específico. Assim evito te apresentar algo fora do que você precisa."),
                ("Recuperação de clientes", "Retomada leve após pausa", "Acolhedor",
                 "Oi, {{nome}}, tudo bem? Faz uns dias que conversamos sobre {{produto}} e não quis ficar insistindo. Ainda faz sentido avaliarmos aquela condição ou mudou alguma coisa por aí?"),
                ("Recuperação de clientes", "Reabertura com utilidade", "Consultivo",
                 "{{nome}}, passando só para saber como ficou sua programação em relação a {{produto}}. Se ainda estiver comparando opções e quiser tirar alguma dúvida técnica sobre parcela ou CET, fico à disposição."),
                ("Follow-up", "Follow-up de simulação enviada", "Direto",
                 "Oi, {{nome}}, conseguiu dar uma olhada na simulação que te enviei? Se quiser, te explico ponto a ponto por áudio ou texto para ficar bem claro."),
                ("Follow-up", "Confirmação de retorno combinado", "Consultivo",
                 "Olá, {{nome}}! Como combinamos de conversar hoje sobre {{produto}}, estou passando por aqui. Prefere falar agora ou em outro horário mais tranquilo?"),
                ("Objeções", "Resposta a 'vou pensar / falar com a família'", "Acolhedor",
                 "Faz todo sentido conversar com calma antes, {{nome}}. Crédito é decisão séria. Se ajudar, te mando um resumo simples com valor da parcela, prazo e custo total para vocês analisarem juntos, sem pressa."),
                ("Objeções", "Resposta a 'a taxa parece alta'", "Consultivo",
                 "Entendo sua preocupação, {{nome}}. O mais importante não é só olhar a parcela isolada, mas o Custo Efetivo Total (CET) e o prazo. Posso abrir os números com você para vermos se realmente compensa no seu caso."),
                ("Objeções", "Resposta a receio de golpe / segurança", "Consultivo",
                 "Você está certíssimo em ter cuidado, {{nome}}. Nunca pedimos pagamento antecipado, depósito prévio ou senha pessoal para liberar crédito. Qualquer dúvida, você confere tudo antes de assinar."),
                ("Envio de propostas", "Envio organizado de simulação/proposta", "Consultivo",
                 "{{nome}}, preparei o resumo do cenário de {{produto}} para você avaliar com calma:\n• Valor de referência: {{detalhe}}\nLembrando que esta é uma simulação estimativa para análise — a contratação só acontece após sua confirmação e aprovação formal."),
                ("Envio de propostas", "Explicação de diferença entre Juros e CET", "Consultivo",
                 "Só um ponto importante na proposta que te mandei, {{nome}}: a taxa nominal mostra os juros da operação, enquanto o CET inclui todos os encargos envolvidos. Sempre gosto de deixar os dois claros para você decidir com segurança."),
                ("Fechamento", "Confirmação respeitosa para avançar", "Direto",
                 "{{nome}}, se as condições estiverem claras e confortáveis no seu orçamento, o próximo passo é conferir a documentação básica e seguir com a formalização. Quer que eu te envie a lista certinha?"),
                ("Pós-venda", "Acompanhamento após conclusão", "Acolhedor",
                 "Oi, {{nome}}, tudo bem? Passando para confirmar se deu tudo certo com a conclusão do seu {{produto}} e agradecer pela confiança no meu trabalho. Qualquer dúvida no dia a dia, pode contar comigo."),
                ("Pós-venda", "Pedido natural de indicação (após boa experiência)", "Acolhedor",
                 "Fico muito feliz que tenha dado tudo certo, {{nome}}! Se algum familiar ou amigo precisar de orientação transparente sobre consignado ou portabilidade, pode passar meu contato. Um abraço!"),
            ]
            for cat, title, tone, body in templates:
                conn.execute(
                    """
                    INSERT INTO message_templates (category, title, tone, content, is_favorite, usage_count, created_at, updated_at)
                    VALUES (?, ?, ?, ?, 0, 0, ?, ?)
                    """,
                    (cat, title, tone, body, ts, ts),
                )
            counts["templates"] = len(templates)

        if force or existing_kn == 0:
            if force:
                conn.execute("DELETE FROM knowledge_entries")
            ts = now_iso()
            entries = [
                (
                    "Consignado",
                    "Empréstimo Consignado — Visão Geral e Cuidados",
                    "Conceito Geral",
                    "Crédito com desconto das parcelas diretamente em folha de pagamento ou benefício.",
                    """O QUE É: Modalidade de empréstimo em que as parcelas são descontadas diretamente do salário, provento ou benefício, reduzindo o risco de inadimplência e, em geral, resultando em juros menores que o crédito pessoal comum.

COMO FUNCIONA: O valor máximo da parcela depende da margem consignável disponível no convênio do cliente e das regras vigentes do órgão pagador.

QUEM PODE CONTRATAR / REQUISITOS: [Aguardando preenchimento oficial da empresa — listar convênios ativos: INSS, SIAPE, Estaduais, Municipais, Forças Armadas, CLT etc.]

TAXAS, PRAZOS E BANCOS: [Aguardando preenchimento oficial da empresa — inserir tabelas vigentes dos bancos parceiros].

DIFERENÇAS: Ao contrário do crédito pessoal comum, há averbação em folha; diferente da portabilidade, gera uma nova operação sobre margem livre.

CUIDADOS NA CONTRATAÇÃO: Conferir sempre o CET (não apenas a taxa de juros), verificar comprometimento de renda do cliente e jamais cobrar valores antecipados.""",
                    "Convênios ativos, prazos máximos vigentes por convênio, faixas de idade e tabelas oficiais."
                ),
                (
                    "Portabilidade",
                    "Portabilidade de Crédito — Regras e Análise de Vantagem",
                    "Conceito Geral",
                    "Transferência de dívida de um banco para outro buscando melhores condições.",
                    """O QUE É: Direito do cliente de transferir um contrato de empréstimo ativo de uma instituição financeira para outra que ofereça condições mais favoráveis (regulada pelo Banco Central).

COMO FUNCIONA: O novo banco quita o saldo devedor diretamente junto ao banco original e passa a cobrar as novas parcelas.

QUANDO VALE A PENA: Quando reduz a taxa de juros/CET e gera economia real no saldo restante, sem alongar o prazo de forma prejudicial apenas para mascarar a parcela.

REGRAS ESPECÍFICAS DOS PARCEIROS: [Aguardando preenchimento oficial da empresa — parcela mínima paga, bancos que aceitam ou restringem portabilidade, opção de portabilidade com troco/refinanciamento].

CUIDADOS: Sempre comparar o total restante do contrato atual (parcela × prazo restante) contra o total da nova proposta e checar o CET.""",
                    "Quantidade mínima de parcelas pagas exigida por banco parceiro e regras de troco."
                ),
                (
                    "Refinanciamento",
                    "Refinanciamento (Renovação no Mesmo Banco)",
                    "Conceito Geral",
                    "Renegociação de contrato ativo na mesma instituição com possível liberação de troco.",
                    """O QUE É: Operação feita dentro do mesmo banco em que o cliente já possui contrato ativo, quitando o contrato anterior para abrir um novo (geralmente retomando o prazo e liberando diferença líquida — 'troco').

DIFERENÇA DA PORTABILIDADE: Na portabilidade muda-se de instituição financeira; no refinanciamento permanece-se no mesmo banco credor.

CUIDADOS: Avaliar se o valor líquido liberado justifica o novo prazo total e os juros acumulados até o fim do contrato.

REGRAS OPERACIONAIS: [Aguardando preenchimento oficial da empresa — percentual mínimo quitado exigido por banco parceiro].""",
                    "Percentual mínimo de quitação por banco e faixas de troco mínimo."
                ),
                (
                    "Amortização",
                    "Amortização de Contratos — Redução de Prazo vs. Parcela",
                    "Conceito Geral",
                    "Pagamento antecipado de parte do saldo devedor para abater juros futuros.",
                    """O QUE É: Pagamento extraordinário (parcial) feito diretamente sobre o saldo devedor de um contrato, com abatimento proporcional dos juros futuros conforme legislação consumerista.

COMO PODE SER FEITA:
1. Redução de prazo: mantém valor aproximado da parcela e termina o contrato antes (tende a gerar maior economia total de juros).
2. Redução do valor da parcela: mantém o prazo restante e alivia o orçamento mensal.

PROCEDIMENTO INTERNO: [Aguardando preenchimento oficial da empresa — definir se há atuação consultiva na solicitação de boleto de amortização ou apenas orientação ao cliente].""",
                    "Fluxo de atendimento e orientação oficial para solicitação de amortização junto aos bancos."
                ),
                (
                    "Quitação",
                    "Quitação Antecipada de Contratos",
                    "Conceito Geral",
                    "Liquidação integral do saldo devedor com desconto proporcional de juros.",
                    """O QUE É: Pagamento total antecipado do saldo devedor de um contrato, encerrando a dívida e liberando a margem consignável correspondente após a baixa pelo banco.

DIREITO DO CLIENTE: O cálculo de quitação deve considerar a redução proporcional dos juros vincendos (Código de Defesa do Consumidor e normas do Banco Central).

PONTOS DE ATENÇÃO: Prazo para emissão do boleto de quitação e prazo de desaverbação/atualização da margem no órgão pagador.

PROCEDIMENTOS INTERNOS: [Aguardando preenchimento oficial da empresa].""",
                    "Prazos médios de baixa de margem e procedimentos de conferência de boleto oficial."
                ),
                (
                    "Bancos parceiros",
                    "Bancos Parceiros e Produtos Disponíveis",
                    "Aguardando Preenchimento",
                    "Espaço reservado para cadastrar apenas instituições parceiras confirmadas.",
                    """IMPORTANTE: Nenhuma condição bancária deve ser presumida ou inventada.

CADASTRO PENDENTE DE CONFIRMAÇÃO OFICIAL:
- Lista de bancos parceiros homologados: [Aguardando preenchimento oficial]
- Convênios atendidos por banco: [Aguardando preenchimento oficial]
- Produtos habilitados (Consignado / Portabilidade / Refin / Consórcio / Seguros): [Aguardando preenchimento oficial]
- Regras de comissão e esteira operacional: [Aguardando preenchimento oficial]

Dica: Edite este registro ou crie uma ficha por banco conforme receber as tabelas oficiais.""",
                    "Lista completa de bancos parceiros, convênios aceitos, restrições etárias e tabelas vigentes."
                ),
                (
                    "Regras comerciais",
                    "Regras Comerciais, Ética e Boas Práticas",
                    "Aguardando Preenchimento",
                    "Diretrizes de conduta comercial e limites operacionais da consultoria.",
                    """PRINCÍPIOS INEGOCIÁVEIS:
- Não prometer aprovação bancária garantida antes da análise e averbação.
- Diferenciar claramente simulação estimativa, proposta formal e contrato aprovado.
- Explicar taxa nominal de juros e CET sem confundir os conceitos.
- Respeitar LGPD e consentimento de contato.

REGRAS INTERNAS DA EMPRESA:
- Horários de atuação / SLA de retorno: [Aguardando preenchimento oficial]
- Política de descontos/alçadas/comissões: [Aguardando preenchimento oficial]
- Regras para consórcios e seguros vinculados: [Aguardando preenchimento oficial]""",
                    "Política comercial interna, SLAs de atendimento e regras de comissionamento."
                ),
                (
                    "Documentos necessários",
                    "Checklist de Documentação por Modalidade",
                    "Aguardando Preenchimento",
                    "Relação oficial de documentos exigidos conforme convênio e banco.",
                    """OBSERVAÇÃO DE SEGURANÇA (LGPD): Solicite documentos somente no momento adequado da formalização e pelos canais oficiais autorizados pela empresa. Nunca armazene fotos de documentos ou senhas neste sistema local.

LISTA PARA PREENCHIMENTO OFICIAL:
- Empréstimo Consignado (INSS / Servidor / Outros): [Aguardando preenchimento oficial]
- Portabilidade / Refinanciamento: [Aguardando preenchimento oficial]
- Consórcios e Seguros: [Aguardando preenchimento oficial]""",
                    "Checklist documental oficial separado por convênio e produto."
                ),
                (
                    "Procedimentos internos",
                    "Fluxo Interno de Atendimento e Esteira",
                    "Aguardando Preenchimento",
                    "Passo a passo operacional da empresa do lead à averbação.",
                    """ETAPAS DO FUNIL COMERCIAL LOCAL:
Novo lead -> Primeiro contato -> Em atendimento -> Interessado -> Simulação realizada -> Proposta enviada -> Em negociação -> Venda concluída / Perdido.

ESTEIRA INTERNA DA EMPRESA (PREENCHER CONFORME TREINAMENTO):
- Sistema oficial de digitação de propostas: [Aguardando preenchimento oficial]
- Canal de suporte mesa/backoffice: [Aguardando preenchimento oficial]
- Fluxo de conferência de formalização digital (biometria/link): [Aguardando preenchimento oficial]
- Acompanhamento de pendências e pagamento: [Aguardando preenchimento oficial]""",
                    "Links/canais internos autorizados, contatos de suporte e fluxo de digitação."
                ),
            ]
            for cat, title, status, summary, content, pending in entries:
                conn.execute(
                    """
                    INSERT INTO knowledge_entries (category, title, verification_status, summary, content, pending_fields, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (cat, title, status, summary, content, pending, ts),
                )
            counts["knowledge"] = len(entries)

    return counts


def clear_demo_data(db_path: Path | str = DEFAULT_DB_PATH) -> dict[str, int]:
    """Remove registros fictícios marcados com is_demo = 1 preservando modelos e conhecimento."""
    with get_conn(db_path) as conn:
        c_sales = conn.execute("DELETE FROM sales WHERE is_demo = 1").rowcount
        c_fu = conn.execute(
            "DELETE FROM followups WHERE client_id IN (SELECT id FROM clients WHERE is_demo = 1)"
        ).rowcount
        c_prop = conn.execute(
            "DELETE FROM proposals WHERE client_id IN (SELECT id FROM clients WHERE is_demo = 1)"
        ).rowcount
        c_int = conn.execute(
            "DELETE FROM interactions WHERE client_id IN (SELECT id FROM clients WHERE is_demo = 1)"
        ).rowcount
        c_cli = conn.execute("DELETE FROM clients WHERE is_demo = 1").rowcount
    return {
        "clients_removed": c_cli,
        "sales_removed": c_sales,
        "followups_removed": c_fu,
        "proposals_removed": c_prop,
        "interactions_removed": c_int,
    }


def export_backup_json(db_path: Path | str = DEFAULT_DB_PATH) -> dict[str, Any]:
    tables = [
        "clients",
        "interactions",
        "proposals",
        "followups",
        "sales",
        "message_templates",
        "knowledge_entries",
        "settings",
    ]
    payload: dict[str, Any] = {
        "app": "NEXO — Backup Completo",
        "exported_at": now_iso(),
        "tables": {},
    }
    with get_conn(db_path) as conn:
        for table in tables:
            rows = conn.execute(f"SELECT * FROM {table}").fetchall()
            payload["tables"][table] = [dict(r) for r in rows]
    return payload


def import_backup_json(db_path: Path | str = DEFAULT_DB_PATH, payload: dict[str, Any] | None = None) -> dict[str, int]:
    if not isinstance(payload, dict) or "tables" not in payload or not isinstance(payload["tables"], dict):
        raise ValueError("Arquivo de backup inválido: campo 'tables' ausente.")

    tables_data = payload["tables"]
    ordered_tables = [
        "clients",
        "interactions",
        "proposals",
        "followups",
        "sales",
        "message_templates",
        "knowledge_entries",
        "settings",
    ]
    imported_counts: dict[str, int] = {}

    with get_conn(db_path) as conn:
        # Limpa em ordem segura respeitando FKs
        for t in ["interactions", "proposals", "followups", "sales", "clients", "message_templates", "knowledge_entries", "settings"]:
            conn.execute(f"DELETE FROM {t}")

        for table in ordered_tables:
            rows = tables_data.get(table, [])
            if not isinstance(rows, list):
                raise ValueError(f"Tabela inválida no backup: {table}")
            if not rows:
                imported_counts[table] = 0
                continue
            cols_info = conn.execute(f"PRAGMA table_info({table})").fetchall()
            valid_cols = [c["name"] for c in cols_info]
            inserted = 0
            for row in rows:
                if not isinstance(row, dict):
                    continue
                cols = [c for c in valid_cols if c in row]
                if not cols:
                    continue
                placeholders = ", ".join(["?"] * len(cols))
                col_list = ", ".join(cols)
                values = [row[c] for c in cols]
                conn.execute(f"INSERT INTO {table} ({col_list}) VALUES ({placeholders})", values)
                inserted += 1
            imported_counts[table] = inserted

        for key, value in DEFAULT_SETTINGS.items():
            conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (key, value))

    return imported_counts

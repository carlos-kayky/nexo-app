-- NEXO — Schema PostgreSQL + Row Level Security (Supabase)
-- Regras de privacidade (LGPD): sem colunas para CPF, RG, senhas bancárias ou cartões.

CREATE TABLE IF NOT EXISTS public.clients (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    name text NOT NULL,
    phone text NOT NULL DEFAULT '',
    origin text NOT NULL DEFAULT 'WhatsApp',
    product_interest text NOT NULL DEFAULT 'Consignado',
    stage text NOT NULL DEFAULT 'Novo lead',
    notes text NOT NULL DEFAULT '',
    last_contact_at text NOT NULL DEFAULT '',
    next_followup_at text NOT NULL DEFAULT '',
    loss_reason text NOT NULL DEFAULT '',
    stage_updated_at text NOT NULL,
    is_demo boolean NOT NULL DEFAULT false,
    created_at text NOT NULL,
    updated_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.interactions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    client_id bigint NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
    channel text NOT NULL DEFAULT 'WhatsApp',
    summary text NOT NULL,
    occurred_at text NOT NULL,
    created_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.proposals (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    client_id bigint REFERENCES public.clients(id) ON DELETE SET NULL,
    record_type text NOT NULL DEFAULT 'Simulação',
    label text NOT NULL DEFAULT '',
    product text NOT NULL DEFAULT 'Consignado',
    partner_bank text NOT NULL DEFAULT '',
    requested_cents bigint NOT NULL DEFAULT 0,
    financed_cents bigint NOT NULL DEFAULT 0,
    monthly_rate double precision NOT NULL DEFAULT 0,
    term_months integer NOT NULL DEFAULT 1,
    installment_cents bigint NOT NULL DEFAULT 0,
    total_paid_cents bigint NOT NULL DEFAULT 0,
    cet_monthly double precision,
    cet_annual double precision,
    status text NOT NULL DEFAULT 'Rascunho',
    notes text NOT NULL DEFAULT '',
    created_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.followups (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    client_id bigint REFERENCES public.clients(id) ON DELETE SET NULL,
    title text NOT NULL,
    description text NOT NULL DEFAULT '',
    activity_type text NOT NULL DEFAULT 'Retorno WhatsApp',
    scheduled_at text NOT NULL,
    priority text NOT NULL DEFAULT 'Média',
    completed boolean NOT NULL DEFAULT false,
    completed_at text NOT NULL DEFAULT '',
    created_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.sales (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    client_id bigint REFERENCES public.clients(id) ON DELETE SET NULL,
    client_name text NOT NULL,
    product text NOT NULL,
    partner_bank text NOT NULL DEFAULT '',
    operation_cents bigint NOT NULL DEFAULT 0,
    sale_date text NOT NULL,
    commission_rate double precision NOT NULL DEFAULT 0,
    expected_commission_cents bigint NOT NULL DEFAULT 0,
    received_commission_cents bigint NOT NULL DEFAULT 0,
    commission_status text NOT NULL DEFAULT 'Prevista',
    received_date text NOT NULL DEFAULT '',
    notes text NOT NULL DEFAULT '',
    is_demo boolean NOT NULL DEFAULT false,
    created_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.message_templates (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    category text NOT NULL,
    title text NOT NULL,
    tone text NOT NULL DEFAULT 'Consultivo',
    content text NOT NULL,
    is_favorite boolean NOT NULL DEFAULT false,
    usage_count integer NOT NULL DEFAULT 0,
    created_at text NOT NULL,
    updated_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.knowledge_entries (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    category text NOT NULL,
    title text NOT NULL,
    verification_status text NOT NULL DEFAULT 'Conceito Geral',
    summary text NOT NULL DEFAULT '',
    content text NOT NULL,
    pending_fields text NOT NULL DEFAULT '',
    updated_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_settings (
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    key text NOT NULL,
    value text NOT NULL,
    PRIMARY KEY (user_id, key)
);

-- Índices para performance das políticas RLS e consultas frequentes
CREATE INDEX IF NOT EXISTS idx_clients_user_stage ON public.clients (user_id, stage);
CREATE INDEX IF NOT EXISTS idx_interactions_user_client ON public.interactions (user_id, client_id);
CREATE INDEX IF NOT EXISTS idx_interactions_client_id ON public.interactions (client_id);
CREATE INDEX IF NOT EXISTS idx_proposals_user_client ON public.proposals (user_id, client_id);
CREATE INDEX IF NOT EXISTS idx_proposals_client_id ON public.proposals (client_id);
CREATE INDEX IF NOT EXISTS idx_followups_user_sched ON public.followups (user_id, completed, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_followups_client_id ON public.followups (client_id);
CREATE INDEX IF NOT EXISTS idx_sales_user_date ON public.sales (user_id, sale_date);
CREATE INDEX IF NOT EXISTS idx_sales_client_id ON public.sales (client_id);
CREATE INDEX IF NOT EXISTS idx_templates_user_cat ON public.message_templates (user_id, category);
CREATE INDEX IF NOT EXISTS idx_knowledge_user_cat ON public.knowledge_entries (user_id, category);

-- Permissões mínimas: nenhum acesso para anon/public, acesso controlado por RLS para authenticated
REVOKE ALL ON public.clients, public.interactions, public.proposals, public.followups, public.sales, public.message_templates, public.knowledge_entries, public.user_settings FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clients, public.interactions, public.proposals, public.followups, public.sales, public.message_templates, public.knowledge_entries, public.user_settings TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- Habilitar RLS e criar políticas por operação com (select auth.uid()) = user_id
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'clients', 'interactions', 'proposals', 'followups',
        'sales', 'message_templates', 'knowledge_entries', 'user_settings'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_select_own', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_insert_own', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_update_own', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_delete_own', tbl);

        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id)',
            tbl || '_select_own', tbl
        );
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id)',
            tbl || '_insert_own', tbl
        );
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id)',
            tbl || '_update_own', tbl
        );
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id)',
            tbl || '_delete_own', tbl
        );
    END LOOP;
END $$;

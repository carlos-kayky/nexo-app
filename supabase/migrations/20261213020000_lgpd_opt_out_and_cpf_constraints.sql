-- LGPD: base legal de contato, opt-out ("Não contatar") e trava de CPF no banco

ALTER TABLE public.clients
    ADD COLUMN IF NOT EXISTS consent_basis text NOT NULL DEFAULT 'Contato solicitado',
    ADD COLUMN IF NOT EXISTS opt_out boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS opt_out_at text NOT NULL DEFAULT '';

ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS chk_clients_no_cpf;
ALTER TABLE public.clients ADD CONSTRAINT chk_clients_no_cpf CHECK (
    name !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
    AND notes !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
    AND loss_reason !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
);

ALTER TABLE public.interactions DROP CONSTRAINT IF EXISTS chk_interactions_no_cpf;
ALTER TABLE public.interactions ADD CONSTRAINT chk_interactions_no_cpf CHECK (
    summary !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
);

ALTER TABLE public.proposals DROP CONSTRAINT IF EXISTS chk_proposals_no_cpf;
ALTER TABLE public.proposals ADD CONSTRAINT chk_proposals_no_cpf CHECK (
    label !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
    AND notes !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
);

ALTER TABLE public.followups DROP CONSTRAINT IF EXISTS chk_followups_no_cpf;
ALTER TABLE public.followups ADD CONSTRAINT chk_followups_no_cpf CHECK (
    title !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
    AND description !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
);

ALTER TABLE public.sales DROP CONSTRAINT IF EXISTS chk_sales_no_cpf;
ALTER TABLE public.sales ADD CONSTRAINT chk_sales_no_cpf CHECK (
    client_name !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
    AND notes !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
);

ALTER TABLE public.message_templates DROP CONSTRAINT IF EXISTS chk_templates_no_cpf;
ALTER TABLE public.message_templates ADD CONSTRAINT chk_templates_no_cpf CHECK (
    title !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
    AND content !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
);

ALTER TABLE public.knowledge_entries DROP CONSTRAINT IF EXISTS chk_knowledge_no_cpf;
ALTER TABLE public.knowledge_entries ADD CONSTRAINT chk_knowledge_no_cpf CHECK (
    title !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
    AND summary !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
    AND content !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
    AND pending_fields !~ '(^|[^0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}([^0-9]|$)'
);

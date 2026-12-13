-- Reforço de privilégios mínimos e isolamento cross-tenant de client_id via RLS

REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.clients, public.interactions, public.proposals, public.followups, public.sales, public.message_templates, public.knowledge_entries, public.user_settings FROM authenticated;

DROP POLICY IF EXISTS interactions_insert_own ON public.interactions;
DROP POLICY IF EXISTS interactions_update_own ON public.interactions;

CREATE POLICY interactions_insert_own ON public.interactions
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.clients c
            WHERE c.id = client_id AND c.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY interactions_update_own ON public.interactions
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.clients c
            WHERE c.id = client_id AND c.user_id = (SELECT auth.uid())
        )
    );

DROP POLICY IF EXISTS proposals_insert_own ON public.proposals;
DROP POLICY IF EXISTS proposals_update_own ON public.proposals;

CREATE POLICY proposals_insert_own ON public.proposals
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            client_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.clients c
                WHERE c.id = client_id AND c.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY proposals_update_own ON public.proposals
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            client_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.clients c
                WHERE c.id = client_id AND c.user_id = (SELECT auth.uid())
            )
        )
    );

DROP POLICY IF EXISTS followups_insert_own ON public.followups;
DROP POLICY IF EXISTS followups_update_own ON public.followups;

CREATE POLICY followups_insert_own ON public.followups
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            client_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.clients c
                WHERE c.id = client_id AND c.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY followups_update_own ON public.followups
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            client_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.clients c
                WHERE c.id = client_id AND c.user_id = (SELECT auth.uid())
            )
        )
    );

DROP POLICY IF EXISTS sales_insert_own ON public.sales;
DROP POLICY IF EXISTS sales_update_own ON public.sales;

CREATE POLICY sales_insert_own ON public.sales
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            client_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.clients c
                WHERE c.id = client_id AND c.user_id = (SELECT auth.uid())
            )
        )
    );

CREATE POLICY sales_update_own ON public.sales
    FOR UPDATE TO authenticated
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK (
        (SELECT auth.uid()) = user_id
        AND (
            client_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.clients c
                WHERE c.id = client_id AND c.user_id = (SELECT auth.uid())
            )
        )
    );

-- ─────────────────────────────────────────────────────────────
-- UCXP MESSENGER — LEAST-PRIVILEGE ROW LEVEL SECURITY
--
-- Scope
--   • RLS is enabled on EVERY table in the public schema, including
--     the new teams tables. No policy = no access (deny by default).
--   • Consumer tables (User, Session, Conversation, Message, …) stay
--     DENY-ALL for `anon` / `authenticated`: this deployment's
--     authentication is the app's own scrypt + Prisma session layer,
--     which PostgREST/GoTrue cannot mint. Granting anything there
--     would be a false claim of security, so the server (table owner,
--     RLS-bypassing) remains the only access path.
--   • Team tables get explicit auth.uid()-driven policies: a linked
--     Supabase-Auth principal can read only its own team, only its
--     own conversations/messages, can post only as itself, and only
--     the single MANAGER can mutate team governance — and even then
--     only through SECURITY DEFINER RPCs that re-check the caller.
--
-- Requires: roles `anon` / `authenticated` and `auth.uid()`
-- (native on Supabase; run scripts/local-supabase-shim.sql on a
-- plain PostgreSQL instance first).
-- ─────────────────────────────────────────────────────────────

-- ── 1. Caller identity, independent of where auth.uid() lives ──
CREATE OR REPLACE FUNCTION public.ucxp_auth_uid() RETURNS uuid
LANGUAGE plpgsql STABLE
AS $$
BEGIN
  IF to_regprocedure('auth.uid()') IS NOT NULL THEN
    RETURN auth.uid();
  END IF;
  RETURN coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid;
END
$$;

-- ── 2. Membership helpers (SECURITY DEFINER: they must see the
--       roster regardless of the caller's own column grants, and must
--       never recurse into the policies that call them) ──
CREATE OR REPLACE FUNCTION public.ucxp_team_member_id() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT m."id"
  FROM public."TeamMember" m
  WHERE m."authUid" IS NOT NULL
    AND m."authUid" = public.ucxp_auth_uid()::text
    AND m."status" = 'ACTIVE'
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.ucxp_is_team_member(p_team_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."TeamMember" m
    WHERE m."teamId" = p_team_id
      AND m."authUid" IS NOT NULL
      AND m."authUid" = public.ucxp_auth_uid()::text
      AND m."status" = 'ACTIVE'
  )
$$;

CREATE OR REPLACE FUNCTION public.ucxp_is_team_manager(p_team_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."TeamMember" m
    WHERE m."teamId" = p_team_id
      AND m."authUid" IS NOT NULL
      AND m."authUid" = public.ucxp_auth_uid()::text
      AND m."role" = 'MANAGER'
      AND m."status" = 'ACTIVE'
  )
$$;

CREATE OR REPLACE FUNCTION public.ucxp_conversation_team(p_conversation_id text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT c."teamId" FROM public."TeamConversation" c WHERE c."id" = p_conversation_id
$$;

CREATE OR REPLACE FUNCTION public.ucxp_is_conversation_member(p_conversation_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."TeamConversationMember" cm
    JOIN public."TeamMember" m ON m."id" = cm."memberId"
    WHERE cm."conversationId" = p_conversation_id
      AND m."authUid" IS NOT NULL
      AND m."authUid" = public.ucxp_auth_uid()::text
      AND m."status" = 'ACTIVE'
  )
$$;

REVOKE ALL ON FUNCTION public.ucxp_auth_uid() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ucxp_team_member_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ucxp_is_team_member(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ucxp_is_team_manager(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ucxp_conversation_team(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ucxp_is_conversation_member(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ucxp_auth_uid() TO authenticated;
GRANT EXECUTE ON FUNCTION public.ucxp_team_member_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.ucxp_is_team_member(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ucxp_is_team_manager(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ucxp_conversation_team(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ucxp_is_conversation_member(text) TO authenticated;

-- ── 3. Single-manager invariant (structural, not only policy) ──
-- At most one MANAGER row per team: a concurrent double-promotion
-- cannot produce two managers.
CREATE UNIQUE INDEX IF NOT EXISTS "TeamMember_single_manager_per_team"
  ON public."TeamMember" ("teamId") WHERE "role" = 'MANAGER';

-- At least one: the last manager cannot be deleted, demoted, suspended
-- or deactivated, unless an ownership transfer is in flight (the RPC
-- sets ucxp.manager_transfer='on' for its own transaction) or the whole
-- team is being deleted (parent row already gone).
CREATE OR REPLACE FUNCTION public.ucxp_guard_last_manager() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD."role" <> 'MANAGER' THEN
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF current_setting('ucxp.manager_transfer', true) = 'on' THEN
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public."Team" t WHERE t."id" = OLD."teamId") THEN
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'team % would lose its only manager', OLD."teamId"
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."role" <> 'MANAGER' OR NEW."status" <> 'ACTIVE' THEN
    RAISE EXCEPTION 'the team manager cannot be demoted or deactivated without a transfer'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS "TeamMember_guard_last_manager" ON public."TeamMember";
CREATE TRIGGER "TeamMember_guard_last_manager"
  BEFORE DELETE OR UPDATE OF "role", "status" ON public."TeamMember"
  FOR EACH ROW EXECUTE FUNCTION public.ucxp_guard_last_manager();

-- ── 4. Enable RLS on every table in public ──
DO $$
DECLARE
    tbl text;
BEGIN
    FOR tbl IN
        SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    END LOOP;
END
$$;

-- Consumer tables keep an explicit deny-all policy for client roles
-- (idempotent with 20261220173500; the team tables get real policies).
DO $$
DECLARE
    tbl text;
BEGIN
    FOR tbl IN
        SELECT c.relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
          AND c.relname NOT IN (
            '_prisma_migrations',
            'Profile', 'Team', 'TeamMember', 'TeamConversation',
            'TeamConversationMember', 'TeamMessage', 'TeamAudit', 'TeamSession'
          )
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = tbl
              AND policyname = 'backend_only_deny_client'
        ) THEN
            EXECUTE format(
                'CREATE POLICY "backend_only_deny_client" ON public.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)',
                tbl
            );
        END IF;
    END LOOP;
END
$$;

-- ── 5. Profile — a Supabase-Auth principal sees/updates only itself ──
DROP POLICY IF EXISTS "profile_select_own" ON public."Profile";
CREATE POLICY "profile_select_own" ON public."Profile"
  FOR SELECT TO authenticated
  USING ("authUid" IS NOT NULL AND "authUid" = public.ucxp_auth_uid()::text);

DROP POLICY IF EXISTS "profile_update_own" ON public."Profile";
CREATE POLICY "profile_update_own" ON public."Profile"
  FOR UPDATE TO authenticated
  USING ("authUid" IS NOT NULL AND "authUid" = public.ucxp_auth_uid()::text)
  WITH CHECK ("authUid" IS NOT NULL AND "authUid" = public.ucxp_auth_uid()::text);
-- No INSERT / DELETE policy: rows are created and removed by the server
-- alongside the account row (ON DELETE CASCADE), never by a client.

-- ── 6. Team — members read their own team, the manager configures it ──
DROP POLICY IF EXISTS "team_select_member" ON public."Team";
CREATE POLICY "team_select_member" ON public."Team"
  FOR SELECT TO authenticated
  USING (public.ucxp_is_team_member("id"));

DROP POLICY IF EXISTS "team_update_manager" ON public."Team";
CREATE POLICY "team_update_manager" ON public."Team"
  FOR UPDATE TO authenticated
  USING (public.ucxp_is_team_manager("id"))
  WITH CHECK (public.ucxp_is_team_manager("id"));

-- ── 7. TeamMember — roster readable inside the team; credential
--       columns are not grantable to client roles at all ──
DROP POLICY IF EXISTS "team_member_select_own_team" ON public."TeamMember";
CREATE POLICY "team_member_select_own_team" ON public."TeamMember"
  FOR SELECT TO authenticated
  USING (public.ucxp_is_team_member("teamId"));

REVOKE ALL ON TABLE public."TeamMember" FROM anon, authenticated;
GRANT SELECT (
  "id", "teamId", "username", "displayName", "role", "status",
  "mustChangePassword", "createdAt", "updatedAt", "lastLoginAt"
) ON public."TeamMember" TO authenticated;

-- ── 8. TeamSession — token hashes: server only, no client policy ──
REVOKE ALL ON TABLE public."TeamSession" FROM anon, authenticated;

-- ── 9. TeamConversation — members read; manager manages ──
DROP POLICY IF EXISTS "team_conversation_select_member" ON public."TeamConversation";
CREATE POLICY "team_conversation_select_member" ON public."TeamConversation"
  FOR SELECT TO authenticated
  USING (public.ucxp_is_conversation_member("id"));

DROP POLICY IF EXISTS "team_conversation_manage_manager" ON public."TeamConversation";
CREATE POLICY "team_conversation_manage_manager" ON public."TeamConversation"
  FOR ALL TO authenticated
  USING (public.ucxp_is_team_manager("teamId"))
  WITH CHECK (public.ucxp_is_team_manager("teamId"));

-- ── 10. TeamConversationMember — own membership, or manager view ──
DROP POLICY IF EXISTS "team_conversation_member_select" ON public."TeamConversationMember";
CREATE POLICY "team_conversation_member_select" ON public."TeamConversationMember"
  FOR SELECT TO authenticated
  USING (
    "memberId" = public.ucxp_team_member_id()
    OR public.ucxp_is_team_manager(public.ucxp_conversation_team("conversationId"))
  );

DROP POLICY IF EXISTS "team_conversation_member_manage_manager" ON public."TeamConversationMember";
CREATE POLICY "team_conversation_member_manage_manager" ON public."TeamConversationMember"
  FOR ALL TO authenticated
  USING (public.ucxp_is_team_manager(public.ucxp_conversation_team("conversationId")))
  WITH CHECK (public.ucxp_is_team_manager(public.ucxp_conversation_team("conversationId")));

-- ── 11. TeamMessage — members read; authors post as themselves only ──
DROP POLICY IF EXISTS "team_message_select_member" ON public."TeamMessage";
CREATE POLICY "team_message_select_member" ON public."TeamMessage"
  FOR SELECT TO authenticated
  USING (public.ucxp_is_conversation_member("conversationId"));

DROP POLICY IF EXISTS "team_message_insert_self" ON public."TeamMessage";
CREATE POLICY "team_message_insert_self" ON public."TeamMessage"
  FOR INSERT TO authenticated
  WITH CHECK (
    "senderId" = public.ucxp_team_member_id()
    AND public.ucxp_is_conversation_member("conversationId")
    AND "teamId" = public.ucxp_conversation_team("conversationId")
  );

DROP POLICY IF EXISTS "team_message_delete_own" ON public."TeamMessage";
CREATE POLICY "team_message_delete_own" ON public."TeamMessage"
  FOR DELETE TO authenticated
  USING (
    "senderId" = public.ucxp_team_member_id()
    OR public.ucxp_is_team_manager("teamId")
  );
-- No UPDATE policy: messages are immutable once stored.

-- ── 12. TeamAudit — manager-only read, no client writes ──
DROP POLICY IF EXISTS "team_audit_select_manager" ON public."TeamAudit";
CREATE POLICY "team_audit_select_manager" ON public."TeamAudit"
  FOR SELECT TO authenticated
  USING (public.ucxp_is_team_manager("teamId"));

REVOKE INSERT, UPDATE, DELETE ON public."TeamAudit" FROM anon, authenticated;

-- ── 13. Single-manager RPCs ───────────────────────────────────
-- Every governance mutation a client may perform goes through one of
-- these SECURITY DEFINER functions. Each re-checks that the caller is
-- the ACTIVE manager of the team it targets, so authority cannot be
-- escalated from the client side even with a valid JWT.

CREATE OR REPLACE FUNCTION public.ucxp_team_admin_create_member(
  p_team_id text,
  p_username text,
  p_password_hash text,
  p_display_name text,
  p_role text DEFAULT 'MEMBER'
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_id text;
  v_max integer;
  v_count integer;
BEGIN
  IF NOT public.ucxp_is_team_manager(p_team_id) THEN
    RAISE EXCEPTION 'only the team manager may provision members'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_role NOT IN ('MANAGER', 'MEMBER') THEN
    RAISE EXCEPTION 'invalid role' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_role = 'MANAGER' THEN
    RAISE EXCEPTION 'use ucxp_team_admin_transfer_manager to change the manager'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT "maxMembers" INTO v_max FROM public."Team" WHERE "id" = p_team_id;
  SELECT count(*) INTO v_count FROM public."TeamMember" WHERE "teamId" = p_team_id;
  IF v_max IS NOT NULL AND v_count >= v_max THEN
    RAISE EXCEPTION 'team member limit reached' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public."TeamMember"
    ("id", "teamId", "username", "passwordHash", "displayName", "role", "status",
     "mustChangePassword", "createdBy", "updatedAt")
  VALUES
    (gen_random_uuid()::text, p_team_id, lower(p_username), p_password_hash, p_display_name,
     'MEMBER', 'INVITED', true, public.ucxp_team_member_id(), now())
  RETURNING "id" INTO v_id;
  RETURN v_id;
END
$fn$;

CREATE OR REPLACE FUNCTION public.ucxp_team_admin_reset_password(
  p_team_id text, p_member_id text, p_password_hash text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF NOT public.ucxp_is_team_manager(p_team_id) THEN
    RAISE EXCEPTION 'only the team manager may reset credentials'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public."TeamMember"
     SET "passwordHash" = p_password_hash,
         "mustChangePassword" = true,
         "failedLoginCount" = 0,
         "lockedUntil" = NULL,
         "updatedAt" = now()
   WHERE "id" = p_member_id AND "teamId" = p_team_id;
  DELETE FROM public."TeamSession" WHERE "memberId" = p_member_id AND "teamId" = p_team_id;
END
$fn$;

CREATE OR REPLACE FUNCTION public.ucxp_team_admin_set_member_status(
  p_team_id text, p_member_id text, p_status text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF NOT public.ucxp_is_team_manager(p_team_id) THEN
    RAISE EXCEPTION 'only the team manager may change member status'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_status NOT IN ('INVITED', 'ACTIVE', 'SUSPENDED') THEN
    RAISE EXCEPTION 'invalid status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public."TeamMember"
     SET "status" = p_status, "updatedAt" = now()
   WHERE "id" = p_member_id AND "teamId" = p_team_id;
  IF p_status <> 'ACTIVE' THEN
    DELETE FROM public."TeamSession"
     WHERE "memberId" = p_member_id AND "teamId" = p_team_id;
  END IF;
END
$fn$;

CREATE OR REPLACE FUNCTION public.ucxp_team_admin_remove_member(
  p_team_id text, p_member_id text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF NOT public.ucxp_is_team_manager(p_team_id) THEN
    RAISE EXCEPTION 'only the team manager may remove members'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public."TeamMember" WHERE "id" = p_member_id AND "teamId" = p_team_id;
END
$fn$;

CREATE OR REPLACE FUNCTION public.ucxp_team_admin_update_settings(
  p_team_id text,
  p_retention_days integer,
  p_require_approval boolean,
  p_allow_channels boolean,
  p_max_members integer,
  p_default_ttl integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF NOT public.ucxp_is_team_manager(p_team_id) THEN
    RAISE EXCEPTION 'only the team manager may change team settings'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public."Team"
     SET "messageRetentionDays" = greatest(0, least(p_retention_days, 3650)),
         "requireMemberApproval" = p_require_approval,
         "allowMemberChannelCreate" = p_allow_channels,
         "maxMembers" = greatest(1, least(p_max_members, 10000)),
         "defaultMessageTtlSeconds" = greatest(0, least(p_default_ttl, 86400)),
         "updatedAt" = now()
   WHERE "id" = p_team_id;
END
$fn$;

CREATE OR REPLACE FUNCTION public.ucxp_team_admin_transfer_manager(
  p_team_id text, p_new_member_id text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF NOT public.ucxp_is_team_manager(p_team_id) THEN
    RAISE EXCEPTION 'only the current manager may transfer ownership'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public."TeamMember"
    WHERE "id" = p_new_member_id AND "teamId" = p_team_id AND "status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'the new manager must be an active member of this team'
      USING ERRCODE = 'check_violation';
  END IF;
  -- Scopes the "last manager" guard exception to this transaction only.
  PERFORM set_config('ucxp.manager_transfer', 'on', true);
  UPDATE public."TeamMember" SET "role" = 'MEMBER', "updatedAt" = now()
   WHERE "teamId" = p_team_id AND "role" = 'MANAGER';
  UPDATE public."TeamMember" SET "role" = 'MANAGER', "updatedAt" = now()
   WHERE "id" = p_new_member_id AND "teamId" = p_team_id;
  PERFORM set_config('ucxp.manager_transfer', 'off', true);
END
$fn$;

REVOKE ALL ON FUNCTION public.ucxp_team_admin_create_member(text, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ucxp_team_admin_reset_password(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ucxp_team_admin_set_member_status(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ucxp_team_admin_remove_member(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ucxp_team_admin_update_settings(text, integer, boolean, boolean, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ucxp_team_admin_transfer_manager(text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.ucxp_team_admin_create_member(text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ucxp_team_admin_reset_password(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ucxp_team_admin_set_member_status(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ucxp_team_admin_remove_member(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ucxp_team_admin_update_settings(text, integer, boolean, boolean, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ucxp_team_admin_transfer_manager(text, text) TO authenticated;

-- `ucxp_team_member_id()` returned the caller's FIRST active membership across
-- every team (LIMIT 1, no ordering). The TeamMessage insert policy compares
-- senderId against it, so a person who belongs to two teams could be told they
-- are "not themselves" in whichever team did not come back first — the write
-- is refused (fails closed, so no leak), but the member cannot post at all.
--
-- Scope the lookup to the team that owns the conversation being written to.
CREATE OR REPLACE FUNCTION public.ucxp_team_member_id(p_team_id text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m."id"
  FROM public."TeamMember" m
  WHERE m."teamId" = p_team_id
    AND m."authUid" IS NOT NULL
    AND m."authUid" = public.ucxp_auth_uid()::text
    AND m."status" = 'ACTIVE'
  LIMIT 1
$function$;

-- Keep the old zero-argument form for any caller that still uses it, but make
-- it deterministic rather than returning an arbitrary team's row.
CREATE OR REPLACE FUNCTION public.ucxp_team_member_id()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m."id"
  FROM public."TeamMember" m
  WHERE m."authUid" IS NOT NULL
    AND m."authUid" = public.ucxp_auth_uid()::text
    AND m."status" = 'ACTIVE'
  ORDER BY m."teamId", m."id"
  LIMIT 1
$function$;

-- Re-point the insert policy at the team-scoped lookup.
DROP POLICY IF EXISTS "team_message_insert_self" ON public."TeamMessage";
CREATE POLICY "team_message_insert_self" ON public."TeamMessage"
  FOR INSERT TO authenticated
  WITH CHECK (
    "senderId" = public.ucxp_team_member_id("teamId")
    AND public.ucxp_is_conversation_member("conversationId")
    AND public.ucxp_is_team_member("teamId")
  );

DROP POLICY IF EXISTS "team_message_delete_own" ON public."TeamMessage";
CREATE POLICY "team_message_delete_own" ON public."TeamMessage"
  FOR DELETE TO authenticated
  USING (
    "senderId" = public.ucxp_team_member_id("teamId")
    OR public.ucxp_is_team_manager("teamId")
  );

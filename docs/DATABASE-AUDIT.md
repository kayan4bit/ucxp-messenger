# Database audit — 31 tables, 8 migrations

Run against a migrated PostgreSQL database with the Supabase shim
(`scripts/local-supabase-shim.sql`) applied, so RLS and grants behave as they do
on Supabase rather than as they do on a bare `postgres` role.

## What was measured

| Check | Result |
| --- | --- |
| Tables in `public` | 31 |
| Tables with RLS enabled | 31 |
| Tables without a primary key | 0 |
| Duplicate indexes | 0 |
| Foreign keys without a supporting index | **6 — fixed** |
| Tables whose only policy is `false` but which still carried client grants | **13 — fixed** |
| Tables with RLS on, no policy, and no client grants (deny by construction) | 2 — `TeamSession`, `_prisma_migrations` |
| Orphan rows: messages→conversation, members→user, team messages→conversation, team members→team, sessions→user | 0 each |
| Teams with no manager | 0 |
| Teams with more than one manager | 0 |
| Plaintext message columns (`body`, `content`, `text`, `plaintext` on `Message`) | none |
| Applied migrations | 8 |

The two manager counts are the single-manager invariant from the product brief,
verified as data rather than as code: every team has exactly one `MANAGER` row,
and no team has two.

## Findings and fixes

**1. Six unindexed foreign keys** (`20261222100000_fk_indexes_and_grant_cleanup`).
Postgres indexes the referenced side of a foreign key automatically and never the
referencing side, so `Message.senderId`, `Message.replyToId`,
`Contact.targetUserId`, `ConversationKey.fromUserId`, `TeamMessage.senderId` and
`TeamMessage.replyToId` were sequential scans on every read that filtered by
them. All six now have an index.

**2. Thirteen tables carried grants their policy denies.** `BanRecord`,
`BlockRecord`, `Contact`, `ConversationKey`, `KeyTransparencyEntry`, `MatrixLink`,
`PairingCode`, `Prekey`, `PushSubscription`, `StatusKey`, `StatusPost`,
`UploadSession` and `WebAuthnCredential` each have a single `ALL` policy
evaluating to `false` for client roles — they are server-only by design. The
grants were dead weight that a future relaxed policy would turn into an
exposure, so they were revoked. `Profile` and the `Team*` tables keep their
grants, because those policies do real work:

```
Profile              r/w  authUid = ucxp_auth_uid()
Team                 r    ucxp_is_team_member(id)
Team                 w    ucxp_is_team_manager(id)
TeamAudit            r    ucxp_is_team_manager("teamId")
TeamConversation     r    ucxp_is_conversation_member(id)
TeamConversation     *    ucxp_is_team_manager("teamId")
TeamConversationMember r  memberId = ucxp_team_member_id() OR manager
TeamMessage          r    ucxp_is_conversation_member("conversationId")
TeamMessage          a    senderId = ucxp_team_member_id() AND conversation membership
TeamMessage          d    senderId = ucxp_team_member_id() OR manager
```

**3. `_prisma_migrations` was readable by both client roles.** Prisma creates its
bookkeeping table in `public`, where Supabase's default grants reach it. RLS is
now enabled on it and the grants are gone, along with the schema's default
privileges for future tables (`20261222090000_client_grants_lockdown`).

## What the audit did not find

No orphaned rows, no table without RLS, no table without a primary key, no
duplicated index, no plaintext message column, and no team violating the
single-manager rule. The schema is doing what the brief asks for; the problems
were privilege hygiene and two missing index families, not structure.

## Reproducing it

```bash
export DATABASE_URL=postgresql://...   # a disposable database
psql "$DATABASE_URL" -f scripts/local-supabase-shim.sql
npx prisma migrate deploy
npm run test:rls        # 39 assertions as the authenticated role
node tests/debug-80.mjs # includes the schema-integrity group
```

`tests/debug-80.mjs` asserts the invariants that matter (RLS coverage, grant
coverage, migration parity, index presence, foreign keys) so this audit cannot
silently regress.

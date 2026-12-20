-- Backfill the 1:1 Profile mirror for accounts created before registration
-- started writing one. Idempotent: re-running is a no-op, and existing rows
-- (authUid / timestamps) are never touched.
--
-- authUid stays NULL on purpose: these accounts authenticate against the
-- app's own scrypt vault + Prisma sessions, not Supabase Auth, so there is no
-- auth.users row to link. Do not invent one.

INSERT INTO "Profile" ("id", "authUid", "createdAt", "updatedAt")
SELECT u."id", NULL, u."createdAt", CURRENT_TIMESTAMP
FROM "User" u
WHERE NOT EXISTS (SELECT 1 FROM "Profile" p WHERE p."id" = u."id");

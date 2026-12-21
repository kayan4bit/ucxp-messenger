/*
# Profile backfill — 1:1 mirror for accounts created before registration wrote one

1. Summary
   - Inserts a Profile row for every User that lacks one. Idempotent; existing
     rows (authUid / timestamps) are never touched.
2. Security
   - authUid stays NULL on purpose: accounts authenticate against the app's own
     scrypt vault + sessions, not Supabase Auth. Do not invent one.
*/

INSERT INTO "Profile" ("id", "authUid", "createdAt", "updatedAt")
SELECT u."id", NULL, u."createdAt", CURRENT_TIMESTAMP
FROM "User" u
WHERE NOT EXISTS (SELECT 1 FROM "Profile" p WHERE p."id" = u."id");

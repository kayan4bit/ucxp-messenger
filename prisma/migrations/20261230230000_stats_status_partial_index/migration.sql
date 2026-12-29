-- AUD-PERF: /api/stats polls user.count({ status: 'ACTIVE' }) every 30s per
-- landing-page visitor with no supporting index (table scan per request).
-- The (status, createdAt DESC) composite (see prisma/schema.prisma) makes
-- that count an index-only scan and serves the users-route default listing.
CREATE INDEX IF NOT EXISTS "User_status_createdAt_idx" ON "User" ("status", "createdAt" DESC);

# Live-data safety: why accounts dropped to four, and the new guards

## What happened (2027-01-01)

After the dot-matrix build started at **13:14 UTC**, `/api/stats` reported
**4** registered accounts. Every test/probe account created before that
window was gone. Our two probe accounts (`probegamma99`, `probedelta66`),
created after 13:16 UTC, survived the next deploy at 14:00 UTC, so the
database itself is not wiped by a normal deploy.

The four survivors were exactly:

`memo` · `ucxpproject` · `kay` · `nova`

That is the `KEEP` list of `scripts/purge-test-accounts-pg.mjs` minus the
reserved handle `ucxpofficial` (which does not exist in the database).
That script had one dangerous rule: **purge every account that is not on
the KEEP list**. It writes tombstones and cascades through every table.
Running it against production once (for example while cleaning up test
accounts during the deploy window) deletes every real user who is not on
the roster. The deploy code itself does not delete users: SQLite-only
hydration is skipped on Postgres, and the boot purge touches teams only.

We cannot read the deploy host's command log from this workspace (no
`.persistence.conf` here), so we cannot name the exact operator/command.
The surviving set matching the purge script's roster is the evidence.

## What changed

1. **`scripts/purge-test-accounts-pg.mjs` is no longer a “purge everything
   else” tool.** It deletes only accounts flagged `isTest=true` or handles
   named explicitly with `--only a,b`, never the protected roster
   (`ucxpproject`, `ucxpofficial`, `kay`, `nova`, `memo`, plus `--keep`),
   and never rows without a username. Dry-run remains the default. The
   selection logic lives in `scripts/lib/data-safety.mjs` and is covered by
   `tests/data-safety.mjs`.
2. **Blanket wipe scripts need an explicit confirmation.**
   `.zscripts/purge-all-accounts.mjs`, `.zscripts/purge.mjs` and
   `scripts/wipe-db-for-hydration.mjs` exit 1 unless
   `UCXP_CONFIRM_WIPE_ALL=1` is set.
3. **Pre-boot data guard** (`scripts/preboot-data-guard.mjs`, called by both
   `scripts/deploy/start-zcode-sites.sh` and `.zscripts/start.sh`). It fails
   the boot (exit 1) instead of serving a stale/wiped state when:
   - no durable PostgreSQL database is configured (no ephemeral-SQLite boot),
   - the configured database is unreachable,
   - the configured database has 0 accounts.
   The connection string is never printed.
4. **No packaged account snapshots in deploy artifacts.**
   `.zscripts/build.sh` and `scripts/deploy/prepare-stage.sh` strip
   `data/users`, `data/groups`, `data/teams`, `data/.sealed` and
   `data/index.jsonc` from the package.
5. **Production vault hydration is opt-in.**
   `src/instrumentation.ts` skips `hydrateFromDisk()` when
   `NODE_ENV=production` unless `UCXP_ALLOW_VAULT_HYDRATION=1`, so a fresh
   SQLite file cannot resurrect old accounts from a snapshot.
6. **Post-deploy check** (`scripts/deploy/finish-deploy.sh`): reads
   `/api/stats` before and after the deploy and exits 1 if `registered`
   dropped.

## Explicit opt-ins (only for deliberate cases)

| Situation | Variable |
| --- | --- |
| Brand-new empty PostgreSQL database | `UCXP_ALLOW_EMPTY_DB=1` |
| Deliberate throwaway SQLite instance (preview) | `UCXP_ALLOW_EPHEMERAL_DB=1` |
| Deliberate seeded SQLite install | `UCXP_ALLOW_VAULT_HYDRATION=1` |
| Deliberate full wipe (destructive scripts) | `UCXP_CONFIRM_WIPE_ALL=1` |

Never set these on the live production deployment.

## Notes for the owner

- The deployed build at 13:14 UTC came from the z.ai workspace and already
  contained newer `postgres-primary` monitor code than GitHub `main` at the
  time. Keep the workspace in sync with `main` so these guards ship.
- The 13:14 deployment itself was not necessarily the cause; the purge
  script running in the same window is the match. Do not run
  `purge-test-accounts-pg.mjs` without reading the dry-run target list.

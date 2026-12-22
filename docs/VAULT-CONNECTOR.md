# Vault ↔ GitHub connector

The durable copy of every account, mailbox, group and team is the JSONC vault in
`data/`. This document describes the connector that keeps it in GitHub, how fast
it is, and how a fresh machine gets its accounts back.

## What runs

| Piece | File | Runs when |
| --- | --- | --- |
| Sync daemon | `scripts/git-autosync.mjs` | spawned by `scripts/serve.mjs`, and by `src/instrumentation.ts` on hosts that run the standalone `server.js` directly (the z.ai Space) |
| Sealed snapshot | `scripts/vault-seal.mjs` | called by the daemon after each commit; also `restore` at boot when the vault is empty |
| Boot wiring | `src/lib/vault-boot.ts` | `restore` then `startVaultSync()` before `hydrateFromDisk()` |

## Timing

```
write to data/  →  fs.watch debounce 1.5 s  →  commit  →  pull --rebase  →  push
```

Measured on this machine (isolated clone, bare origin):

| Path | Result |
| --- | --- |
| vault write → commit → push | **2.0 s** (was up to 30 s) |
| account pushed by another host → visible here | **≤ 12 s** (interval tick), typically 1–2 s |
| interval (safety net when `fs.watch` misses an event) | 12 s, `UCXP_GIT_SYNC_INTERVAL_MS` |

Both directions work because the daemon pulls on **every** tick, not only when it
has something to push. Before this change an idle machine never received
anything: the pull lived inside the "I have local changes" branch.

## Sealed snapshot (what actually goes to GitHub)

`data/.sealed/latest.ucxp` is the whole vault packed into one AES-256-GCM blob:

```
"UCXPVLT1" | 12-byte IV | 16-byte auth tag | ciphertext(JSON{ v, at, files{} })
```

Key = SHA-256 of `UCXP_AT_REST_KEY`; with no env key the app's `db/.machine-key`
is used instead (only useful on a host that keeps its disk). The JSONC files
themselves already keep message bodies ciphertext-only, but handles, team names
and timestamps were readable in the repository — the sealed blob hides those too.
A wrong key fails GCM authentication, so a corrupted or foreign snapshot is
refused rather than half-restored.

```bash
UCXP_AT_REST_KEY=… node scripts/vault-seal.mjs seal        # → data/.sealed/latest.ucxp
UCXP_AT_REST_KEY=… node scripts/vault-seal.mjs restore     # skips files that exist
UCXP_AT_REST_KEY=… node scripts/vault-seal.mjs restore --force
```

Verified: deleting `data/users/nova` and restoring recreated it byte-identical;
restoring with a wrong key exits with "unable to authenticate data".

## Boot behaviour

1. `restoreSealedVaultIfEmpty()` — only when `data/users` is missing or empty, so
   it can never overwrite live data.
2. `startVaultSync()` — production only, skipped when `.git` is absent (workspace
   deploys) or `UCXP_GIT_SYNC=0`.
3. `hydrateFromDisk()` — loads the vault into the SQLite file store.

That chain is what makes "a user signed up on the live site is on my machine"
true: the Space pushes within ~2 s, the operator machine pulls within one tick,
and a brand-new container restores from the sealed snapshot before serving.

## Operating notes

- The host needs push credentials for the repository. On z.ai the remote must
  carry a token (or a deploy key) with write access to the branch; without it the
  daemon keeps local commits and logs `push failed (n consecutive)`.
- `UCXP_GIT_SYNC=0` disables the daemon; `UCXP_GIT_SYNC_INTERVAL_MS` tunes the
  cadence. A pid lock in `db/sync/git-sync.lock` keeps one instance per host.
- Backlog guard: more than 40 unpushed commits are collapsed into one, so a host
  that cannot push never bloats the branch.
- The daemon stages **only** `data/`; `.env`, `db/` and uploads are untouched, and
  a secret-shaped pattern in staged content aborts the commit.

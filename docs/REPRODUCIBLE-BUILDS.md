# Verifying a deployment (reproducible builds)

UCXP Messenger is open source, but "open source" is only meaningful if you
can confirm that the server you talk to is actually running that source.
This document describes how to do that, what is verifiable today, and what
is not.

## 1. Build provenance endpoint

Every deployment exposes a public, read-only endpoint:

```
GET /api/build-info
{
  "commit":     "<git HEAD the server was started from>",
  "schemaHash": "<sha256 of prisma/schema.prisma>",
  "lockHash":   "<sha256 of bun.lock>",
  "startedAt":  "<server boot time, ISO 8601>"
}
```

It exposes no secrets, file paths or configuration. `commit` is read from
`.git` at boot, or from the `UCXP_GIT_SHA` environment variable when the
stage has no `.git` directory (the deploy script sets it from the build
checkout).

### Verify a live deployment

```bash
# 1. What does the server claim to be?
curl -s https://<host>/api/build-info

# 2. Does the claimed commit exist in the public repository?
git clone https://github.com/kayan4bit/ucxp-messenger.git && cd ucxp-messenger
git checkout <commit>

# 3. Do the schema and lockfile match that commit exactly?
sha256sum prisma/schema.prisma bun.lock
#   → must equal schemaHash and lockHash from step 1
```

A mismatch means the running server is not the code at that commit (or the
stage was modified after checkout) and should be treated as unverified.

## 2. Reproduce the server build

The production artifact is a Next.js standalone build. From the checked-out
commit:

```bash
bun install --frozen-lockfile        # uses the exact bun.lock the server reports
bun run prisma generate
bun run build                         # next build
```

Next.js builds are not byte-for-byte reproducible across machines (absolute
paths, timestamps and SWC caches differ), so compare **behaviour and
content**, not archive bytes:

| Check | How |
|---|---|
| Route set | Compare `\.next/server/app/**/route.js` file lists between your build and the release archive's `ucxp-source.zip` |
| Client bundle sources | `diff -r` the `src/` trees (must be identical to the commit) |
| Schema | `sha256sum prisma/schema.prisma` must match `/api/build-info` |
| Dependencies | `sha256sum bun.lock` must match `/api/build-info` |

## 3. Verify a release archive

Release archives (`ucxp-messenger-complete-YYYYMMDD.zip`) are built by
`scripts/make-complete-release.mjs` from a **clean, committed tree**. The
archive contains:

```
ucxp-messenger-source.zip     git-tracked source at HEAD
database/custom.db            live SQLite snapshot
vault/**                      the sealed file-first vault
AGENTS.md · README-RELEASE.md · .env.example
```

The SHA-256 of an archive is published next to every release link. Verify:

```bash
sha256sum ucxp-messenger-complete-YYYYMMDD.zip
unzip -p ucxp-messenger-complete-YYYYMMDD.zip ucxp-messenger-source.zip > /tmp/src.zip
unzip -q /tmp/src.zip -d /tmp/src && cd /tmp/src
git init -q && git add -A && git commit -q -m verify && git rev-parse HEAD   # compare tree contents to the published commit
```

## 4. Verify the client you are served

The browser receives the client bundle from the same deployment. To confirm
that the JavaScript you are running is the JavaScript at the reported commit:

1. Open the deployment in a browser and save the page (Ctrl+S, "Web page, complete").
2. In the saved `_files/` directory, locate `/_next/static/chunks/app/*.js`.
3. Build the same commit locally (`bun run build`) and compare the per-route
   chunk contents (ignoring the content hashes in file names). Identical
   source and lockfile produce equivalent chunks; a meaningful difference
   indicates a modified client.

A browser extension or proxy can still alter code in transit; for the
strongest guarantee, serve the client yourself from a verified build and
point it at the server you verified.

## 5. What is NOT verifiable yet (honest list)

- **Byte-identical server archives** across machines (see §2) — tracked as a
  goal; a deterministic Docker build is the intended next step.
- **Reproducible database snapshots** — `custom.db` depends on runtime state.
- **Signed releases** — archives are hash-published but not yet GPG/Sigstore
  signed. Until signing lands, always fetch the hash from the same channel
  that published the archive, and prefer the commit check in §1.

# Incident Response Plan

Status: 2026-12-28. This plan covers security incidents for a UCXP Messenger
deployment: credential leaks, server/database compromise, key compromise,
account takeover, dependency incidents, and abuse. It is written for a small
operator team; adapt names and contact paths to your organisation.

## 1. Severity levels

| Level | Meaning | Examples | Target first response |
|---|---|---|---|
| SEV-1 Critical | Confirmed compromise of production secrets, infrastructure, or the ability to read user plaintext | Database + at-rest key both exposed; source/CI credential enabling production writes; signing/identity private key leak; live attacker with DB access | Immediately (≤ 1 hour) |
| SEV-2 High | Likely compromise or high-impact vulnerability with no confirmed exploitation | Production DB URL/token pasted in chat or committed; missing auth on a sensitive route; auth bypass; remote crash/DoS; key-rotation or export endpoint without re-auth | ≤ 4 hours |
| SEV-3 Medium | Limited exposure or vulnerability needing user action | Single session token leak; a user's password posted publicly; vulnerable dependency reachable at runtime | ≤ 24 hours |
| SEV-4 Low | Minor exposure, hardening gap, or dev-only issue | Vulnerable dev-only dependency; missing header; log hygiene issue | Next working cycle |

When unsure, classify higher until triage proves otherwise. Credentials
posted in a chat, issue, commit, or log are always treated as compromised.

## 2. Roles

For a small team one person may hold several roles; write down who holds each
before an incident.

- **Incident lead**: decides severity, owns the timeline, approves containment.
- **Operator / SRE**: runs deployments, rotates environment secrets, restores
  backups, isolates infrastructure.
- **Security engineer**: reproduces the issue, patches code, verifies the fix
  and regression test.
- **Communications**: user notice, status page, legal/privacy notification
  decision.
- **Scribe**: timestamped log of actions and evidence (stored outside the
  compromised system).

If only one maintainer exists, still keep a written timeline and have a second
person review destructive recovery actions before executing them.

## 3. Detection sources

- `SecurityEvent` rows: `LOGIN_OK`, `LOGIN_FAIL`, `LOCKDOWN`, `KEY_ROTATION`,
  `KEY_BACKUP`, `KEY_BACKUP_RESTORE`, `ACCOUNT_DELETION`, `SESSIONS_PURGED`,
  `BREACH_CHECK`, `GROUP_DISBANDED`, etc. (short detail text, no secrets).
- `GET /api/security/events` in the app for a user's own trail.
- `AccountLedger` hash chain and `verifyChain()` for tamper evidence on
  durability records; `KeyTransparencyEntry` hash chain for identity key
  history.
- `/api/health` (includes `atRestKey: configured | ephemeral-disk` and
  database/durability status). An `ephemeral-disk` value on a host without a
  persistent volume means sealed values will be lost on redeploy.
- `npm audit` / GitHub Dependabot / advisory feeds for dependencies
  (Next.js, sharp, Socket.IO/engine.io, Prisma tooling, etc.).
- Hosting-layer access logs and uptime/error monitoring (outside the app).
- User reports (new-device alerts, suspicious sessions, failed decrypts,
  unexpected safety-code changes).

## 4. Response phases

1. **Triage and declare** — confirm the report, assign severity and incident
   lead, open a private channel and a timeline. Do not discuss exploitable
   details publicly before containment.
2. **Contain** — rotate the exposed secret, revoke sessions/tokens, disable
   the affected path, or isolate the host. Preserve evidence first where safe
   (section 5).
3. **Eradicate** — patch the root cause, add a regression test, redeploy.
4. **Recover** — restore service, confirm data integrity (ledger/chain
   verification, login tests, decrypt tests for affected accounts), monitor.
5. **Notify** — inform affected users and authorities when legally required
   (section 7).
6. **Post-incident review** — blameless review within 5 working days; update
   this document and tests.

## 5. Evidence handling

- Copy relevant logs (`SecurityEvent`, hosting access logs, application error
  logs) and database exports to an encrypted, access-controlled location
  before rotating or deleting systems. Note timestamps in UTC.
- Never copy plaintext passwords, session tokens, private keys, or full
  `DATABASE_URL` values into tickets, chat, or the incident document. Redact
  to prefix/last-4 or a hash where correlation is needed.
- Keep a chain-of-custody note: who copied what, when, and where it is stored.
- After resolution, delete evidence you no longer need for legal/audit
  purposes on a defined schedule.

## 6. Playbooks

### 6.1 Credential leaked (Postgres URL, sync token, API key, VAPID private key, CI secret)
Examples: pasted into chat, committed to git, shown in a screenshot or log.

1. Treat as compromised immediately, even if the commit was deleted locally
   or the message was private. Git history, forks, caches, and chat logs
   persist.
2. **Rotate at the source**: database password (provider console), VAPID keys
   (`npx web-push generate-vapid-keys`), sync/revoke tokens
   (`openssl rand -hex 32`), push/AI provider keys, CI secrets.
3. Update the secret only in the deployment's secret store / project
   settings; never place values in files, commands, logs, or chat. Redeploy.
4. Verify old credentials no longer work. Revoke old sessions or database
   roles if the provider supports it.
5. Check logs/audit rows for misuse between exposure and rotation.
6. If the leaked credential was a database URL and the at-rest key was not
   exposed: personal message content and team channel keys remain E2EE
   ciphertext (plus sealed vaults); the attacker can still read metadata,
   password hashes, wrapped keys, sealed snapshots, TOTP secrets (sealed with
   the at-rest key). See 6.2 for combined exposure.
7. A specific known incident: a Postgres connection string was posted in chat
   during the 2026-12-28 work. It was not used in code or committed. Rotate
   that database password and store the new URL only as the `DATABASE_URL`
   secret in project settings.

### 6.2 Database and/or at-rest key exposure
- **Database only, at-rest key safe:** attacker gets ciphertext, message
  metadata, scrypt password hashes, wrapped keys, encrypted vault blobs,
  sealed values (still encrypted). Personal/team plaintext and private keys
  are not directly readable. Force password resets if hashes are at risk of
  offline cracking; rotate at-rest key only with a re-seal plan (6.5).
- **Database + `UCXP_AT_REST_KEY` (or `db/.machine-key` + DB backup) both
  exposed:** attacker can unseal TOTP secrets, durability snapshots, and
  remote-relay payloads. They still cannot decrypt personal or team message
  content, because E2EE private keys exist only inside password-sealed vaults
  derived from user passwords. Immediately rotate the at-rest key and notify
  users to change passwords and re-enroll TOTP. Re-seal data (6.5).
- **Full host compromise including live process memory:** an attacker with
  root on the running server can observe decrypted requests, sealed values in
  memory, and sessions. Treat all server-held secrets as compromised, move to
  a clean host, rotate everything, force session revocation and password
  resets. Client E2EE keys are only exposed if a user's browser/device is
  also compromised or their password was captured.

### 6.3 Device or account compromise
User-facing steps (Security settings / Key Shield):

1. From a trusted device, revoke the suspicious session (session list shows
   coarse device class) or revoke all sessions by locking/resetting.
2. Change the account password. Note: the vault is sealed with the password;
   a password change through the supported flow re-seals the vault, while an
   attacker who knows the old password may already hold the sealed vault blob.
3. Rotate the E2EE identity (Key Shield → Rotation). Since 2026-12-28 this
   requires the current password and TOTP when enabled. Rotation generates
   fresh ECDH/ECDSA keys, preserves or issues a fresh ML-KEM-1024 key, wraps
   the new public key in the key-transparency chain, and re-wraps group room
   keys for current members with hybrid PQ ciphertext where available.
4. Ask contacts to compare safety codes again; a changed identity is flagged
   by the verify modal when the stored fingerprint differs. Peers must not
   silently accept an identity change.
5. Messages encrypted under the old identity/session cannot be read from the
   new one if the old private keys are gone; that is expected. Group key
   rotation for remaining members is triggered by the roster/epoch flow.
6. Operator: inspect `SecurityEvent` rows for the account, verify key
   transparency entries, and confirm no active sessions remain.

### 6.4 Identity / signing private key compromise
- Attacker can impersonate the user's identity in future handshakes until
  peers notice, read future messages addressed to that identity, and sign
  envelopes as that user.
- Contain: rotate identity immediately (6.3), search for unexpected
  `KEY_ROTATION` and key-transparency entries, revoke sessions. Notify
  contacts out-of-band to re-verify safety codes.
- Past messages: historical session keys are not escrowed by the server;
  whether the attacker can decrypt history depends on what they captured.
  Direct sessions are re-keyed periodically (every 2048 sends for new direct
  sessions) and on rekey flows. This is a hash ratchet with stored session
  seed, not a full Double Ratchet; see `CRYPTOGRAPHIC-ARCHITECTURE.md`.

### 6.5 At-rest key rotation and re-sealing
`UCXP_AT_REST_KEY` seals TOTP secrets, durability disk snapshots, and relay
payloads. Rotating it is not automatic: values sealed with the old key become
unreadable once the old key is gone (the code passes through legacy
unencrypted values, but cannot open `enc1:` values under a different key).

Safe procedure on a controlled host:
1. Take a fresh DB backup and keep the old key available temporarily offline.
2. Stop writers (maintenance window) or run a migration script that reads with
   the old key and writes with the new key. `sealAtRest()`/`openAtRest()` in
   `src/lib/at-rest.ts` are the primitives; TOTP secrets live on `User`,
   durability snapshots in `db/accounts/`, remote relay rows in the relay DB.
3. Rotate `UCXP_AT_REST_KEY` to a new 64-hex or 32-byte base64 value
   (`openssl rand -hex 32`) in the secret store, never in a committed file.
4. Restart, verify `/api/health` reports `atRestKey: configured`, log in with
   a TOTP-enabled test account, and run `verifyChain()` / ledger checks.
5. Destroy the old key per retention policy. If rotation is done without
   re-sealing, only the legacy escape hatch
   `UCXP_ALLOW_LEGACY_AT_REST_PASSPHRASE=1` exists for old passphrase-derived
   keys; it is not a substitute for re-sealing.

### 6.6 Session/token leakage
- Sessions are stored hashed; the raw token is in the client cookie/local
  storage. Revoke sessions (`SESSIONS_PURGED` path / session delete), rotate
  password and identity if the vault password may be known.
- Revoke relay access immediately: deleting the session and calling the relay
  revoke control endpoint (needs `UCXP_REVOKE_TOKEN` or `UCXP_SYNC_TOKEN`)
  evicts the socket from rooms; relay membership TTL is a fallback.
- Rotate `UCXP_SYNC_TOKEN`/`UCXP_REVOKE_TOKEN` if those leaked.

### 6.7 Vulnerable dependency / tool incident
1. Confirm affected versions and runtime reachability (production runtime vs
   build/dev tooling).
2. Check online advisories (GitHub Advisory Database, npm audit, vendor
   security pages). For 2026-12-28 status see
   `docs/audit/SECURITY-REMEDIATION-REPORT.md`.
3. Patch via lockfile upgrade or npm `overrides`; run `npm audit`,
   `tsc --noEmit`, crypto/regression suites, and build. If an override is
   required, verify the dependent still works (for example `prisma generate`
   with overridden `deepmerge-ts`/`effect`).
4. If exploitation is suspected, use the relevant playbook above.

### 6.8 Destructive action (accidental deletion, corrupted DB, failed deploy)
- Stop writes, take a copy of the current state before further recovery.
- Restore from the most recent verified backup or Postgres point-in-time
  backup. `scripts/backup-db.sh` excludes `.machine-key`, `db/sync/`, and
  `db/uploads/`; you need the matching at-rest key separately.
- For accounts, the durability ledger and sealed snapshots (`db/accounts/`,
  optional remote vault relay) can recreate missing users only when the same
  at-rest key is available. Replay is create-only for existing accounts and
  refuses tombstoned ones; it will not overwrite newer data.
- After restore, run `reconcileAccounts`/durability status and verify
  representative accounts can sign in and decrypt old messages.

### 6.9 Abuse / spam / emergency disclosure request
- Account bans are enforced by account status and `BanRecord` device tokens.
- UCXP has no plaintext access to message content; a lawful demand can only
  produce what the database holds: ciphertext, metadata, hashes, sealed
  blobs. Do not invent capability you do not have. Verify legal validity with
  counsel before disclosing; log the request and disclosure. Publishing a
  transparency report is recommended.

## 7. Notification and legal

- **Users:** notify affected users without undue delay when there is a risk
  to their data or account. Tell them what happened, what data could be
  involved (content vs metadata vs sealed secrets), what they should do
  (change password, re-enroll TOTP, revoke sessions, re-verify contacts), and
  what you have done.
- **Regulators:** GDPR-style breaches (for example EU/UK) generally require
  notification to the supervisory authority within 72 hours of awareness when
  risk is likely; apply your local law. Operators of this self-hosted software
  are the data controllers for their deployment.
- **Never claim** that plaintext messages were exposed unless there is
  evidence the client devices or passwords were compromised; the server does
  not hold personal-chat or team plaintext. Do say when metadata or sealed
  secrets may have been exposed.
- Document decisions even when notification is not required.

## 8. Post-incident review checklist

- Root cause and contributing factors (technical, process, documentation).
- Time from detection to containment and recovery.
- Data actually exposed vs feared exposed, with evidence.
- Fixes shipped, regression tests added, docs updated.
- Secrets rotated and old credentials verified invalid.
- Follow-up actions with owners and dates.

## 9. Current gaps and limitations

- No 24/7 on-call rotation or automated paging exists in the repository.
- No formal forensic imaging procedure or legal hold tooling.
- No warrant canary; no third-party incident response retainer.
- Some documentation (privacy page, `.env.example`) is stale relative to the
  code; see `PRIVACY-ARCHITECTURE.md` section 9. Update those pages after
  incident-related user notices.
- Backup restoration has not been drilled in this sandbox; schedule a
  quarterly restore drill.

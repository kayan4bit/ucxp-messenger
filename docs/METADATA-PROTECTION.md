# Metadata protection — what the server can and cannot see

End-to-end encryption protects **content**. It does not, by itself, hide
**metadata**: who talks to whom, when, from what kind of device. This document
lists, per category, what UCXP's server stores, what it deliberately does not
store, and the user controls that apply. Statements are tied to the code that
implements them so they can be re-verified after any change.

Reading guide: **Stored** = persisted in the database or vault mirror;
**Transient** = seen in memory during a request/connection but not persisted;
**Not collected** = never read or stored.

## Account and identity

| Data | Status | Where / notes |
|---|---|---|
| Username, display name, bio, accent | Stored (public by design) | `User` table; shown to contacts |
| Email | Optional; hidden behind the handle unless you share it | `User.email`; never exposed via API DTOs to non-contacts |
| Password | **Stored only as a scrypt hash** | `User.passwordHash`; never logged, never returned |
| Identity / signing public keys | Stored (public material) | `User.publicIdentityKey`, `signingPublicKey`; key-transparency log in `data/index.jsonc` |
| Private identity key, ratchet state | **Never on the server in plaintext** | stored only as the password-sealed vault blob (`User.vaultBlob` + `vaultSalt`) |
| Device class, last-used time | Stored | `Session.deviceClass`, `lastUsedAt` — shown in Settings → Sessions |
| User agent | Stored | `Session.userAgent` — used to label sessions ("Desktop agent") |
| IP address | **Not collected** | no IP column on any table; `scripts/deploy` access logs are the hosting layer's, not the app's |

## Conversations and messaging

| Data | Status | Notes |
|---|---|---|
| Conversation membership | Stored | needed to route sealed envelopes; the server knows who is in a conversation |
| Message ciphertext, IV, signature | Stored | `Message` table — the server cannot open it |
| Message timestamps | Stored | `createdAt`; the server knows *when* you sent *something* to *whom* |
| Per-message TTL | Stored | the server must purge the ciphertext at expiry |
| Read receipts | **User-controlled** | `settings.readReceipts`; when off, the server stops relaying acknowledgements |
| Typing indicators | **User-controlled**, transient | `settings.typingIndicators`; relayed as realtime signals, never persisted |
| Online presence / last seen | **User-controlled** | `settings.presence` and Ghost Mode (`settings.ghostMode`) stop broadcasting entirely |
| Message content in notifications | **User-controlled** | `settings.notifPrivacy`: `full` / `sender` / `stealth` |
| Local security events (walk-by guard, screen shield) | **On-device only** | `logLocalSystemEvent` — never sent to the server |
| Walk-by guard camera frames | **On-device only** | detection in the browser; nothing is uploaded |

## Calls

| Data | Status | Notes |
|---|---|---|
| Call records | Stored (signalling metadata) | caller, callee, start/end, outcome |
| Audio / video | **Peer-to-peer, encrypted (DTLS-SRTP)** | never traverses the server unless both peers are behind symmetric NAT and a TURN relay is used; relayed media is still encrypted and the relay cannot decrypt it |
| IP addresses during calls | See limitation | `ipShield` drops private host candidates; public IPs are still visible in STUN-reflexive candidates. Full hiding requires relay-only transport (`docs/SECURITY-PROPERTIES.md`) |

## Team workspaces

| Data | Status | Notes |
|---|---|---|
| Team name, slug, member handles | Stored | visible to the team |
| Member password hashes | Stored (scrypt) | `TeamMember.passwordHash` |
| Member public keys, password-sealed private keys | Stored (ciphertext) | `docs/TEAMS-E2EE.md` |
| Channel-key wraps | Stored (ECIES ciphertext) | the server cannot open a channel key |
| Message bodies | **Stored as ciphertext** (`e2ee-v1`) once the workspace is unlocked; legacy pre-E2EE rows remain at-rest sealed | `TeamMessage.bodyFormat` |
| Manager audit log | Stored | membership, credential and key-epoch events — **never message content** |

## Backups and durability

| Data | Status | Notes |
|---|---|---|
| Vault mirror (`data/`, Postgres) | Encrypted at rest with the deployment key; contains ciphertext, hashes and sealed vaults | `scripts/pg-vault-bridge.mjs` |
| Credential-bearing mirror files in git | **Not committed** (fixed 2026-12-26, audit ISA-001) | `docs/GITHUB-VAULT-EXPOSURE.md` |

## Push notifications

Web Push payloads are encrypted with the subscription's keys (RFC 8291). The
payload content follows `settings.notifPrivacy`; in `stealth` mode it carries
no sender or text. The push service still learns that *a* notification was
sent to *a* subscription endpoint (that is inherent to Web Push).

## Logging

Application code does not log message bodies, keys, passwords or IP
addresses. Security events (`SecurityEvent`) record the actor, the action
type and a short detail string — for example `RELEASE_DOWNLOAD_DENIED` or
`LOGIN_LOCKOUT` — never secrets. API errors are logged by status and route.

## Limitations (honest)

- The server can build a **social graph** (who communicates with whom, how
  often, from which device class). Sealed sender / metadata-free routing is
  not implemented.
- Traffic analysis (timing, size) is possible at the network level by anyone
  observing the connection; use a VPN or Tor if that matters to you.
- Presence and read receipts reveal activity to your contacts when enabled.

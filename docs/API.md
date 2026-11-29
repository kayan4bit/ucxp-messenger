# UCXP MESSENGER — API REFERENCE

_All routes same-origin only, session-cookie or `Authorization: Bearer` auth,
`assertSameOrigin` + body bounds + rate limits where noted. Error shape:
`{ error: string }` with 4xx/5xx status. Verified against the running app._

## Auth
| Route | Method | Purpose |
|---|---|---|
| /api/auth/register | POST | create account (device-token ban gate, key transparency append) |
| /api/auth/login | POST | password stage → session OR `{totpRequired, loginToken}` when 2FA on; new-device Web-Push alert |
| /api/auth/totp | GET/POST | GET status; POST action=setup/enable/disable/verify-login (RFC 6238) |
| /api/auth/logout | POST | revoke current session |
| /api/auth/me | GET | session bootstrap payload |
| /api/auth/pair/{request,poll,lookup,approve,deliver} | POST/GET | QR scan-to-sign-in device pairing (ECIES-sealed vault transfer) |
| /api/sessions | GET/DELETE | list active sessions / revoke all others |
| /api/sessions/[id] | DELETE | revoke one session |

## Privacy system (new)
| Route | Method | Purpose |
|---|---|---|
| /api/privacy | GET | `{server, client}` privacy state (row auto-created) |
| /api/privacy | PUT | whitelist update: booleans (searchVisible/showOnline/showLastSeen/showAvatar), audiences (whoCanMessage/whoCanCall/whoCanInvite), clientPrefs merge; logs `PRIVACY_CHANGED` |
| /api/privacy/blocks | GET/POST/DELETE | list / block / unblock (POST validates target exists, refuses self) |
| /api/auth/totp | (above) | 2FA |

**Enforcement wired into existing routes (server-side, verified):**
- `POST /api/conversations` — blocks + whoCanMessage (DIRECT) + whoCanInvite (GROUP) → 403
- `POST /api/conversations/[id]/messages` — blocks (any member) + whoCanMessage (DIRECT) → 403 before storage
- `POST /api/push/call-ring` — per-target blocks + whoCanCall → filtered fanout / 403
- `POST /api/conversations/[id]/members` — blocks + whoCanInvite → 403
- `GET /api/users` — searchVisible filter + block-filter + batch avatar/lastSeen stripping
- `GET/POST /api/status` — audience excludes blocked pairs (either direction)
- `POST /api/auth/login` — TOTP branch + new-device push alert + SecurityEvents

## Users / contacts
| Route | Method | Purpose |
|---|---|---|
| /api/users | GET | directory search (ranked, privacy-filtered) |
| /api/users | PATCH | own profile + settings whitelist merge |
| /api/users/[id] | GET | profile + mutual groups (viewer-privacy stripped) |
| /api/contacts | GET/POST/DELETE | personal address book (block-gated) |

## Conversations / messages
| Route | Method | Purpose |
|---|---|---|
| /api/conversations | GET/POST | list (touch lastSeen) / create (gates above) |
| /api/conversations/[id] | GET/PATCH/DELETE | detail / rename-avatar / disband |
| /api/conversations/[id]/messages | GET/POST | history (expired purge) / send (member+gates+rate 60/min+TTL validation+media ownership) |
| /api/conversations/[id]/messages/[messageId] | DELETE | retract EVERYONE/ME |
| /api/conversations/[id]/keys | GET/POST | wrapped room-key exchange |
| /api/conversations/[id]/read | POST | read receipt |

## Media
| Route | Method | Purpose |
|---|---|---|
| /api/media | POST | inline ≤5MB (encrypted) |
| /api/media/[id] | GET | owner-or-co-member access control |
| /api/media/init·chunk·finalize | POST | 5 GB chunked pipeline |
| /api/media/gifs(+)/fetch | GET | proxied GIF search (SSRF allowlist, IP-hidden) |

## Status / security / misc
| Route | Method | Purpose |
|---|---|---|
| /api/status | GET/POST | 24 h statuses (12/h cap, blocked-aware audience) |
| /api/security/monitor | GET | lockdown state + sessions + events |
| /api/security/events | GET | own audit trail |
| /api/security/breaches | GET | HIBP by domain (never sends user email) |
| /api/account/data | GET | My-Data counts |
| /api/account/durability(+)/export | GET/POST | durability status / .ucxpaccount export |
| /api/account | DELETE | password-reauth full wipe + DELETED tombstone |
| /api/key-backup | GET/POST/PUT | passphrase key backup |
| /api/key-transparency | GET | auditable key chain |
| /api/moderation/report | POST | 6/6 consensus → server re-validation → ban |
| /api/moderation/review | POST | transient LLM review (never persisted) |
| /api/push/config·subscribe·call-ring | GET/POST | web-push plumbing |
| /api/stats | GET | public `{registered, online}` |
| /api/owner/audit·unban | GET/POST | owner console |

## Rate limits (selected)
login 30/15min IP + 10/15min identifier · messages 60/min · call-ring 12/min ·
users search 30/min · community create 10/min · export 5/min · status 12/h ·
gif proxy 30/min · totp-login 10/10min.

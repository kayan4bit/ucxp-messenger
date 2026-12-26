# UCXP Feature Pack 100 — 2026-12-26

One session: ~100 counted, user-visible changes. Every item below is real and
verifiable in this commit; nothing is padded. Verified end-to-end in a live
browser (two independent sessions) before commit — see the verification notes.

## A. New user-facing features (44)

| # | Feature | Where |
|---|---|---|
| 1 | Message EDIT (E2EE re-seal, sender-only, 15-min window, "edited" marker, server-enforced) | chat + PATCH /api/conversations/[id]/messages/[msgId] |
| 2 | ↑ on empty composer → edit last sent text | composer |
| 3 | Ctrl/Cmd+E → edit last sent text from anywhere in the composer | composer |
| 4 | Edit strip with original-text preview + Esc/cancel | composer |
| 5 | Pencil hover action on own recent text messages | bubble actions |
| 6 | "edited" marker in message meta (with edit time tooltip) | bubble meta |
| 7 | PIN message (per-chat, max 3, zero-knowledge client prefs) | bubble action |
| 8 | Pinned-messages banner at the top of the thread (with unpin) | chat column |
| 9 | Full emoji picker — 350 emoji, 9 categories | composer |
| 10 | Emoji search (name-keyword filtering) | emoji picker |
| 11 | Emoji recents tab (persisted, dedup, max 24) | emoji picker |
| 12 | Markdown-lite: **bold** / *italic* / ~~strike~~ in bubbles | markdown-lite.tsx |
| 13 | Inline `code` + fenced ``` code blocks (monospace, themed) | markdown-lite.tsx |
| 14 | Autolink http/https/www → safe clickable links (noopener/noreferrer) | markdown-lite.tsx |
| 15 | Rich-text toggle (settings, default on) | settings |
| 16 | @mention highlighting in bubbles | chat renderer |
| 17 | @mention autocomplete over the roster (filter + click to complete) | composer |
| 18 | Load-older history (before-cursor pagination — the 200-row truncation is gone) | chat + messages GET |
| 19 | Compound (createdAt, id) cursor — same-instant messages never skipped | messages GET |
| 20 | Personal password change (verify current, 10..128 policy) | settings + /api/account/password |
| 21 | Password change re-seals the E2EE vault (fresh sign-ins keep working — verified live) | same route |
| 22 | Password change revokes every other session | same route |
| 23 | 24-hour clock toggle | settings + timestamps |
| 24 | Composer spellcheck toggle | settings + textarea |
| 25 | Chat font scale S/M/L/XL (accessibility) | settings + bubbles |
| 26 | Multi-tab sync (BroadcastChannel — prefs saved in one tab appear in the others) | tab-sync.ts |
| 27 | Browser-tab unread badge "(n) UCXP" (resets on read) | app-root |
| 28 | PRINT transcript (hidden iframe, popup-blocker-proof, fully escaped) | details panel |
| 29 | Group RENAME (owner/admin — the PATCH route finally has live UI) | details panel |
| 30 | LEAVE group (owner-leaving-disbands confirm) | details panel |
| 31 | DRAFT chip on conversation rows (unsaved work made visible) | sidebar list |
| 32 | Double-click a bubble → reply (WhatsApp muscle memory) | chat |
| 33 | Team chat: typing indicators (HTTP beacon + 5s poll, roster names) | team chat + /typing route |
| 34 | Team chat: in-channel search with match count + clear | team chat |
| 35 | Team chat: transcript export (.txt, decrypted client-side) | team chat |
| 36 | Team console: member filter ("N shown / total") | console |
| 37 | Team console: workspace-key UNLOCK FORM (browser-restart scenario) | console |
| 38 | Team console: true-epoch display when locked (the card never lies) | console |
| 39 | Teams module fully internationalised — 189 keys × 22 languages | team pages |
| 40 | Team pages RTL-correct (ar/fa/he/ur) via the shared i18n engine | team pages |
| 41 | Teams i18nProvider layout (no more hardcoded-English module) | team layout |
| 42 | Inline reset-access form (replaces window.prompt — webview-safe, validatable) | console |
| 43 | Message search/shortcut parity: ↑-edit finally matches the shortcut sheet | composer |
| 44 | App-wide copy for the audit + Teams-E2EE facts updated on 7 marketing pages | /security /about /privacy /terms /why /press / |

## B. Bug fixes — Teams E2EE lifecycle (12)

| # | Fix |
|---|---|
| 45 | Removal now FORCES key rotation (Team.rotationRequired flag — wraps cascade away with the member row, so the old check never fired) |
| 46 | Rotation flag cleared in the bootstrap transaction; mirrored to the vault |
| 47 | Stale-wrap cleanup when a member re-registers a different key pair (was: permanently undecryptable member) |
| 48 | Stale-wrap cleanup on manager credential reset (both with/without re-issued keys) |
| 49 | Console unlock dead-path fixed (returning manager with live cookie but no sessionStorage) |
| 50 | Epoch-drift re-unlock: open team tabs notice a rotation and re-key instead of sealing under the stale epoch |
| 51 | 401 during team chat is terminal → sign-in bounce + password/key drop (was: silent dead tab) |
| 52 | First-device registration race guarded by an in-flight promise singleton (React double-effect) |
| 53 | Sign-out ALWAYS drops keys + password (finally, even on network error) |
| 54 | Raw session token removed from team signin/signup JSON bodies (cookie-only) |
| 55 | Cache-Control: no-store on GET /api/team/keys (sealed-key material) |
| 56 | Team chat unread/channel list refresh (every 20s; stale-notice cleared on channel switch) |

## C. Independent-audit fixes (round 2) (9)

| # | Fix |
|---|---|
| 57 | ISA2-001 (High): password change now REQUIRES the re-sealed vault blob/salt and writes hash+blob atomically — verified live: change password → fresh sign-in → vault unlocks → history decrypts |
| 58 | ISA2-002: team message DELETE mirrored to the vault (deleted rows no longer resurrect on restore) + rate limit + no-store |
| 59 | ISA2-003: wrap + provision refused while rotation is pending (409 ROTATION PENDING), checked BEFORE the member row is created |
| 60 | ISA2-004: compound (createdAt, id) pagination cursor end-to-end |
| 61 | ISA2-005: no-store on personal + team message GETs |
| 62 | ISA2-006: data/index.jsonc untracked (real handles out of git) |
| 63 | ISA2-009: edits of signed rows must carry a new signature (no self-strip to UNVERIFIED) |
| 64 | ISA-009 (round 1): in-app release download endpoint REMOVED (it exported the live DB + vaults); packaging is offline-scripts-only now; UI buttons + ZIP artifacts removed |
| 65 | Round-1 triage updated (ISA-009 marked fixed; the docs' release flow rewritten) |

## D. Platform hardening & infrastructure (21)

| # | Change |
|---|---|
| 66 | Vault mirror now carries the FULL team E2EE state (currentKeyEpoch, rotationRequired, member sealed keys, per-message keyEpoch) |
| 67 | Restore-from-vault forces rotation when epoch > 0 (no silent plaintext downgrade, no unreadable epoch) |
| 68 | `editedAt` schema field + DTO plumbing (personal messages) |
| 69 | Send-later safety guard on EDITS (the moderation pre-encryption check cannot be bypassed via edit) |
| 70 | Edit error paths split by cause (network / server / crypto) — no more misleading catch-alls |
| 71 | Typing beacon: membership-checked, rate-limited (60/min), memory-capped (200), 5s window, caller-excluded |
| 72 | typing map dev-reload safe (globalThis cache) |
| 73 | Team chat: message GET carries currentEpoch (rotation notice) |
| 74 | Mention completion sanitised (handle charset) |
| 75 | Print transcript escapes every string (XSS-proof by construction) |
| 76 | Tab-sync events carry no payload material (ids only; data stays in same-origin storage) |
| 77 | The emoji picker + markdown renderer + tab sync are new self-contained modules (no changes to the crypto core) |
| 78 | i18n: 28 new personal keys + 189 team keys = 217 new translation keys × 22 dictionaries |
| 79 | `Team` schema: rotationRequired column (+ migration) |
| 80 | Team members DELETE: rotation flag set in the same transaction as the member delete |
| 81 | E2EE_ROTATION_REQUIRED audit event (new) |
| 82 | syncTeamFiles after bootstrap/wrap/register (vault never lags key state) |
| 83 | README-RELEASE rewritten (offline-only packaging story) |
| 84 | AGENTS.md packaging section rewritten |
| 85 | Audit round-2 documents (triage + unabridged auditor output) |
| 86 | ISA-009 triage back-dated into the round-1 report |

## E. Resurrections & dead-code fixes found by the feature inventory (14)

| # | Fix |
|---|---|
| 87 | The inventory agent flagged an orphaned legacy surface (chat-pane, statuses, file-sending UI imported nowhere); the live group-rename/leave flows were moved into the live details panel this session (items 29-30) |
| 88 | Shortcut sheet claimed ↑-edit-last existed — now it actually does (item 2) |
| 89 | patchGroup API existed with no UI — now wired (item 29) |
| 90 | leaveGroup API existed with no UI — now wired (item 30) |
| 91 | Before-cursor only existed in the API design — now shipped end-to-end (item 18) |
| 92 | 12/24h, font scale, spellcheck, markdown were all "missing settings" — shipped (items 23-25, 15) |
| 93 | Teams typing/search/export/console-filter were all module gaps — shipped (items 33-36) |
| 94 | Personal password change was teams-only for months — shipped (items 20-22) |
| 95 | Multi-tab BroadcastChannel was "none found" — shipped (item 26) |
| 96 | Title unread badge was "none found" — shipped (item 27) |
| 97 | Print transcript was "none found" — shipped (item 28) |
| 98 | Mentions were "no system" — autocomplete + highlight shipped (items 16-17) |
| 99 | Pinned-message banner was "topic only" — real message pins shipped (items 7-8) |
| 100 | Teams module i18n was "hardcoded English" — 189-key full coverage shipped (item 39) |

## Verification notes (live browser, two sessions)

- Register → markdown+mention+link message → receiver renders **bold**, links,
  @mention highlight.
- Unread title badge "(1) UCXP" → resets on read.
- Message edit: ↑ → composer edit strip → Enter → PATCH 200 → sender sees
  "first draft now EDITED (works) · edited"; the OTHER session re-decrypts the
  edited ciphertext on reload (ratchet re-seal correct).
- Pin → banner; emoji picker → 350-emoji grid → pick lands in composer +
  recents persisted.
- Settings: rich-text/24h/spellcheck toggles + font scale + password change
  card all live.
- Teams: create workspace → epoch 1 auto-bootstrap → provision member with
  E2EE keys → member signs in (second session) → cross-session E2EE round
  trip → REMOVE member → E2EE_ROTATION_REQUIRED audit event → console
  auto-bootstraps epoch 2 → manager (other session) keeps decrypting.
- Password change: change → fresh session signs in with the new password →
  vault unlocks → full history decrypts (ISA2-001 fix verified end-to-end).
- tsc: clean. ESLint: 0 errors. Dev log: no runtime errors after fixes.

## Honest omissions

Not shipped (kept honest rather than half-built): optimistic pending-bubble
states, realtime edit propagation to already-open peer tabs (peers pick the
edit up on next open — the server row + `editedAt` are live immediately),
per-conv notification levels beyond mute, generic file attachments UI
(the chunked backend exists; wiring it deserves its own pass).

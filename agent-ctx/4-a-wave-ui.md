# Task 4-a — SUPER-APP WAVE composer tools + bubble renderers (work record)

Agent: 4-a (wave-ui) — scope honored: ONLY `src/components/ucxp/chat-pane.tsx` and `src/components/ucxp/chat-bubble.tsx` were edited. No i18n dicts, no store.ts, no chat-sidebar, no new source files. No lint run (main agent owns it). Verified with `bunx tsc --noEmit` → **0 errors**. Dev server compiles clean (`✓ Compiled` in dev.log).

## chat-pane.tsx (composer)

- **Tools button + tray**: `LayoutGrid` round button (44px, left of FileUp, mirrors GIF-button active style) toggles a horizontal scrollable tray strip above the composer row (`erk-scroll mb-2 flex gap-1.5 overflow-x-auto`). Tray pills: bg-erk-surface, ALL-CAPS 11px NDotText labels, 44px tall, erk-red accents while active/in-flight.
  - INK (`Droplets`) / BURN (`Flame`): seal the current draft via `sendInk(draft, selectedTtl, replyTo?.id ?? null)` / `sendBurn(...)` through a shared `sendDraftAsKind` helper that mirrors `doSend` cleanup exactly (clears draft, replyTo, persisted drafts map, textarea height, typing state). Disabled when draft empty; `kindBusy` state highlights the pill in erk-red while the send is in flight.
  - CAPSULE / POLL / ROLL / WALLET open their dialog and close the tray.
- **Dialogs** (fixed-overlay sheets copying the image-preview pattern: `fixed inset-0 z-[95] ... backdrop-blur-md` + `erk-modal-in w-full max-w-md rounded-3xl border border-erk-line bg-erk-surface p-4 shadow-2xl`; close on backdrop click, X, and Escape via shared `ToolModalShell`):
  - `CapsuleDialog`: 4000-char textarea prefilled with draft, presets 30 MIN / 1 HOUR / 6 HOURS / 24 HOURS / 1 WEEK (epoch = Date.now()+ms at pick time, selected pill filled erk-red), resolved absolute unlock shown with date-fns `MMM d · HH:mm` via `capsule.locked {{time}}`, seal → `sendCapsule(text, ts, selectedTtl, null)` → onSent() clears draft.
  - `PollDialog`: question + dynamic options (start 2, add to 6, X remove guarded to ≥2), send disabled unless question + ≥2 non-empty → `sendPoll`.
  - `RollDialog`: three large square buttons COIN (`Coins`) / D6 / D20 (`Dices`) → `sendRoll('coin'|'dice', sides)` → close on success, DotSpinner on the busy button.
  - `WalletDialog`: amount input (number, step 0.01, min 0.01, "10.00"), EUR/USD/GBP pill toggles (default EUR), "I OWE THEM"/"THEY OWE ME" direction pills, optional note → `sendIou('add', Math.round(amount*100), currency, who, note)`. Live balance chip computed by top-level `computeWalletTotals()` helper over `thread.messages` + `thread.plaintext` (exact semantics from spec: sender-relative `who`, settle pays down what the SENDER owes, clamped at 0), plus SETTLE UP button → `sendIou('settle', max(0, iOwe-theyOwe), currency, 'me', 'settle')`, disabled at 0; dialog stays open so the balance updates live. `formatCents()` = `(cents/100).toFixed(2) + ' ' + currency`.
- **Voice notes** (store's `sendVoice` was unwired): when `draft.trim()===''` and no upload in flight a Mic button replaces the send button; send button returns whenever draft non-empty. Tap mic → `getUserMedia({audio:true})`; recording strip REPLACES the composer row: `erk-rec-dot` pulsing dot, `chat.recording` label + tabular elapsed timer, STOP (`Square`, stop+send) and DISCARD (`Trash2`, cancel). AnalyserNode samples `getByteTimeDomainData` RMS into a rolling 2..100 array every 100ms; MediaRecorder prefers `audio/webm` (opus codec) else default; on stop: Blob from chunks, tracks stopped, min 500ms guard (toast `chat.voiceTooShort`), `sendVoice(blob, durationMs, downsampleWave(...), selectedTtl, replyTo?.id ?? null)`. Errors: `chat.voiceUnsupported` (API missing), `chat.voiceDenied` (mic failure). Hard cap 120s auto-send (protects the 8MB seal). Cleanup on unmount AND on activeId change (recording cancelled, tracks stopped, AudioContext closed); dialogs/tools also reset on conversation switch.
- **Thread filtering**: `visibleMessages` now excludes `REACTION`, `VOTE`, `SIGNAL` (mirrors the erkama pane's filter-chain pattern, extended per spec).
- **Reply/quote previews**: new `previewForKind()` helper used in BOTH `resolveQuote` and the bubble `onReply` handler — `{t:'ink'|'capsule'|'burn'|'poll'|'roll'|'iou'}` → the `preview.*` i18n labels, `{t:'voice'}` → 'VOICE'; secret text of ink/capsule/burn never leaks; kind-level fallback covers not-yet-decrypted envelopes.

## chat-bubble.tsx (renderers)

- Tolerant `parseKindPayload<T>()` (JSON.parse + `t` discriminator) + payload interfaces; renderers are hook-safe components instantiated in the content chain (memo comparator untouched, still compares refs).
- **INK**: incoming text `blur-md`/`select-none` + centered `bg-black/60` chip `ink.hold`; pointerdown/up/leave/cancel reveal; own messages always revealed + small `preview.ink` badge chip; keyboard tabIndex=0, Enter/Space reveals 2.5s; reveal gets a subtle `erk-fade-up` flash (key-swap remount).
- **CAPSULE**: locked panel (Lock icon with `erk-blink` shimmer) showing `capsule.locked {{time}}` (date-fns `MMM d · HH:mm`) + `capsule.unlockIn {{time}}` where time = `HH:MM:SS` or `2D 03:04:05` (`formatCapsuleRemain`); interval ticks ONLY while locked; after unlock: text + tiny Unlock `preview.capsule` badge.
- **BURN**: incoming starts as EyeOff box with `burn.tapHold` + `burn.note` caption; pointerdown reveals text, fires `sendBurnAck(message.id)` once (ref-guarded), starts 10s melt countdown (`burn.meltIn {{secs}}`); at 0 → MELTED panel (Flame, dimmed, non-interactive) persisted in localStorage `erkama.melted.<myUserId>` (checked at init → reload stays melted; melted check runs BEFORE any text render so text can never resurrect). Own burns: text + `burn.note` badge, no melt. Keyboard Enter/Space reveals.
- **POLL**: subscribes to `threads[conversationId].messages` + `.plaintext` inside the bubble; tallies kind-VOTE envelopes for the poll's qid (latest vote per senderId wins); option rows (min 44px) with bg fill bar (bg-erk/20, bg-erk-red/30 for my vote), erk-red border on my latest vote, per-option count; tap → `sendVote(qid, idx)`; footer `poll.votes {{n}}` + `poll.tapToVote`; malformed/empty-options poll falls back to raw text.
- **ROLL**: coin → NDotText HEADS/TAILS + `Coins`; dice → large value + `Dices` + `D{n}` label; `roll.played {{value}}` caption; VERIFY button recomputes SHA-256(`${salt}|${value}`) via `crypto.subtle.digest` and compares to commit → `roll.verifyOk` (text-erk) / `roll.verifyBad` (text-erk-red), DotSpinner while computing.
- **IOU**: ledger-card with Wallet icon, big bold amount + currency; op=add direction chip (own: who==='me'→`wallet.youOwe` else `wallet.owesYou`; incoming inverted); op=settle → `wallet.paid {{amount}}` + CheckCheck; note as small caption. Malformed payload falls back to raw text.

## Deviations (minor, deliberate)

1. Voice note hard cap of 120s auto-send (spec didn't specify a max; protects the store's 8MB seal — mirrors the sibling erkama pane).
2. The ucxp pane had NO existing REACTION exclusion, so the new filter chain excludes REACTION alongside VOTE/SIGNAL (mirrors the erkama filter chain; REACTION bubbles previously rendered as raw JSON garbage in ucxp).
3. Ink badge chip uses `t('preview.ink')` ("SECRET INK") and capsule badge `t('preview.capsule')` for i18n consistency instead of hardcoded "INK"/"TIME CAPSULE" literals.
4. RollDialog footer caption "SHA-256 COMMIT PROOF" is hardcoded English (no i18n key exists; matches the store's English toast style).
5. Secondary inline controls (roll VERIFY button, wallet SETTLE chip) are h-8/h-9 like the existing h-7 bubble action buttons; all primary interactive elements (tray pills, dialog buttons, poll rows, composer buttons, rec-strip buttons) are 44px.

## Verification

- `bunx tsc --noEmit` → zero errors (ran twice during development).
- dev.log shows clean `✓ Compiled` after edits; `GET / 200`.

## For the next agent

- `sendVoice` is now reachable from the UI; sidebar lastMessage previews for FILE/voice envelopes are still raw JSON in chat-sidebar (out of my scope).
- `computeWalletTotals()` in chat-pane.tsx is reusable if a pinned balance chip is ever wanted in the header.
- Poll votes need VOTE envelopes to decrypt for the same thread — they arrive via the normal ratchet path, no extra plumbing needed.

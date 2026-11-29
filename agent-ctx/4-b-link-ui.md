# Task 4-b — QR LINK UI (scan-to-sign-in) — Work Record

Agent: 4-b (UI code-writing)
Scope honored: ONLY `link-qr-panel.tsx` (new), `link-scanner.tsx` (new), `sign-in.tsx` (surgical), `settings-sheet.tsx` (surgical). Did NOT touch i18n dicts, store.ts, api.ts, contracts.ts, or any other file.

## What was implemented

### 1. `src/components/ucxp/link-qr-panel.tsx` (NEW — joining device)
- Default export `LinkQrPanel` ('use client'). Flow: `generateLinkKeypair()` → `linkFragOf()` → `api.pairRequest({linkPub, deviceToken: await getDeviceToken()})` → QR + code, then `api.pairPoll(code)` every 2 s.
- QR: `QRCodeCanvas` (qrcode.react 4.2.0), `value=makeLinkQrPayload(code, frag)`, `size=200`, `includeMargin={false}`, wrapped in `rounded-lg bg-white p-3` (dark-on-white scannability) with `role="img"` + aria-label.
- Scanning beam: minimal inline `<style>` keyframes (`ucxp-link-beam`), 2 px Nothing-red (#D71921) gradient bar animating top 6% → 94% over the white QR box.
- 8-char code under the QR: `font-ndot text-2xl tracking-[0.35em]` + `link.codeLabel` / `link.manualHint` / `link.hint`.
- 1 s countdown (mm:ss) to `expiresAt`; on zero → `link.expired` + `link.refresh` button that restarts with a fresh ephemeral keypair.
- Poll loop: PENDING keeps waiting (DotSpinner + `link.waiting`); EXPIRED auto-restarts; APPROVED → clears interval via state change, shows `link.approved`, then `await useErkama.getState().linkFinish(payload, kp)`. linkFinish errors → `pushToast('error', msg)` + full flow restart.
- Guards: `runRef` session id (stale keypair/request/poll can never advance a newer session), `handledRef` double-advance flag (APPROVED processed once), interval+stale-guard cleanup on unmount, and loop stop when `phase === 'app'`.
- Phases: `boot | ready | approved | expired | error` (error shows message + NEW CODE).

### 2. `src/components/ucxp/link-scanner.tsx` (NEW — trusted device)
- Default export `LinkScanner({ onClose })` — fixed overlay copied from chat-pane sheet pattern: `fixed inset-0 z-[95] ... bg-erk-bg/75 p-4 backdrop-blur-md` + `erk-modal-in w-full max-w-md rounded-3xl border border-erk-line bg-erk-surface p-4 shadow-2xl` (+ max-h/`erk-scroll`), backdrop-click + Escape close, X button.
- State machine `input → confirm → working → done`:
  - **input**: `link.scanTitle`/`link.scanHint`; BarcodeDetector feature-detected via locally-typed structural shim (`new window.BarcodeDetector()`) — START CAMERA (`link.scanStart`) → `getUserMedia({video:{facingMode:'environment'}})` into rounded-lg max-h-64 preview; 400 ms `detector.detect(video)` in try/catch; QR hit → `parseLinkQrPayload` → null toasts (throttled 1.5 s) and keeps scanning; STOP CAMERA (`link.scanStop`) while running; if unsupported/construct-throw → `link.scanNoCamera` + manual-only. Manual input always present: uppercase 8-char ErkInput, `isValidLinkCode` validation, Enter submits.
  - **confirm**: `api.pairLookup(code)` → `await linkFragOf(res.linkPub)` vs `res.frag`: mismatch → `link.fragBad` red (approve disabled); match → `link.fragOk` ErkBadge + `link.confirmExpires {{secs}}` 1 s countdown; dialog shows `link.confirm`, big code, APPROVE (`link.approve`, danger/lg, disabled when frag bad or expired) + cancel (`common.cancel`) → back to input.
  - **working**: `link.working` + DotSpinner; `linkApproveAndDeliver({code, linkPub})` → true → done; false → input (store toasted internally).
  - **done**: CheckCheck icon + `link.linked` + close (`common.close`).
- Signed-out guard renders `link.notAllowed`. Camera hygiene: every transition out of scanning (detect hit, manual submit, cancel, approve, close) and unmount stops all MediaStream tracks.

### 3. `sign-in.tsx` (EDIT — 6 surgical hunks)
- Line ~25: `type Mode = 'signin' | 'register' | 'link'`.
- Line 23: added `import LinkQrPanel from '@/components/ucxp/link-qr-panel'`.
- Mode tabs grid: `grid-cols-2` → `grid-cols-3`; third tab button (`t('link.tab')`, identical classes to siblings with `border-l border-erk-line`, active `bg-erk-invert`).
- Form conditionally replaced (tab row stays visible): `mode === 'link' ? <div className="mt-5"><LinkQrPanel /></div> : <form …>` — form contents byte-identical.

### 4. `settings-sheet.tsx` (EDIT — 5 surgical hunks)
- Lucide import: added `QrCode`; added `import LinkScanner from '@/components/ucxp/link-scanner'`.
- `SettingsBody`: added `const [linkOpen, setLinkOpen] = useState(false)` under the `// ── security ──` block.
- Security section: new `ErkSettingRow` directly after the KEY SHIELD row (exact sibling pattern): title `t('settings.linkDevice')`, QrCode icon + `SCAN QR` ErkButton (size="sm" ghost) → `setLinkOpen(true)`.
- Root of `SettingsBody` return: `{linkOpen ? <LinkScanner onClose={() => setLinkOpen(false)} /> : null}` (z-[95] renders above the settings ErModal z-[90]).

## Design language
Nothing-OS throughout: NDotText headings, font-ndot labels/codes, hairline `border-erk-line`, `bg-erk-surface`, #D71921 accents (beam, danger approve, alerts), DotSpinner/ErkBadge/ErkButton/ErkInput primitives, no emoji, no blue/indigo, aria-labels on all buttons, dialog/aria-modal semantics.

## Verification
- `bunx tsc --noEmit` (cwd /home/z/my-project): **0 errors in all 4 touched files and everything else**.
- The only remaining tsc errors (5 × TS2740) are in `src/lib/i18n/dicts/{ar,de,nl,ru,tr}.ts` — **pre-existing, unrelated to task 4-b**: `en.ts` gained 81 keys in the current wave (link.*, tools.*, capsule.*, …) and the 5 non-English dicts were never extended. Verified by stash-probe (errors identical with my edits removed). Scope explicitly forbids me to touch i18n dicts → needs the i18n owner. No runtime breakage for the new UI: `t()` falls back to the English dict per key (`LOOKUPS[lang][key] ?? EN_LOOKUP[key]`).
- Dev server log: compiles clean, routes 200.

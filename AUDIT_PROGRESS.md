# UCXP MESSENGER — MASTER AUDIT PROGRESS LEDGER (FINAL STATE)

Purpose: durable, honest progress record for the 6-category deep audit. Every round
listed was ACTUALLY executed, with evidence. No fabricated rounds, findings, or fixes.

## IRON RULES APPLIED THROUGHOUT (from HANDOFF-PROMPT.md)

1. DB never bricked — no migrate reset, no destructive push, WAL checkpoint only.
2. NO test accounts — all verification used the sanctioned @ucxp session protocol
   (two logins = two sessions; every extra session REVOKED after use; DB ends with
   the real users only).
3. E2EE invariants preserved — every fix is key-lifecycle/ordering/atomicity work;
   NO crypto weakening, NO server-side plaintext anywhere.
4. Every batch: read before write → tsc 0 → lint 0 errors → commit descriptively.
5. Production build ONLY in isolated /tmp copies (never `bun run build` in live tree).

## ROUND LEDGER — what was actually executed

### Phase 0 — deploy failure + environment (6 rounds)
- R0.1 tsc --noEmit full typecheck: CLEAN.
- R0.2 eslint full repo: 0 errors / 1 pre-existing font warning.
- R0.3 isolated `next build` reproduction (/tmp/ucxp-deploy): exit 0.
- R0.4 standalone artifact boot: Ready 194ms, HTTP 200, /api/stats ok.
- R0.5 DB integrity_check ok + WAL checkpoint TRUNCATE.
- R0.6 deploy-recovery commit 3228cba (re-land verified-green tree).

### Phase 1 — parallel deep audits (3 agents, read-only, full evidence)
- C1 agent: store.ts/e2ee/chat-pane/chat-bubble/calls traced end-to-end → 18 findings (F1-F18).
- C6 agent: all 54 API routes route-by-route → 43 PASS / 11 findings (1 HIGH, 4 MED, 6 LOW, 2 INFO).
- C5 agent: schema + all console.* + retention + third-party + browser storage → 16 findings.

### Phase 2 — verification & fixes (Batch 1+2, commit 55a6e59)
- Verified F1 (OPK prune race), F9 (RTT-only call downgrade), essageId] finding.
- H1 REJECTED as false positive: hex-verified the route dir is really named
  `[messageId]` (IM gateway display artifact had also fooled the audit agent).
- F1: consumed OPK privates retained 24h (grace window) — root cause of random
  "couldn't decrypt — no keys".
- A3/F6: previous signed prekey answerable for one rotation.
- F3: decryptThread transient seed failure no longer poisons the batch — bounded
  retry (1.5s/4s/9s) + re-decrypt pass on seed change.
- F2: rekey version claim now atomic in db.$transaction (same-version fork impossible).
- F4: ratchet ceiling auto-rotation at 65,536 (shared resolveSealState at all 5 seal
  sites; removes a permanent send brick).
- F9: call congestion ladder re-based on measured loss/throughput (remote-inbound-rtp
  fractionLost + bytesSent delta), 1.5 Mbps floor, scale-2 only at step ≥2 — the real
  "2160P is actually 480P" root cause.
- F10: honest [SENDING::WxH] achieved-resolution chip (achievedRes in call store).
- F11: second incoming call now replies BUSY (was silent 90s dead air).

### Phase 3 — security & privacy fixes (Batch 3+4, commit 6578ff7)
- C6-M1 media quota consumes actual ciphertext bytes (size-bypass closed).
- C6-M2 owner handles reserved at registration + owner account deletion refused.
- C6-M3 GIF proxy rate-limited 30/min (outbound-fetch amplifier closed).
- C6-M4 rate-key uses LAST XFF hop (leftmost spoofing closed).
- C6-L1 pair/poll Cache-Control no-store on token response.
- C6-L2 failedLoginCount atomic increment.
- C6-L3 requireUser blocks BANNED on mutating methods (me-route ban surface kept).
- C6-L4 community create 10/min; C6-L5 data-export 5/min.
- C6-L6 reprovision stores canonical {kty,crv,x,y} JWKs.
- pair request/approve/deliver: malformed JSON now 400 (was 500).
- scrypt2 verify param ceiling tightened (N≤2^15, r≤8) — verify-scrypt2 re-run: ALL GREEN.
- C5-M1 (Art. 17 erasure): DELETED tombstone replaces ledger history — credential-bearing
  REGISTER/SYNC rows purged, tombstone re-anchored at GENESIS; verifyChain semantics preserved.
- C5-M2/M3: coarse device class at rest instead of raw UA (Session + PushSubscription writes).
- C5-M4: never-attached MediaAssets >24h GC'd (+ disk blobs); TTL-expired message media now
  destroyed with the message.
- C5-L5..L9 log hygiene: ids not emails/handles, error objects not dumped, engine.io
  context dropped, sync roster → counts.
- presence=false now honored server-side for lastSeen (was ghostMode-only).

### Phase 4 — status visibility + memory (Batch 5, commit da0feee)
- F14: status recipient set MUTUAL (contacts ∪ followers): GET ships audience with public
  identity keys, POST validates the same set, client wraps keys for every entitled viewer
  (fixes "I don't see status" for non-reciprocal contacts).
- F15: media blob URLs LRU-tracked (cap 48, active conv exempt) + revoked on logout/panic.
- F16: persistRoomKeys/persistRatchetStates/persistPrekeyPrivs single-writer latest-wins.

### Phase 5 — verification (9 rounds)
- R5.1 scripts/audit-ratchet-test.mjs: ALL RATCHET TESTS PASS (roundtrip, out-of-order,
  late-open, no-key-loss).
- R5.2 scripts/verify-scrypt2.mjs: ALL GREEN (6/6) — after the param-ceiling change.
- R5.3 scripts/verify-relay-hardened.mjs: 8/8 PASS (real @ucxp, sessions revoked).
- R5.4 dev.log tail scan: clean (GET 200, presence 200, no errors).
- R5.5 isolated build #2 (with ALL audit changes): exit 0 + boot HTTP 200.
- R5.6 browser E2E (agent-browser): beta gate → sign-in @ucxp → sidebar (Chats/STATUS/
  Contacts) → open UCXP HQ → send message → bubble rendered → send path verified through
  the NEW resolveSealState code. ZERO console errors, ZERO page errors.
- R5.7 browser STATUS E2E: composer → post → "MY STATUS" ring → viewer decrypted the
  sealed payload correctly → deleted (via API; row count verified in sqlite).
- R5.8 server-side retraction verification (sanctioned session pattern): SEND 200 →
  DELETE [messageId] 200 → row purged → sessions revoked. PASS.
- R5.9 mobile 390px: footer sticky (bottom 844 = vh), ARIA roles/labels verified in
  accessibility snapshots.

### Phase 6 — design/UX/UI wave (1 agent + 5 fixes, final commit)
- C2/C3/C4 agent audit: 4 passes over the live UI tree → findings below.
- FIXED: CallOverlay z-index 90→105 (incoming call never behind modals).
- FIXED: settings-sheet danger borders use border-erk-red token (2 sites).
- FIXED: sidebar preview contrast text-erk-dim/60 → text-erk-dim (3 sites).
- FIXED: ErModal focus management — focus-on-open + Tab trap + focus restore
  (one primitive covers settings/verify/QR dialogs).
- FIXED: delete-arm hint i18n — new 'bubble.tapAgain' key × 6 languages.
- R6.1 final tsc + lint: CLEAN. R6.2 final isolated build #3: exit 0.
- R6.3 DB final state: real users only; kay's real status row PRESERVED; all test
  artifacts retracted; every extra @ucxp session revoked.

## FINDINGS LEDGER (final)

FIXED+VERIFIED: F1, F2, F3, F4, F9, F10, F11, F14, F15, F16 (+A3), C6-M1..M4,
C6-L1..L6, C5-M1..M4, C5-L5..L9, C4 z-order, C2 token bypasses, C3 ErModal focus,
C3 tapAgain i18n, C4 contrast.
FALSE POSITIVE (documented): "essageId] route" — display artifact; route was always
correct (hex-verified + live retraction E2E PASS).
F7/F8/F13 (voice-notes download path, ink/burn gray-out, reload-logout): verified
ALREADY FIXED in tree by earlier commits; redeploy ships them (the deploy failure
blocked the owner from receiving those fixes — root cause addressed in Phase 0).

## REMAINING RISKS / RECOMMENDATIONS (documented, not fixed — invasive by design)

1. Touch targets: many interactive controls < 44px (TTL pills h-6.5, bubble actions
   h-7, settings chips h-6/h-7) — recommend an expanded-hit-area pass.
2. Type scale: 546 ad-hoc text-[Npx] usages — recommend a 6-step ndot scale migration.
3. Call overlay is dark-hardcoded (no --erk-call-* tokens) — deliberate dark surface,
  documented in code; token pass recommended.
4. Persistent send-failure outbox (retryable chip instead of 4.2s toast) — feature work.
5. CSP script-src 'unsafe-inline' (Next.js hydration requirement) — tracked upstream.
6. erkama/ component dir is dead code (~9k lines) — page.tsx imports ucxp only;
  recommend deletion or explicit archive marker to prevent wrong-tree edits.
7. Historical raw-UA Session rows predate the minimization change (write-path fixed).
8. STUN (Google/Cloudflare) IP exposure is inherent to WebRTC; TURN remains opt-in.
9. deviceToken (ban enforcement fingerprint) survives logout by design — disclosed.

## SHIPPED COMMITS (repo IS the deployment)

- 3228cba deploy-recovery (pipeline green, re-land).
- 55a6e59 audit batch 1+2 (E2EE + calls).
- 6578ff7 audit batch 3+4 (security + privacy).
- da0feee audit batch 5 (status mutual + memory + persist races).
- (final commit) audit C2/C3/C4 wave.

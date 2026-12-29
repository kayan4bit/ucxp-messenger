#!/usr/bin/env python3
"""chat.tsx refactor: extract bubbles to bubble.tsx, add search + empty state,
   fix is-last/unread-divider/loading bugs. Anchored, idempotent-safe."""
import re
import sys

P = "src/components/shell/messages/chat.tsx"
src = open(P, encoding="utf-8").read()
orig = src

# ── 1) imports: drop renderMessageText (moved), add bubble + thread-search
src = src.replace(
    'import { renderMessageText } from "@/lib/markdown-lite";\n',
    "",
)
src = src.replace(
    'import { Avatar, GroupAvatar } from "../chrome";\n',
    'import { Avatar, GroupAvatar } from "../chrome";\n'
    'import {\n'
    '  EmptyThread,\n'
    '  MessageBubble,\n'
    '  fmtDay,\n'
    '  fmtDur,\n'
    '  parseSealed,\n'
    '} from "./bubble";\n'
    'import { ThreadSearchBar } from "./thread-search";\n',
)

# ── 2) drop the moved helpers + ImageBubble + VoiceBubble (fmtTime … VoiceBubble end)
start = src.index("function fmtTime(iso: string): string {")
end = src.index("/* ═══════════════════ composer ═══════════════════ */")
src = src[:start] + src[end:]

# downsampleWave stays (used by the recorder); keep comment intact.

# ── 3) stable EMPTY plaintext map (thread-missing case)
src = src.replace(
    'const VOICE_MAX_MS = 120_000;',
    'const VOICE_MAX_MS = 120_000;\n'
    "// stable empty plaintext map — keeps bubble memo compares cheap when the\n"
    "// thread has not been opened/decrypted yet\n"
    "const EMPTY_PLAINTEXT: Record<string, string | null> = {};",
)

# ── 4) ChatPane: search state + stable bubble callbacks.
#    anchor right after the openedAtRef effect block
anchor = """  React.useEffect(() => {
    if (activeId) openedAtRef.current = Date.now();
  }, [activeId]);"""
addition = anchor + """
  // ── IN-THREAD SEARCH (2026-12-30) — client-side over decrypted plaintext
  // only; the server never learns the query (zero-knowledge by design).
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  React.useEffect(() => {
    setSearchQuery("");
    setSearchOpen(false);
  }, [activeId]);
"""
assert anchor in src, "openedAtRef anchor missing"
src = src.replace(anchor, addition)

# ── 5) stable per-bubble callbacks (so the memo actually holds)
anchor2 = "  const conv = activeId\n    ? conversations.find((c) => c.id === activeId)\n    : undefined;"
assert anchor2 in src, "conv anchor missing"
callbacks = """  // stable bubble callbacks — identity-stable across renders so the
  // memoized MessageBubble children skip re-render on unrelated churn
  const { t } = useI18n();
  const onBubbleReply = React.useCallback(
    (m: MessageDTO, pt: string | null | undefined) => {
      setReplyTo({
        id: m.id,
        name:
          useErkama.getState().users[m.senderId]?.displayName ??
          m.sender?.displayName ??
          "",
        preview:
          typeof pt === "string" && pt
            ? pt.replace(/\\s+/g, " ").slice(0, 80)
            : m.kind === "IMAGE"
              ? t("bubble.photo")
              : t("bubble.encryptedMessage"),
      });
    },
    [t],
  );
  const onBubbleEdit = React.useCallback((id: string, text: string) => {
    startEdit({ id, text });
  }, [startEdit]);
  const onBubbleForward = React.useCallback((id: string, text: string) => {
    setForwarding({ id, text });
  }, []);
  const onBubbleReact = React.useCallback((id: string, emoji: string) => {
    void useErkama.getState().sendReaction(id, emoji);
  }, []);
  const onBubbleTogglePin = React.useCallback(
    (id: string) => {
      const active = useErkama.getState().activeId;
      if (active) applyConvPrefs((p) => toggleMsgPin(p, active, id));
    },
    [applyConvPrefs],
  );
  const onBubbleToggleStar = React.useCallback(
    (id: string) => {
      applyConvPrefs((p) => toggleStar(p, id));
    },
    [applyConvPrefs],
  );
"""
src = src.replace(anchor2, callbacks + anchor2)

# ── 6) search computations + the rewritten map, replacing the old map body
map_start = src.index("        {windowed.map((m, i) => {")
map_end = src.index("        {/* typing indicator */}")
new_region = '''        {/* empty thread — friendly state instead of a silent shell */}
        {visibleMessages.length === 0 && !thread?.loading ? (
          <EmptyThread
            label={t("chat.noMessagesSayHi")}
            sub={
              isGroup ? t("chat.e2eeGroup") : t("chat.e2eeOnlyBetween")
            }
          />
        ) : null}

        {/* search: no-match notice */}
        {searchLower.length > 0 && visibleMessages.length > 0 && searchHits.length === 0 ? (
          <span className="ucxp-day">{t("chat.searchNoMatches")}</span>
        ) : null}

        {(searchLower.length > 0 ? searchHits : windowed).map((m, i, arr) => {
          const prev = arr[i - 1];
          const next = arr[i + 1];
          const showDay =
            !prev ||
            new Date(prev.createdAt).toDateString() !==
              new Date(m.createdAt).toDateString();
          const mine = m.senderId === me?.id;
          const pt = thread?.plaintext[m.id];
          const sender = users[m.senderId] ?? m.sender;
          const reactions = reactionMap[m.id] ?? [];
          const starred = convPrefs.stars.includes(m.id);
          const pinned = activeId
            ? (convPrefs.pinnedMsgs[activeId] ?? []).includes(m.id)
            : false;
          // ── STREAK GROUPING (WhatsApp-style) ── consecutive messages from
          // one sender cluster: timestamp/ticks + tail + 7px inner-bottom
          // corner only on the LAST of the streak; sender label only on the
          // FIRST. Day changes and system pills break the streak.
          const sameSenderAsPrev =
            !!prev &&
            prev.senderId === m.senderId &&
            prev.kind !== "SYSTEM" &&
            m.kind !== "SYSTEM" &&
            new Date(prev.createdAt).toDateString() ===
              new Date(m.createdAt).toDateString();
          const sameSenderAsNext =
            !!next &&
            next.senderId === m.senderId &&
            next.kind !== "SYSTEM" &&
            m.kind !== "SYSTEM" &&
            new Date(next.createdAt).toDateString() ===
              new Date(m.createdAt).toDateString();
          // UNREAD DIVIDER — first non-own message that arrived after this
          // conversation was opened (previous visit boundary).
          // BUGFIX (2026-12-30): the predecessor is taken from the SAME
          // windowed/filtered array being rendered — the old code mixed a
          // windowed index with the full-array lookup, drawing the divider
          // on the wrong bubble whenever the thread was windowed.
          const showUnreadDivider =
            searchLower.length === 0 &&
            !!prev &&
            !mine &&
            m.kind !== "SYSTEM" &&
            openedAtRef.current > 0 &&
            new Date(m.createdAt).getTime() > openedAtRef.current &&
            !(new Date(prev.createdAt).getTime() > openedAtRef.current);

          // reply preview — precomputed here (rare, cheap) so the memoized
          // bubble receives primitives only
          let quotedName: string | null = null;
          let quotedPreview: string | null = null;
          if (m.replyToId) {
            const quoted = messages.find((q) => q.id === m.replyToId);
            const quotedPt = quoted
              ? thread?.plaintext[quoted.id]
              : undefined;
            if (typeof quotedPt === "string" && quotedPt.length > 0) {
              const qSealed = parseSealed(quotedPt);
              quotedPreview =
                (typeof qSealed?.caption === "string"
                  ? (qSealed.caption as string)
                  : null) ?? quotedPt;
            } else if (quoted) {
              quotedPreview =
                quoted.kind === "IMAGE"
                  ? t("bubble.photo")
                  : quoted.kind === "FILE"
                    ? t("bubble.file")
                    : t("bubble.encryptedMessage");
            }
            if (quoted)
              quotedName =
                quoted.sender?.displayName ??
                users[quoted.senderId]?.displayName ??
                "";
          }

          return (
            <MessageBubble
              key={m.id}
              m={m}
              mine={mine}
              showDay={showDay}
              dayLabel={showDay ? fmtDay(m.createdAt) : ""}
              streakFirst={!sameSenderAsPrev}
              streakLast={!sameSenderAsNext}
              isLast={i === arr.length - 1}
              showUnreadDivider={showUnreadDivider}
              unreadLabel={t("chat.newMessages")}
              pt={pt}
              senderName={sender?.displayName ?? null}
              senderAccent={sender?.accent}
              reactionsKey={reactions.join("\\u0000")}
              starred={starred}
              pinned={pinned}
              verified={thread?.senderVerified[m.id] === true}
              lastReadAt={lastReadAt}
              fontScale={me?.settings.fontScale}
              markdown={me?.settings.markdown !== false}
              isGroup={isGroup}
              mountedAt={mountedAt}
              quotedName={quotedName}
              quotedPreview={quotedPreview}
              threadMessages={messages}
              threadPlaintext={thread?.plaintext ?? EMPTY_PLAINTEXT}
              PollBody={ShellPollBody}
              onReply={onBubbleReply}
              onEdit={onBubbleEdit}
              onForward={onBubbleForward}
              onReact={onBubbleReact}
              onTogglePin={onBubbleTogglePin}
              onToggleStar={onBubbleToggleStar}
            />
          );
        })}

'''
src = src[:map_start] + new_region + src[map_end:]

# ── 7) search bar placement: after the scheduled strip, before the body div
anchor3 = "      {/* body */}\n      <div\n        className=\"ucxp-chat-body ucxp-scroll\""
assert anchor3 in src, "body anchor missing"
searchbar = """      {/* in-thread search (Ctrl/Cmd+F or the header button) — the query
          matches ONLY decrypted plaintext on this device; the server never
          learns anything about it. */}
      {searchOpen || searchQuery ? (
        <ThreadSearchBar
          query={searchQuery}
          onQuery={setSearchQuery}
          onClose={() => {
            setSearchQuery("");
            setSearchOpen(false);
          }}
          matchCount={searchLower.length > 0 ? searchHits.length : 0}
          total={visibleMessages.length}
          labels={{
            placeholder: t("chat.searchPlaceholder"),
            matches: (found, total) =>
              t("chat.searchMatches", { found, total }),
            clear: t("common.close"),
          }}
        />
      ) : null}

      {/* body */}
      <div
        className="ucxp-chat-body ucxp-scroll\""""
src = src.replace(anchor3, searchbar)

# ── 8) search toggle button in the header (before the call buttons)
anchor4 = """        <div className="ucxp-chat-head-actions">
          <button
            type="button"
            className="ucxp-iconbtn"
            onClick={() => void startCall(activeId, "audio")}"""
assert anchor4 in src, "header anchor missing"
newheader = """        <div className="ucxp-chat-head-actions">
          <button
            type="button"
            className="ucxp-iconbtn"
            onClick={() => {
              if (searchOpen || searchQuery) {
                setSearchOpen(false);
                setSearchQuery("");
              } else {
                setSearchOpen(true);
              }
            }}
            aria-label={t("chat.searchPlaceholder")}
            title={t("chat.searchPlaceholder")}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 15, height: 15 }}>
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </button>
          <button
            type="button"
            className="ucxp-iconbtn"
            onClick={() => void startCall(activeId, "audio")}"""
src = src.replace(anchor4, newheader)

# ── 9) search computations: insert before `const windowed =` derivation
anchor5 = "  const windowed ="
assert anchor5 in src, "windowed anchor missing"
searchcomp = """  const searchLower = searchQuery.trim().toLowerCase();
  const searchHits =
    searchLower.length > 0
      ? visibleMessages.filter((m) => {
          const pt = thread?.plaintext[m.id];
          return (
            typeof pt === "string" &&
            pt.toLowerCase().includes(searchLower)
          );
        })
      : [];
  const windowed ="""
src = src.replace(anchor5, searchcomp, 1)

open(P, "w", encoding="utf-8").write(src)
print("chat.tsx refactored OK; bytes:", len(src), "was", len(orig))

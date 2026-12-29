"use client";

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — message bubble module (2026-12-30 wave).
//
// NEW FILE, split out of chat.tsx on purpose: the bubble tree was
// re-diffed on every store update (typing indents, presence, read
// receipts) for every one of up to 120 windowed messages. Every
// bubble is now a React.memo component with a tight comparator —
// unrelated store churn re-renders NONE of them. Also carries the
// polished bubble design: refined hover actions, reaction pills,
// delivery ticks, streak corners and the unread divider.
// ─────────────────────────────────────────────────────────────

import * as React from "react";
import {
  Check,
  CheckCheck,
  Clock,
  Copy,
  Forward,
  File as FileIcon,
  Pencil,
  Pin,
  Reply,
  Star,
  ShieldCheck,
} from "lucide-react";
import { useErkama } from "@/lib/store";
import { useLightbox } from "@/lib/lightbox-store";
import { renderMessageText } from "@/lib/markdown-lite";
import { useI18n } from "@/lib/i18n";
import type { MessageDTO } from "@/lib/contracts";

/* ── shared format helpers (single source of truth) ── */

export function fmtTime(iso: string): string {
  // 24-HOUR CLOCK (user toggle) — same locale digits, explicit hour12.
  const clock24 = useErkama.getState().me?.settings.clock24 === true;
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    ...(clock24 ? { hour12: false } : {}),
  });
}

export function fmtDay(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleDateString(undefined, {
      weekday: "long",
      hour: "2-digit",
      minute: "2-digit",
    });
  return d.toLocaleDateString(undefined, { day: "numeric", month: "long" });
}

export function fmtDur(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* ── sealed payload parse (never throws) ── */
export function parseSealed(
  raw: string | null | undefined,
): Record<string, unknown> | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    return obj && typeof obj === "object" ? obj : null;
  } catch {
    return null;
  }
}

/** Render bubble text: markdown-lite (bold/italic/code/links — toggleable)
 * + @mention highlighting. Plain strings never inject HTML — the renderer
 * builds React nodes and the mention pass wraps plain @tokens in spans. */
export function renderChatText(
  text: string,
  markdown: boolean,
): React.ReactNode {
  const parts = text.split(/(@[A-Za-z0-9_]{2,32})/g);
  if (parts.length === 1) return renderMessageText(text, { markdown });
  return parts.map((p, i) =>
    p.startsWith("@") && p.length > 1 ? (
      <span key={`m${i}`} style={{ color: "var(--blue)", fontWeight: 700 }}>
        {p}
      </span>
    ) : (
      <React.Fragment key={`t${i}`}>
        {renderMessageText(p, { markdown })}
      </React.Fragment>
    ),
  );
}

/** Chat text scale (accessibility) — 's' | 'm' | 'l' | 'xl'. */
export const FONT_SCALE_PX: Record<string, number> = {
  s: 13,
  m: 14.5,
  l: 16,
  xl: 17.5,
};

/* ═══════════════════ image bubble ═══════════════════ */

export function ImageBubble({ m, caption }: { m: MessageDTO; caption: string }) {
  const loadMediaUrl = useErkama((s) => s.loadMediaUrl);
  const stripMeta = useErkama((s) => s.privacyClient.stripMetadata);
  const openLightbox = useLightbox((s) => s.open);
  const [url, setUrl] = React.useState<string | null>(null);
  const [err, setErr] = React.useState(false);
  const { t } = useI18n();
  const senderName =
    useErkama.getState().users[m.senderId]?.displayName ??
    m.sender?.displayName ??
    null;

  React.useEffect(() => {
    let dead = false;
    let objectUrl: string | null = null;
    void (async () => {
      const got = await loadMediaUrl(m.id);
      if (dead) return;
      if (got) {
        objectUrl = got;
        setUrl(got);
      } else {
        setErr(true);
      }
    })();
    return () => {
      dead = true;
      void objectUrl;
    };
  }, [m.id, loadMediaUrl]);

  return (
    <div
      className="ucxp-msg-media"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        alignItems:
          m.senderId === useErkama.getState().me?.id
            ? "flex-end"
            : "flex-start",
        maxWidth: 590,
      }}
    >
      <figure className="ucxp-media" style={{ margin: 0 }}>
        {url ? (
          <button
            type="button"
            style={{
              border: 0,
              padding: 0,
              background: "none",
              cursor: "zoom-in",
              display: "block",
              borderRadius: "inherit",
            }}
            onClick={() =>
              openLightbox({
                url,
                name: null,
                caption: caption || null,
                senderName,
                sentAt: new Date(m.createdAt).toLocaleTimeString(),
              })
            }
            aria-label={t("bubble.previewImage")}
          >
            <img
              src={url}
              alt={caption || t("bubble.photo")}
              draggable={false}
              style={{ display: "block", maxWidth: "100%" }}
            />
          </button>
        ) : (
          <div
            style={{
              width: 320,
              height: 200,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--faint)",
              fontSize: 13,
            }}
          >
            {err ? t("bubble.mediaUnavailable") : "···"}
          </div>
        )}
        {stripMeta && url ? (
          <span className="ucxp-media-chip">
            <ShieldCheck strokeWidth={2} />
            {t("bubble.metaRemoved")}
          </span>
        ) : null}
      </figure>
      {caption ? (
        <div className="ucxp-bubble" style={{ maxWidth: 590, fontSize: 14.5 }}>
          {caption}
        </div>
      ) : null}
    </div>
  );
}

/* ═══════════════════ voice bubble ═══════════════════ */

export function VoiceBubble({
  m,
  wave,
  durationMs,
  mine,
}: {
  m: MessageDTO;
  wave: number[];
  durationMs: number;
  mine: boolean;
}) {
  const { t } = useI18n();
  const loadMediaUrl = useErkama((s) => s.loadMediaUrl);
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const [url, setUrl] = React.useState<string | null>(null);
  const [err, setErr] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const [pos, setPos] = React.useState(0); // 0..1 playback progress

  // Decrypt + fetch the sealed audio bytes for THIS message (same pipeline
  // as images). BUGFIX: the old bubble rendered a play button wired to an
  // audioRef that never existed in the DOM — clicking play did nothing.
  React.useEffect(() => {
    let dead = false;
    void (async () => {
      const got = await loadMediaUrl(m.id);
      if (dead) return;
      if (got) setUrl(got);
      else setErr(true);
    })();
    return () => {
      dead = true;
    };
  }, [m.id, loadMediaUrl]);

  const bars =
    wave.length > 0
      ? wave
      : Array.from(
          { length: 28 },
          (_, i) => 18 + 18 * Math.abs(Math.sin(i * 1.7)),
        );

  function toggle() {
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      a.pause();
    } else {
      void a.play().catch(() => setErr(true));
    }
  }

  function onSeek(e: React.MouseEvent<HTMLSpanElement>) {
    const a = audioRef.current;
    if (!a || !Number.isFinite(a.duration) || a.duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    a.currentTime = frac * a.duration;
    setPos(frac);
  }

  return (
    <div
      className="ucxp-bubble"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 14px",
        minWidth: 220,
        background: mine ? "var(--bubble-out)" : "var(--bubble-in)",
      }}
    >
      {/* sealed audio element — blob URL created client-side after decrypt */}
      <audio
        ref={audioRef}
        src={url ?? undefined}
        preload="metadata"
        hidden
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setPos(0);
        }}
        onTimeUpdate={() => {
          const a = audioRef.current;
          if (a && Number.isFinite(a.duration) && a.duration > 0)
            setPos(a.currentTime / a.duration);
        }}
        onError={() => setErr(true)}
      />
      <button
        type="button"
        aria-label={playing ? t("common.pause") : t("common.play")}
        disabled={!url}
        onClick={toggle}
        style={{
          width: 36,
          height: 36,
          borderRadius: 999,
          border: 0,
          background: "var(--blue)",
          color: "#fff",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: url ? "pointer" : "wait",
          flexShrink: 0,
          opacity: url ? 1 : 0.55,
        }}
      >
        {playing ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" style={{ width: 16, height: 16 }}>
            <rect x="6" y="5" width="4" height="14" rx="1" />
            <rect x="14" y="5" width="4" height="14" rx="1" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="currentColor" style={{ width: 16, height: 16 }}>
            <path d="M8 5.5v13l11-6.5z" />
          </svg>
        )}
      </button>
      <span
        onClick={onSeek}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 2.5,
          height: 26,
          flex: 1,
          cursor: url ? "pointer" : "default",
        }}
        aria-hidden
        title={
          url
            ? undefined
            : err
              ? t("bubble.mediaUnavailable")
              : t("common.loading")
        }
      >
        {bars.map((h, i) => {
          const barFrac = (i + 1) / bars.length;
          const lit = barFrac <= pos;
          return (
            <span
              key={i}
              style={{
                width: 2.5,
                borderRadius: 2,
                height: Math.max(3, (h / 100) * 26),
                background: lit ? "var(--blue)" : "rgba(24,35,47,0.34)",
                transition: "background 120ms linear",
              }}
            />
          );
        })}
      </span>
      <span
        style={{
          fontSize: 12.5,
          color: "var(--muted)",
          flexShrink: 0,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {err ? t("bubble.mediaUnavailable") : fmtDur(durationMs)}
      </span>
    </div>
  );
}

/* ═══════════════════ the memoized bubble ═══════════════════ */

export interface PollBodyProps {
  m: MessageDTO;
  sealed: Record<string, unknown> | null;
  mine: boolean;
  threadMessages: MessageDTO[];
  threadPlaintext: Record<string, string | null>;
}

export interface MessageBubbleProps {
  m: MessageDTO;
  mine: boolean;
  /** streak / day layout flags — precomputed by the caller. */
  showDay: boolean;
  dayLabel: string;
  streakFirst: boolean;
  streakLast: boolean;
  isLast: boolean;
  showUnreadDivider: boolean;
  unreadLabel: string;
  /** decrypted plaintext (undefined = not yet decrypted, null = failed). */
  pt: string | null | undefined;
  senderName: string | null;
  senderAccent: string | null | undefined;
  /** joined reaction emojis — a STRING so the memo compare is cheap. */
  reactionsKey: string;
  starred: boolean;
  pinned: boolean;
  verified: boolean;
  lastReadAt: string | null | undefined;
  fontScale: string | undefined;
  markdown: boolean;
  isGroup: boolean;
  mountedAt: number;
  /** reply preview (only for messages carrying a replyToId). */
  quotedName: string | null;
  quotedPreview: string | null;
  /** thread snapshot for the poll body — identity-keyed in the comparator. */
  threadMessages: MessageDTO[];
  threadPlaintext: Record<string, string | null>;
  PollBody: React.ComponentType<PollBodyProps>;
  onReply: (m: MessageDTO, pt: string | null | undefined) => void;
  onEdit: (id: string, text: string) => void;
  onForward: (id: string, text: string) => void;
  onReact: (messageId: string, emoji: string) => void;
  onTogglePin: (messageId: string) => void;
  onToggleStar: (messageId: string) => void;
}

const QUICK_REACTIONS = ["❤️", "👍", "😂"] as const;

export const MessageBubble = React.memo(function MessageBubble(
  props: MessageBubbleProps,
) {
  const {
    m,
    mine,
    showDay,
    dayLabel,
    streakFirst,
    streakLast,
    isLast,
    showUnreadDivider,
    unreadLabel,
    pt,
    senderName,
    senderAccent,
    reactionsKey,
    starred,
    pinned,
    verified,
    lastReadAt,
    fontScale,
    markdown,
    isGroup,
    mountedAt,
    quotedName,
    quotedPreview,
    threadMessages,
    threadPlaintext,
    PollBody,
    onReply,
    onEdit,
    onForward,
    onReact,
    onTogglePin,
    onToggleStar,
  } = props;
  const { t } = useI18n();
  const pushToast = useErkama((s) => s.pushToast);

  // parse the sealed envelope ONCE per plaintext change (used to run on
  // every render, several times per bubble)
  const sealed = React.useMemo(() => parseSealed(pt), [pt]);

  // body text — memoized so unrelated prop changes don't re-parse markdown
  const bodyText = React.useMemo(() => {
    if (pt === null || pt === undefined) return t("bubble.encryptedMessage");
    if (pt.length === 0) return t("bubble.encryptedMessage");
    if (parseSealed(pt)) return t("bubble.encryptedMessage");
    return renderChatText(pt, markdown);
  }, [pt, markdown, t]);

  const reactions = reactionsKey.length > 0 ? reactionsKey.split("\u0000") : [];

  return (
    <React.Fragment>
      {showUnreadDivider ? (
        <div
          className="ucxp-unread-divider"
          role="separator"
          aria-label={unreadLabel}
        >
          <span>{unreadLabel}</span>
        </div>
      ) : null}
      {showDay ? <span className="ucxp-day">{dayLabel}</span> : null}

      {m.kind === "SYSTEM" ? (
        <span className="ucxp-syspill">
          {pt ?? t("bubble.systemEvent")}
        </span>
      ) : (
        <div
          data-fresh={
            new Date(m.createdAt).getTime() > mountedAt || undefined
          }
          className={`ucxp-msg ${mine ? "out" : "in"}${streakFirst ? " is-streak-first" : ""}${
            streakLast ? " is-streak-end" : ""
          }${isLast ? " is-last" : ""}`}
          onDoubleClick={() => onReply(m, pt)}
        >
          {/* group sender label — accent color from the sender's
              public profile (user data, inline is intentional) */}
          {isGroup && !mine && streakFirst ? (
            <span
              className="ucxp-sender-name"
              style={senderAccent ? { color: senderAccent } : undefined}
            >
              {senderName}
            </span>
          ) : null}
          {/* hover actions — reply + quick reactions */}
          <div className="ucxp-msg-actions">
            {/* COPY — one-tap plaintext copy (own or received) */}
            {typeof pt === "string" &&
            pt.length > 0 &&
            m.kind !== "IMAGE" ? (
              <button
                type="button"
                className="ucxp-msg-action"
                aria-label={t("common.copyText")}
                title={t("common.copyText")}
                onClick={() => {
                  void navigator.clipboard?.writeText(pt).catch(() => {});
                  pushToast("ok", "COPIED TO CLIPBOARD");
                }}
              >
                <Copy strokeWidth={2.1} style={{ width: 13, height: 13 }} />
              </button>
            ) : null}
            {/* EDIT — re-open your own text message in the
                  composer (15-minute window). */}
            {mine &&
            m.kind === "TEXT" &&
            typeof pt === "string" &&
            pt.length > 0 &&
            !sealed &&
            Date.now() - new Date(m.createdAt).getTime() < 15 * 60_000 ? (
              <button
                type="button"
                className="ucxp-msg-action"
                aria-label={t("chat.editMessage")}
                title={t("chat.editMessage")}
                onClick={() => onEdit(m.id, pt)}
              >
                <Pencil strokeWidth={2.1} style={{ width: 13, height: 13 }} />
              </button>
            ) : null}
            {/* PIN MESSAGE — zero-knowledge client-side pin (max 3
                  per chat; shows in the banner above the thread). */}
            <button
              type="button"
              className="ucxp-msg-action"
              aria-label={t("chat.pinMessage")}
              title={t("chat.pinMessage")}
              onClick={() => onTogglePin(m.id)}
              style={pinned ? { color: "var(--blue)" } : undefined}
            >
              <Pin strokeWidth={2.1} style={{ width: 13, height: 13 }} />
            </button>
            {/* STAR — local saved-messages marker (zero-knowledge) */}
            <button
              type="button"
              className="ucxp-msg-action"
              aria-label={starred ? t("common.unstar") : t("common.star")}
              title={starred ? t("common.unstar") : t("common.star")}
              onClick={() => onToggleStar(m.id)}
              style={starred ? { color: "var(--blue)" } : undefined}
            >
              <Star
                strokeWidth={2.1}
                style={{ width: 13, height: 13 }}
                fill={starred ? "currentColor" : "none"}
              />
            </button>
            {/* FORWARD — E2EE re-encrypt into another chat */}
            {typeof pt === "string" &&
            pt.length > 0 &&
            m.kind !== "IMAGE" ? (
              <button
                type="button"
                className="ucxp-msg-action"
                aria-label={t("chat.forward")}
                title={t("chat.forward")}
                onClick={() => onForward(m.id, pt)}
              >
                <Forward strokeWidth={2.1} style={{ width: 13, height: 13 }} />
              </button>
            ) : null}
            <button
              type="button"
              className="ucxp-msg-action"
              aria-label={t("common.reply")}
              title={t("common.reply")}
              onClick={() => onReply(m, pt)}
            >
              <Reply strokeWidth={2.1} style={{ width: 13, height: 13 }} />
            </button>
            {QUICK_REACTIONS.map((e) => (
              <button
                key={e}
                type="button"
                className="ucxp-msg-action is-emoji"
                aria-label={`React ${e}`}
                title={`React ${e}`}
                onClick={() => onReact(m.id, e)}
              >
                {e}
              </button>
            ))}
          </div>
          {m.kind === "IMAGE" ? (
            <ImageBubble
              m={m}
              caption={
                typeof sealed?.caption === "string"
                  ? (sealed.caption as string)
                  : ""
              }
            />
          ) : m.kind === "FILE" && sealed?.t === "voice" ? (
            <VoiceBubble
              m={m}
              wave={
                Array.isArray(sealed.wave) ? (sealed.wave as number[]) : []
              }
              durationMs={
                typeof sealed.duration === "number"
                  ? (sealed.duration as number)
                  : 0
              }
              mine={mine}
            />
          ) : m.kind === "FILE" ? (
            <div
              className="ucxp-bubble"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "13px 16px",
              }}
            >
              <FileIcon
                strokeWidth={2}
                style={{
                  width: 22,
                  height: 22,
                  color: "var(--blue)",
                  flexShrink: 0,
                }}
              />
              <span>
                <span style={{ display: "block", fontWeight: 600 }}>
                  {typeof sealed?.name === "string"
                    ? (sealed.name as string)
                    : t("bubble.file")}
                </span>
                <span
                  style={{
                    display: "block",
                    fontSize: 12.5,
                    color: "var(--muted)",
                    marginTop: 1,
                  }}
                >
                  {m.media
                    ? `${Math.round(m.media.size / 1024)} KB · ${m.media.mimeType}`
                    : ""}
                </span>
              </span>
            </div>
          ) : sealed?.t === "ink" ? (
            <div className="ucxp-bubble is-ink">
              🕯 {t("bubble.secretInk")}
            </div>
          ) : sealed?.t === "capsule" ? (
            <div className="ucxp-bubble is-special">
              ⏳ {t("bubble.capsule")}
              {typeof sealed.unlockAt === "number" &&
              sealed.unlockAt > Date.now()
                ? ` · ${new Date(sealed.unlockAt as number).toLocaleString()}`
                : ""}
            </div>
          ) : sealed?.t === "burn" ? (
            <div className="ucxp-bubble is-special">
              🔥 {t("bubble.burn")}
            </div>
          ) : sealed?.t === "poll" ? (
            <PollBody
              m={m}
              sealed={sealed}
              mine={mine}
              threadMessages={threadMessages}
              threadPlaintext={threadPlaintext}
            />
          ) : sealed?.t === "roll" ? (
            <div className="ucxp-bubble">
              🎲 {String(sealed.game ?? "roll")}
              {typeof sealed.value === "number" ? ` → ${sealed.value}` : ""}
            </div>
          ) : sealed?.t === "iou" ? (
            <div className="ucxp-bubble">
              💳 {t("preview.iou")}
              {typeof sealed.amountCents === "number"
                ? ` · ${(sealed.amountCents as number) / 100} ${String(sealed.currency ?? "")}`
                : ""}
            </div>
          ) : null}

          {m.kind === "TEXT" ? (
            <div
              className="ucxp-bubble"
              style={{
                fontSize: FONT_SCALE_PX[fontScale ?? "m"] ?? undefined,
              }}
            >
              {quotedName ? (
                <span
                  style={{
                    display: "block",
                    borderLeft: "3px solid rgba(0,120,252,0.5)",
                    paddingLeft: 9,
                    marginBottom: 6,
                    fontSize: 13,
                    color: "var(--muted)",
                  }}
                >
                  <strong
                    style={{
                      display: "block",
                      color: "var(--blue)",
                      fontSize: 12.5,
                    }}
                  >
                    {quotedName}
                  </strong>
                  {(quotedPreview ?? "").slice(0, 90)}
                </span>
              ) : null}
              {bodyText}
            </div>
          ) : null}

          {reactions.length > 0 ? (
            <span
              className="ucxp-react-pill"
              style={{
                position: "static",
                marginTop: 4,
                boxShadow: "none",
                background: "rgba(255,255,255,0.8)",
              }}
            >
              {reactions[0]} {reactions.length}
            </span>
          ) : null}

          {/* meta (time + delivery ticks) only on the LAST message of
              the streak — WhatsApp pattern */}
          {streakLast ? (
            <span className="ucxp-msg-meta">
              {m.ttlSeconds && m.ttlSeconds > 0 ? (
                <>
                  <Clock strokeWidth={2} />
                  {t("chat.disappearingShort")}
                </>
              ) : null}
              {m.editedAt ? (
                <span
                  title={`${t("chat.edited")} · ${fmtTime(m.editedAt)}`}
                >
                  {t("chat.edited")}
                </span>
              ) : null}
              {verified ? (
                <ShieldCheck
                  strokeWidth={2}
                  style={{ color: "var(--green)" }}
                />
              ) : null}
              {fmtTime(m.createdAt)}
              {/* delivery ticks — single check = sent, double check in the
                  accent blue = read */}
              {mine ? (
                lastReadAt &&
                new Date(lastReadAt).getTime() >=
                  new Date(m.createdAt).getTime() ? (
                  <CheckCheck strokeWidth={2.2} className="ucxp-read" />
                ) : (
                  <Check strokeWidth={2.2} />
                )
              ) : null}
            </span>
          ) : null}
        </div>
      )}
    </React.Fragment>
  );
}, bubblePropsEqual);

function bubblePropsEqual(a: MessageBubbleProps, b: MessageBubbleProps) {
  return (
    a.m === b.m &&
    a.pt === b.pt &&
    a.mine === b.mine &&
    a.showDay === b.showDay &&
    a.dayLabel === b.dayLabel &&
    a.streakFirst === b.streakFirst &&
    a.streakLast === b.streakLast &&
    a.isLast === b.isLast &&
    a.showUnreadDivider === b.showUnreadDivider &&
    a.senderName === b.senderName &&
    a.senderAccent === b.senderAccent &&
    a.reactionsKey === b.reactionsKey &&
    a.starred === b.starred &&
    a.pinned === b.pinned &&
    a.verified === b.verified &&
    a.lastReadAt === b.lastReadAt &&
    a.fontScale === b.fontScale &&
    a.markdown === b.markdown &&
    a.isGroup === b.isGroup &&
    a.mountedAt === b.mountedAt &&
    a.quotedName === b.quotedName &&
    a.quotedPreview === b.quotedPreview &&
    // AUD-PERF HIGH: the bulk thread props feed ONLY the poll-tally
    // renderer. Their identities change on EVERY message arrival / decrypt
    // commit, so comparing them here re-rendered ALL ~120 bubbles on every
    // incoming message. Non-poll bubbles ignore them entirely (their own
    // pt/reactions/flags above already cover every visual input); poll
    // bubbles keep the strict identity check so tallies stay live.
    (a.m.kind === "POLL"
      ? a.threadMessages === b.threadMessages &&
        a.threadPlaintext === b.threadPlaintext
      : true) &&
    a.PollBody === b.PollBody &&
    a.onReply === b.onReply &&
    a.onEdit === b.onEdit &&
    a.onForward === b.onForward &&
    a.onReact === b.onReact &&
    a.onTogglePin === b.onTogglePin &&
    a.onToggleStar === b.onToggleStar
  );
}

/* ═══════════════════ friendly empty thread ═══════════════════ */

/** Polished empty state for a thread with no decryptable messages yet —
 *  replaces the silent header + composer shell. */
export function EmptyThread({
  label,
  sub,
}: {
  label: string;
  sub: string;
}) {
  return (
    <div className="ucxp-empty-thread">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M12 3C7 3 3 6.6 3 11c0 1.9.8 3.6 2.1 5L4.5 20l4.2-1.6c1 .3 2.1.4 3.3.4 5 0 9-3.6 9-8s-4-8-9-8Z"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <circle cx="9" cy="11" r="1" fill="currentColor" />
        <circle cx="12.7" cy="11" r="1" fill="currentColor" />
        <circle cx="16.4" cy="11" r="1" fill="currentColor" />
      </svg>
      <strong>{label}</strong>
      <span>{sub}</span>
    </div>
  );
}

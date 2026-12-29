"use client";

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — chat column, exact Figma design: glass
// header (avatar · name · online · call buttons), pinned
// banner, encryption system pill, day dividers, white/blue
// bubbles, image bubbles with the privacy chip, waveform
// voice notes, reaction pills, typing indicator and the pill
// composer (+ · field · mic · send).
// ─────────────────────────────────────────────────────────────

import * as React from "react";
import { formatDistanceToNow } from "date-fns";
import {
  ArrowLeft,
  ArrowUp,
  BarChart3,
  CalendarClock,
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  Copy,
  Dices,
  Flame,
  Forward,
  History,
  Reply,
  File as FileIcon,
  ImageIcon,
  Lock,
  Mic,
  Pencil,
  Send,
  Smile,
  Phone,
  Star,
  Video,
  MoreHorizontal,
  ShieldCheck,
  Plus,
  Play,
  Pause,
  Pin,
  X,
} from "lucide-react";
import { useErkama } from "@/lib/store";
import { toggleStar, toggleMsgPin } from "@/lib/conv-prefs";
import { useLightbox } from "@/lib/lightbox-store";
import GifPicker from "@/components/ucxp/gif-picker";
import { EmojiPicker } from "@/components/shell/messages/emoji-picker";
import { renderMessageText } from "@/lib/markdown-lite";
import { useI18n } from "@/lib/i18n";
import type { MessageDTO } from "@/lib/contracts";
import { useCall } from "@/lib/calls";
import { Avatar, GroupAvatar } from "../chrome";

const VOICE_MAX_MS = 120_000;
// AUDIT FIX (cross-account plaintext leak): drafts are PER-USER — the key
// embeds the account id. The old single global 'ucxp.drafts' blob meant a
// second account on a shared device restored the first account's UNSENT
// plaintext. saveDraft/loadDraftsMap take the userId; logout()/deleteAccount()
// already wipe the same scoped key (ucxp.drafts.${id}).
const DRAFTS_KEY_BASE = "ucxp.drafts";

function draftsKey(meId: string | null | undefined): string | null {
  return meId ? `${DRAFTS_KEY_BASE}.${meId}` : null; // no identity — persist nothing
}

function loadDraftsMap(
  meId: string | null | undefined,
): Record<string, string> {
  const key = draftsKey(meId);
  if (!key) return {};
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "{}") as Record<
      string,
      string
    >;
  } catch {
    return {};
  }
}
function saveDraft(
  meId: string | null | undefined,
  convId: string,
  text: string,
) {
  const key = draftsKey(meId);
  if (!key) return;
  try {
    const map = loadDraftsMap(meId);
    if (text) map[convId] = text;
    else delete map[convId];
    window.localStorage.setItem(key, JSON.stringify(map));
  } catch {
    /* private mode */
  }
}

function downsampleWave(raw: number[], buckets = 40): number[] {
  if (raw.length === 0) return [];
  const out: number[] = [];
  const step = raw.length / buckets;
  for (let i = 0; i < buckets; i++) {
    const lo = Math.floor(i * step);
    const hi = Math.max(lo + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = lo; j < hi; j++) sum += raw[j] ?? 0;
    out.push(Math.max(2, Math.min(100, Math.round(sum / (hi - lo)))));
  }
  return out;
}

function fmtTime(iso: string): string {
  // 24-HOUR CLOCK (user toggle) — same locale digits, explicit hour12.
  const clock24 = useErkama.getState().me?.settings.clock24 === true;
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    ...(clock24 ? { hour12: false } : {}),
  });
}

/** Chat text scale (accessibility) — 's' | 'm' | 'l' | 'xl'. */
const FONT_SCALE_PX: Record<string, number> = {
  s: 13,
  m: 14.5,
  l: 16,
  xl: 17.5,
};

/** Render bubble text: markdown-lite (bold/italic/code/links — toggleable)
 * + @mention highlighting. Plain strings never inject HTML — the renderer
 * builds React nodes and the mention pass wraps plain @tokens in spans. */
function renderChatText(text: string, markdown: boolean): React.ReactNode {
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
function fmtDay(iso: string): string {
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
function fmtDur(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* ── sealed payload parse (never throws) ── */
function parseSealed(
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

/* ═══════════════════ image bubble ═══════════════════ */

function ImageBubble({ m, caption }: { m: MessageDTO; caption: string }) {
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

function VoiceBubble({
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
          <Pause strokeWidth={2.2} style={{ width: 16, height: 16 }} />
        ) : (
          <Play strokeWidth={2.2} style={{ width: 16, height: 16 }} />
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

/* ═══════════════════ composer ═══════════════════ */

const TTL_STEPS: Array<{ v: number; l: string }> = [
  { v: 0, l: "off" },
  { v: 3600, l: "1h" },
  { v: 86400, l: "1d" },
  { v: 604800, l: "1w" },
];

const QUICK_EMOJI = [
  "😀",
  "😂",
  "🥰",
  "😎",
  "🤝",
  "👍",
  "🙏",
  "🔥",
  "✨",
  "❤️",
  "🎉",
  "😮",
  "😢",
  "🤔",
  "😴",
  "🌊",
  "☀️",
  "☕",
];
void QUICK_EMOJI; // superseded by the full EmojiPicker — kept for reference

/** SEND LATER — next occurrence of a wall-clock time (today, else tomorrow). */
function nextClockAt(h: number, m: number): number {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

function Composer({
  onBack,
  convId,
  replyTo,
  onClearReply,
  editing,
  onClearEdit,
  members,
  onStartEditLast,
}: {
  onBack: () => void;
  convId: string;
  replyTo: { id: string; name: string; preview: string } | null;
  onClearReply: () => void;
  /** EDITING an already-sent message (sender, 15-min window). */
  editing: { id: string; text: string } | null;
  onClearEdit: () => void;
  /** Roster for @mention autocomplete (group + direct). */
  members: Array<{ id: string; displayName: string; username: string | null }>;
  /** ↑ on an empty composer → start editing the last own text message. */
  onStartEditLast: () => void;
}) {
  const { t } = useI18n();
  const sendText = useErkama((s) => s.sendText);
  const editMessage = useErkama((s) => s.editMessage);
  const sendImage = useErkama((s) => s.sendImage);
  const sendVoice = useErkama((s) => s.sendVoice);
  const setTyping = useErkama((s) => s.setTyping);
  const me = useErkama((s) => s.me);
  const defaultTtl = me?.settings.defaultTtl ?? 0;

  const [draft, setDraft] = React.useState("");
  const [ttl, setTtl] = React.useState(defaultTtl);
  const [plusOpen, setPlusOpen] = React.useState(false);
  const [emojiOpen, setEmojiOpen] = React.useState(false);
  const [gifOpen, setGifOpen] = React.useState(false);
  // SEND LATER — queue the current draft (or fresh text) for later dispatch.
  const [scheduleOpen, setScheduleOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [recording, setRecording] = React.useState(false);
  const [recMs, setRecMs] = React.useState(0);

  const taRef = React.useRef<HTMLTextAreaElement | null>(null);
  const fileRef = React.useRef<HTMLInputElement | null>(null);
  const sendingRef = React.useRef(false);
  const lastTypingRef = React.useRef(0);
  const typingStopRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const recRef = React.useRef<MediaRecorder | null>(null);
  const recChunksRef = React.useRef<Blob[]>([]);
  const recWaveRef = React.useRef<number[]>([]);
  const recStartRef = React.useRef(0);
  const recCancelRef = React.useRef(false);
  const recTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const recStreamRef = React.useRef<MediaStream | null>(null);
  const audioCtxRef = React.useRef<AudioContext | null>(null);

  // restore persisted draft on conversation switch (and drop any edit state)
  React.useEffect(() => {
    setDraft(loadDraftsMap(useErkama.getState().me?.id)[convId] ?? "");
    setTtl(useErkama.getState().me?.settings.defaultTtl ?? 0);
    setPlusOpen(false);
    setEmojiOpen(false);
    if (editing) onClearEdit();
    if (typingStopRef.current) {
      clearTimeout(typingStopRef.current);
      typingStopRef.current = null;
    }
    lastTypingRef.current = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convId]);

  // unmount cleanup: release mic + timers
  React.useEffect(() => {
    return () => {
      if (typingStopRef.current) clearTimeout(typingStopRef.current);
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      try {
        if (recRef.current && recRef.current.state === "recording") {
          recCancelRef.current = true;
          recRef.current.stop();
        }
      } catch {
        /* gone */
      }
      recStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      void audioCtxRef.current?.close().catch(() => undefined);
    };
  }, []);

  function autoGrow() {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 120)}px`;
  }

  function onDraft(v: string) {
    setDraft(v);
    saveDraft(useErkama.getState().me?.id, convId, v);
    autoGrow();
    const now = Date.now();
    if (now - lastTypingRef.current > 2200) {
      lastTypingRef.current = now;
      setTyping(true);
    }
    if (typingStopRef.current) clearTimeout(typingStopRef.current);
    typingStopRef.current = setTimeout(() => setTyping(false), 3200);
  }

  async function send() {
    if (sendingRef.current) return;
    const text = draft.trim();
    if (!text || busy) return;
    sendingRef.current = true;
    setBusy(true);
    try {
      // EDIT-IN-PLACE — the composer doubles as the editor: the same
      // send button re-seals the new text (E2EE) and PATCHes the row.
      const sent = editing
        ? await editMessage(editing.id, text)
        : await sendText(text, ttl, replyTo?.id ?? null);
      if (sent) {
        setDraft("");
        saveDraft(useErkama.getState().me?.id, convId, "");
        if (taRef.current) taRef.current.style.height = "auto";
        onClearReply();
        if (editing) onClearEdit();
        setTyping(false);
      }
    } finally {
      setBusy(false);
      sendingRef.current = false;
    }
  }

  // ── @MENTION AUTOCOMPLETE ── when the caret sits in an @token being
  // typed, show the roster filtered by that token; picking one completes
  // the mention. (Rendering highlights @tokens — see renderChatText.)
  const mentionQuery = React.useMemo(() => {
    if (!members.length) return null;
    const m = /(^|\s)@([A-Za-z0-9_]*)$/.exec(draft);
    return m ? m[2].toLowerCase() : null;
  }, [draft, members.length]);
  const mentionMatches = React.useMemo(() => {
    if (mentionQuery === null) return [];
    return members
      .filter(
        (u) =>
          u.id !== me?.id &&
          (u.username?.toLowerCase().includes(mentionQuery) ||
            u.displayName.toLowerCase().includes(mentionQuery)),
      )
      .slice(0, 6);
  }, [mentionQuery, members, me?.id]);
  function completeMention(u: {
    username: string | null;
    displayName: string;
  }) {
    const handle = u.username ?? u.displayName.replace(/\s+/g, "");
    setDraft((d) =>
      d.replace(/(^|\s)@([A-Za-z0-9_]*)$/, (_full, sp) => `${sp}@${handle} `),
    );
    taRef.current?.focus();
  }

  // ── SUPER-APP SEALED KINDS from the + menu ──
  async function sendSpecialKind(kind: "INK" | "BURN" | "CAPSULE" | "POLL") {
    if (sendingRef.current) return;
    const text = draft.trim();
    if (!text || busy) return;
    sendingRef.current = true;
    setBusy(true);
    try {
      const erk = useErkama.getState();
      let sent = false;
      if (kind === "INK") {
        sent = await erk.sendInk(text, 0, replyTo?.id ?? null);
      } else if (kind === "BURN") {
        sent = await erk.sendBurn(text, replyTo?.id ?? null);
      } else if (kind === "CAPSULE") {
        // Default: unlock one hour from now (E2EE capsule — the receiver
        // cannot open it before unlockAt no matter what they do).
        sent = await erk.sendCapsule(
          text,
          Date.now() + 3_600_000,
          0,
          replyTo?.id ?? null,
        );
      } else {
        // POLL — parse "question? opt1, opt2" or fall back to yes/no.
        const qm = text.indexOf("?");
        const question = (qm >= 0 ? text.slice(0, qm + 1) : text)
          .trim()
          .slice(0, 200);
        const rest = qm >= 0 ? text.slice(qm + 1) : "";
        const opts = rest
          .split(",")
          .map((o) => o.trim())
          .filter(Boolean)
          .slice(0, 6);
        sent = await erk.sendPoll(
          question,
          opts.length >= 2 ? opts : ["YES", "NO"],
          replyTo?.id ?? null,
        );
      }
      if (sent) {
        setDraft("");
        saveDraft(useErkama.getState().me?.id, convId, "");
        if (taRef.current) taRef.current.style.height = "auto";
        setTyping(false);
      }
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  }

  async function onPickImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    setPlusOpen(false);
    if (!file) return;
    setBusy(true);
    try {
      const sent = await sendImage(file, "", ttl, replyTo?.id ?? null);
      if (sent) onClearReply();
    } finally {
      setBusy(false);
    }
  }

  function releaseMic() {
    if (recTimerRef.current) clearInterval(recTimerRef.current);
    recTimerRef.current = null;
    recStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    recStreamRef.current = null;
    void audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
  }

  async function startRecording() {
    if (recording || busy) return;
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      useErkama.getState().pushToast("error", t("chat.voiceUnsupported"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recStreamRef.current = stream;
      recChunksRef.current = [];
      recWaveRef.current = [];
      recCancelRef.current = false;
      recStartRef.current = Date.now();
      setRecMs(0);
      setRecording(true);
      try {
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        recTimerRef.current = setInterval(() => {
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) {
            const d = buf[i] - 128;
            sum += d * d;
          }
          const rms = Math.sqrt(sum / buf.length);
          recWaveRef.current.push(
            Math.max(2, Math.min(100, Math.round((rms / 128) * 280))),
          );
          const ms = Date.now() - recStartRef.current;
          setRecMs(ms);
          if (ms >= VOICE_MAX_MS) stopRecording(true);
        }, 100);
      } catch {
        recTimerRef.current = setInterval(() => {
          recWaveRef.current.push(30);
          const ms = Date.now() - recStartRef.current;
          setRecMs(ms);
          if (ms >= VOICE_MAX_MS) stopRecording(true);
        }, 100);
      }
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const rec = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      recRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        const ms = Date.now() - recStartRef.current;
        const blob = new Blob(recChunksRef.current, {
          type: rec.mimeType || "audio/webm",
        });
        const cancelled = recCancelRef.current;
        const wave = downsampleWave(recWaveRef.current);
        const replyId = replyTo?.id ?? null;
        const ttlSec = ttl;
        releaseMic();
        recRef.current = null;
        setRecording(false);
        setRecMs(0);
        if (cancelled) return;
        if (ms < 500 || blob.size === 0) {
          useErkama.getState().pushToast("info", t("chat.voiceTooShort"));
          return;
        }
        const sent = await useErkama
          .getState()
          .sendVoice(blob, ms, wave, ttlSec, replyId);
        if (sent) onClearReply();
      };
      rec.start(100);
    } catch {
      releaseMic();
      recRef.current = null;
      setRecording(false);
      setRecMs(0);
      useErkama.getState().pushToast("error", t("chat.voiceDenied"));
    }
  }

  function stopRecording(sendIt: boolean) {
    recCancelRef.current = !sendIt;
    try {
      recRef.current?.stop();
    } catch {
      /* gone */
    }
  }

  return (
    <div className="ucxp-composer-wrap">
      {replyTo ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "8px 14px",
            marginBottom: 8,
            borderRadius: 14,
            background: "rgba(255,255,255,0.6)",
            border: "1px solid rgba(255,255,255,0.7)",
          }}
        >
          <span
            style={{
              width: 3,
              alignSelf: "stretch",
              borderRadius: 3,
              background: "var(--blue)",
              flexShrink: 0,
            }}
          />
          <span style={{ minWidth: 0, flex: 1 }}>
            <span
              style={{
                display: "block",
                fontSize: 12.5,
                fontWeight: 700,
                color: "var(--blue)",
              }}
            >
              {replyTo.name}
            </span>
            <span
              style={{
                display: "block",
                fontSize: 13,
                color: "var(--muted)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {replyTo.preview}
            </span>
          </span>
          <button
            type="button"
            onClick={onClearReply}
            aria-label={t("common.close")}
            style={{
              background: "none",
              border: 0,
              color: "var(--faint)",
              cursor: "pointer",
              display: "flex",
              padding: 4,
            }}
          >
            <X strokeWidth={2.2} style={{ width: 15, height: 15 }} />
          </button>
        </div>
      ) : null}

      {/* EDIT STRIP — the composer doubles as the message editor; the reply
          strip design is reused with the pencil accent so both states read
          at a glance. Esc or ✕ cancels (original text is kept). */}
      {editing ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "8px 14px",
            marginBottom: 8,
            borderRadius: 14,
            background: "rgba(255,255,255,0.6)",
            border: "1px solid rgba(255,255,255,0.7)",
          }}
        >
          <span
            style={{
              width: 3,
              alignSelf: "stretch",
              borderRadius: 3,
              background: "var(--blue)",
              flexShrink: 0,
            }}
          />
          <Pencil
            strokeWidth={2.2}
            style={{
              width: 14,
              height: 14,
              color: "var(--blue)",
              flexShrink: 0,
            }}
          />
          <span style={{ minWidth: 0, flex: 1 }}>
            <span
              style={{
                display: "block",
                fontSize: 12.5,
                fontWeight: 700,
                color: "var(--blue)",
              }}
            >
              {t("chat.editingMessage")}
            </span>
            <span
              style={{
                display: "block",
                fontSize: 13,
                color: "var(--muted)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {editing.text}
            </span>
          </span>
          <button
            type="button"
            onClick={onClearEdit}
            aria-label={t("common.close")}
            style={{
              background: "none",
              border: 0,
              color: "var(--faint)",
              cursor: "pointer",
              display: "flex",
              padding: 4,
            }}
          >
            <X strokeWidth={2.2} style={{ width: 15, height: 15 }} />
          </button>
        </div>
      ) : null}

      {recording ? (
        <div
          className="ucxp-composer"
          style={{ justifyContent: "space-between" }}
        >
          <span
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              paddingLeft: 8,
            }}
          >
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 999,
                background: "var(--red)",
                animation: "ucxp-boot-pulse 1s infinite",
              }}
            />
            <span
              style={{
                fontSize: 14.5,
                color: "var(--body)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {fmtDur(recMs)}
            </span>
          </span>
          <span style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="ucxp-iconbtn-sm"
              onClick={() => stopRecording(false)}
              aria-label={t("chat.voiceCancel")}
            >
              <X strokeWidth={2.2} />
            </button>
            <button
              type="button"
              className="ucxp-send"
              onClick={() => stopRecording(true)}
              aria-label={t("chat.voiceSend")}
            >
              <ArrowUp strokeWidth={2.4} />
            </button>
          </span>
        </div>
      ) : (
        <div className="ucxp-composer ucxp-compose-orbit">
          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="ucxp-compose-plus"
              onClick={() => {
                setPlusOpen((v) => !v);
                setEmojiOpen(false);
              }}
              aria-label={t("chat.attach")}
              aria-expanded={plusOpen}
            >
              <Plus strokeWidth={2.2} />
            </button>
            {plusOpen ? (
              <div
                className="ucxp-card"
                style={{
                  position: "absolute",
                  left: 0,
                  bottom: 54,
                  zIndex: 30,
                  padding: 6,
                  display: "flex",
                  flexDirection: "column",
                  minWidth: 230,
                  // BUGFIX: the menu is taller than the chat panel on short
                  // viewports and overflowed upward past the panel's clipped
                  // top (first rows hidden behind the conversation header).
                  // Cap it to the free space above the composer and scroll.
                  maxHeight: "min(56vh, calc(100vh - 280px))",
                  overflowY: "auto",
                  overscrollBehavior: "contain",
                }}
              >
                <button
                  type="button"
                  className="ucxp-menu-row"
                  style={{ borderRadius: 11 }}
                  onClick={() => fileRef.current?.click()}
                >
                  <ImageIcon strokeWidth={2} />
                  <span className="ucxp-menu-row-main">
                    <span className="ucxp-menu-row-title">
                      {t("chat.sendPhoto")}
                    </span>
                  </span>
                </button>
                {/* ── SUPER-APP SEALED KINDS — were UI-orphaned in the legacy
                    (unmounted) chat surface; now reachable from the LIVE shell
                    composer. Each sends a sealed E2EE envelope. */}
                <button
                  type="button"
                  className="ucxp-menu-row"
                  style={{ borderRadius: 11 }}
                  disabled={!draft.trim()}
                  onClick={() => {
                    void sendSpecialKind("INK");
                    setPlusOpen(false);
                  }}
                >
                  <Lock strokeWidth={2} />
                  <span className="ucxp-menu-row-main">
                    <span className="ucxp-menu-row-title">
                      {t("chat.sendInk")}
                    </span>
                    <span className="ucxp-menu-row-sub">
                      {t("chat.sendInkHint")}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="ucxp-menu-row"
                  style={{ borderRadius: 11 }}
                  disabled={!draft.trim()}
                  onClick={() => {
                    void sendSpecialKind("BURN");
                    setPlusOpen(false);
                  }}
                >
                  <Flame strokeWidth={2} />
                  <span className="ucxp-menu-row-main">
                    <span className="ucxp-menu-row-title">
                      {t("chat.sendBurn")}
                    </span>
                    <span className="ucxp-menu-row-sub">
                      {t("chat.sendBurnHint")}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="ucxp-menu-row"
                  style={{ borderRadius: 11 }}
                  disabled={!draft.trim()}
                  onClick={() => {
                    void sendSpecialKind("CAPSULE");
                    setPlusOpen(false);
                  }}
                >
                  <Clock strokeWidth={2} />
                  <span className="ucxp-menu-row-main">
                    <span className="ucxp-menu-row-title">
                      {t("chat.sendCapsule")}
                    </span>
                    <span className="ucxp-menu-row-sub">
                      {t("chat.sendCapsuleHint")}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="ucxp-menu-row"
                  style={{ borderRadius: 11 }}
                  onClick={() => {
                    void useErkama.getState().sendRoll("dice", 6);
                    setPlusOpen(false);
                  }}
                >
                  <Dices strokeWidth={2} />
                  <span className="ucxp-menu-row-main">
                    <span className="ucxp-menu-row-title">
                      {t("chat.sendDice")}
                    </span>
                    <span className="ucxp-menu-row-sub">
                      {t("chat.sendDiceHint")}
                    </span>
                  </span>
                </button>
                {/* GIF — GIPHY→Commons cascade through the server proxy;
                    picked bytes flow through the normal E2EE image pipeline. */}
                <button
                  type="button"
                  className="ucxp-menu-row"
                  style={{ borderRadius: 11 }}
                  onClick={() => {
                    setGifOpen(true);
                    setPlusOpen(false);
                  }}
                >
                  <Smile strokeWidth={2} />
                  <span className="ucxp-menu-row-main">
                    <span className="ucxp-menu-row-title">
                      {t("chat.sendGif")}
                    </span>
                    <span className="ucxp-menu-row-sub">
                      {t("chat.sendGifHint")}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="ucxp-menu-row"
                  style={{ borderRadius: 11 }}
                  onClick={() => {
                    void sendSpecialKind("POLL");
                    setPlusOpen(false);
                  }}
                >
                  <BarChart3 strokeWidth={2} />
                  <span className="ucxp-menu-row-main">
                    <span className="ucxp-menu-row-title">
                      {t("chat.sendPoll")}
                    </span>
                    <span className="ucxp-menu-row-sub">
                      {t("chat.sendPollHint")}
                    </span>
                  </span>
                </button>
                {/* SEND LATER — client-side scheduled outbox; the server learns
                    nothing until the dispatch moment, then it travels E2EE. */}
                <button
                  type="button"
                  className="ucxp-menu-row"
                  style={{ borderRadius: 11 }}
                  onClick={() => {
                    setPlusOpen(false);
                    setScheduleOpen(true);
                  }}
                >
                  <CalendarClock strokeWidth={2} />
                  <span className="ucxp-menu-row-main">
                    <span className="ucxp-menu-row-title">
                      {t("tools.schedule")}
                    </span>
                    <span className="ucxp-menu-row-sub">
                      {t("tools.scheduleHint")}
                    </span>
                  </span>
                </button>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "10px 14px",
                  }}
                >
                  <span
                    style={{
                      fontSize: 14.5,
                      fontWeight: 600,
                      color: "var(--ink)",
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <Clock
                      strokeWidth={2}
                      style={{ width: 18, height: 18, color: "var(--body)" }}
                    />
                    {t("chat.disappearing")}
                  </span>
                  <button
                    type="button"
                    className="ucxp-chip"
                    style={{ background: "var(--track)" }}
                    onClick={() => {
                      const idx = TTL_STEPS.findIndex((s) => s.v === ttl);
                      setTtl(TTL_STEPS[(idx + 1) % TTL_STEPS.length].v);
                    }}
                  >
                    {ttl === 0
                      ? t("chat.ttlOff")
                      : (TTL_STEPS.find((s) => s.v === ttl)?.l ??
                        t("chat.ttlOff"))}
                  </button>
                </div>
              </div>
            ) : null}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={onPickImage}
            />
            {gifOpen ? (
              <div style={{ position: "fixed", inset: 0, zIndex: 60 }}>
                <GifPicker
                  onClose={() => setGifOpen(false)}
                  onPick={async (file, title) => {
                    setGifOpen(false);
                    setBusy(true);
                    try {
                      // The picked bytes enter the NORMAL E2EE image pipeline:
                      // client-side AES-GCM encrypt → ciphertext-only upload.
                      await sendImage(
                        file,
                        title.slice(0, 80),
                        ttl,
                        replyTo?.id ?? null,
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </div>
            ) : null}
          </div>

          {/* @MENTION AUTOCOMPLETE — roster filter over the token being typed */}
          {mentionMatches.length > 0 ? (
            <div
              className="ucxp-card"
              role="listbox"
              aria-label={t("chat.mentionPeople")}
              style={{
                position: "absolute",
                left: 8,
                right: 8,
                bottom: "calc(100% + 8px)",
                zIndex: 40,
                padding: 6,
                display: "flex",
                flexDirection: "column",
                gap: 2,
              }}
            >
              {mentionMatches.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className="ucxp-menu-row"
                  style={{ borderRadius: 10, padding: "7px 10px" }}
                  onClick={() => completeMention(u)}
                >
                  <span
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: "50%",
                      display: "grid",
                      placeItems: "center",
                      fontSize: 12,
                      fontWeight: 700,
                      color: "#fff",
                      background: "var(--blue)",
                      flexShrink: 0,
                    }}
                  >
                    {(u.displayName || "?").slice(0, 1).toUpperCase()}
                  </span>
                  <span className="ucxp-menu-row-main">
                    <span className="ucxp-menu-row-title">{u.displayName}</span>
                    <span className="ucxp-menu-row-sub">
                      @{u.username ?? "—"}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          <textarea
            ref={taRef}
            className="ucxp-compose-input"
            rows={1}
            value={draft}
            onChange={(e) => onDraft(e.target.value)}
            spellCheck={useErkama.getState().me?.settings.spellcheck !== false}
            onKeyDown={(e) => {
              // ESC — drop the edit state first (mention popover closes on
              // its own when the @token stops matching).
              if (e.key === "Escape" && editing) {
                e.preventDefault();
                onClearEdit();
                return;
              }
              // Ctrl/Cmd+E — edit the last sent text from anywhere in the
              // composer (the ↑ shortcut only works on an empty field).
              if (e.key.toLowerCase() === "e" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                onStartEditLast();
                return;
              }
              // ↑ EDIT LAST — the shortcut sheet finally tells the truth: ↑
              // on an EMPTY composer starts editing your last sent text.
              if (e.key === "ArrowUp" && draft.length === 0 && !editing) {
                e.preventDefault();
                onStartEditLast();
                return;
              }
              // SEND WITH ENTER (user toggle): on = Enter sends / Shift+Enter
              // is a line break (the default). Off = Enter is a line break and
              // only Ctrl/Cmd+Enter sends — no more half-finished accidents.
              const sendWithEnter =
                useErkama.getState().me?.settings.sendWithEnter !== false;
              const enter = e.key === "Enter" && !e.shiftKey;
              const explicit = e.key === "Enter" && (e.ctrlKey || e.metaKey);
              if (sendWithEnter ? enter : explicit) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={
              editing
                ? t("chat.editingMessage")
                : t("chat.messagePlaceholderSoft")
            }
            disabled={busy}
            aria-label={
              editing
                ? t("chat.editingMessage")
                : t("chat.messagePlaceholderSoft")
            }
          />

          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="ucxp-compose-emoji"
              onClick={() => {
                setEmojiOpen((v) => !v);
                setPlusOpen(false);
              }}
              aria-label={t("chat.emoji")}
              aria-expanded={emojiOpen}
            >
              <Smile strokeWidth={2} />
            </button>
            {/* FULL EMOJI PICKER — 350 emoji, 9 categories, search +
                recents (localStorage), keyboard-friendly. Replaced the old
                18-emoji quick grid. */}
            {emojiOpen ? (
              <div
                style={{
                  position: "absolute",
                  right: 0,
                  bottom: 52,
                  zIndex: 40,
                }}
              >
                <EmojiPicker
                  onPick={(em) => {
                    onDraft(draft + em);
                    taRef.current?.focus();
                  }}
                  onClose={() => setEmojiOpen(false)}
                />
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className="ucxp-compose-emoji"
            onClick={() => void startRecording()}
            aria-label={t("chat.voiceRecord")}
          >
            <Mic strokeWidth={2.1} />
          </button>

          <button
            type="button"
            className={`ucxp-send erk-focus-glow${draft.trim() && !busy ? " erk-armed" : ""}`}
            onClick={() => void send()}
            disabled={!draft.trim() || busy}
            aria-label={t("chat.send")}
          >
            <Send strokeWidth={2.2} />
          </button>
        </div>
      )}

      {/* SEND LATER — queue the draft for a future automatic E2EE dispatch */}
      {scheduleOpen ? (
        <ShellScheduleDialog
          convId={convId}
          initialText={draft}
          replyToId={replyTo?.id ?? null}
          onQueued={() => {
            setScheduleOpen(false);
            // The draft has been scheduled — consume it like a normal send.
            setDraft("");
            saveDraft(useErkama.getState().me?.id, convId, "");
            if (taRef.current) taRef.current.style.height = "auto";
            onClearReply();
            setTyping(false);
            useErkama.getState().pushToast("ok", t("schedule.queuedToast"));
          }}
          onClose={() => setScheduleOpen(false)}
        />
      ) : null}
    </div>
  );
}

/* ═══════════════════ chat column ═══════════════════ */

export default function ChatPane({
  onBack,
  onOpenVerify,
  onToggleDetails,
}: {
  onBack: () => void;
  onOpenVerify: (memberIds: string[]) => void;
  onToggleDetails?: () => void;
}) {
  const { t } = useI18n();
  const activeId = useErkama((s) => s.activeId);
  const conversations = useErkama((s) => s.conversations);
  const threads = useErkama((s) => s.threads);
  const users = useErkama((s) => s.users);
  const presence = useErkama((s) => s.presence);
  const typing = useErkama((s) => s.typing);
  const peerRead = useErkama((s) => s.peerRead);
  const verified = useErkama((s) => s.verified);
  const me = useErkama((s) => s.me);
  const closeConversation = useErkama((s) => s.closeConversation);
  const startCall = useCall((s) => s.startCall);
  const sendReaction = useErkama((s) => s.sendReaction);
  const convPrefs = useErkama((s) => s.convPrefs);
  const applyConvPrefs = useErkama((s) => s.applyConvPrefs);
  const forwardTextTo = useErkama((s) => s.forwardTextTo);
  const [forwarding, setForwarding] = React.useState<{
    id: string;
    text: string;
  } | null>(null);
  // FRESH-MESSAGE ENTRANCE anchor: messages with createdAt AFTER this
  // timestamp animate in (3D settle). History loaded before/around mount
  // never animates; only genuinely live arrivals and optimistic sends do.
  const mountedAtRef = React.useRef(0);
  if (!mountedAtRef.current) mountedAtRef.current = Date.now();
  const mountedAt = mountedAtRef.current;
  // SEND LATER outbox sheet + this conversation's queued sends (hooks are
  // ABOVE the early return — rules-of-hooks).
  const scheduledAll = useErkama((s) => s.scheduled);
  const [scheduledOpen, setScheduledOpen] = React.useState(false);
  const scheduledForConv = React.useMemo(
    () =>
      activeId
        ? scheduledAll
            .filter((s) => s.convId === activeId)
            .sort((a, b) => a.sendAt - b.sendAt)
        : [],
    [scheduledAll, activeId],
  );

  const [replyTo, setReplyTo] = React.useState<{
    id: string;
    name: string;
    preview: string;
  } | null>(null);
  // ── EDIT-IN-PLACE state — the composer doubles as the editor (↑ on an
  // empty composer edits your last sent text; pencil action edits any
  // eligible message; 15-minute window enforced client + server side).
  const [editing, setEditing] = React.useState<{
    id: string;
    text: string;
  } | null>(null);
  React.useEffect(() => {
    setEditing(null);
  }, [activeId]);
  const startEdit = React.useCallback((m: { id: string; text: string }) => {
    setReplyTo(null);
    setEditing(m);
  }, []);
  const onStartEditLast = React.useCallback(() => {
    if (!activeId) return;
    const mine = (
      useErkama.getState().threads[activeId]?.messages ?? []
    ).filter(
      (m) =>
        m.senderId === me?.id &&
        m.kind === "TEXT" &&
        typeof useErkama.getState().threads[activeId]?.plaintext[m.id] ===
          "string",
    );
    const last = mine[mine.length - 1];
    const pt = last
      ? useErkama.getState().threads[activeId]?.plaintext[last.id]
      : null;
    if (last && typeof pt === "string") startEdit({ id: last.id, text: pt });
  }, [activeId, me?.id, startEdit]);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  // ── UNREAD DIVIDER anchor ── the wall-clock moment this conversation
  // was opened; the first incoming message after it carries the "new
  // messages" separator. (Conv-open marks read instantly, so unread
  // count cannot be used — this is the honest visual boundary.)
  const openedAtRef = React.useRef<number>(0);
  React.useEffect(() => {
    if (activeId) openedAtRef.current = Date.now();
  }, [activeId]);
  // ── SCROLL-TO-BOTTOM FAB state ── shows when the user is scrolled up;
  // carries the number of messages that landed below the viewport.
  const [awayFromBottom, setAwayFromBottom] = React.useState(false);
  const [belowCount, setBelowCount] = React.useState(0);

  const onBodyScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    setAwayFromBottom(!near);
    if (near) setBelowCount(0);
    // Near the top → widen the render window (older history chunks).
    if (el.scrollTop < 480) {
      const cur = renderLimitRef.current;
      if (cur < visibleCountRef.current) {
        preGrowHeightRef.current = el.scrollHeight;
        const next = cur + RENDER_WINDOW;
        renderLimitRef.current = next;
        setRenderLimit(next);
      }
    }
  }, []);

  const scrollToBottom = React.useCallback(() => {
    const el = scrollRef.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    setBelowCount(0);
  }, []);

  const conv = activeId
    ? conversations.find((c) => c.id === activeId)
    : undefined;
  const thread = activeId ? threads[activeId] : undefined;
  const other =
    conv?.type === "DIRECT"
      ? (conv.members.find((m) => m.id !== me?.id) ?? conv.members[0])
      : undefined;
  const memberIds = conv
    ? conv.members.filter((m) => m.id !== me?.id).map((m) => m.id)
    : [];
  const convTyping = activeId ? typing[activeId] : undefined;
  const typingNames = convTyping
    ? Object.keys(convTyping)
        .map((uid) => users[uid]?.displayName ?? "")
        .filter(Boolean)
    : [];

  const messages = thread?.messages ?? [];
  const visibleMessages = messages.filter(
    (m) => m.kind !== "REACTION" && m.kind !== "VOTE" && m.kind !== "SIGNAL",
  );

  // ── RENDER WINDOW (performance) ────────────────────────────────
  // A thread with thousands of bubbles makes React re-diff all of them
  // on every keystroke/arrival. Only the most recent RENDER_WINDOW
  // messages live in the DOM; scrolling near the top widens the window
  // in chunks, with the scroll offset preserved so nothing jumps.
  const RENDER_WINDOW = 120;
  const [renderLimit, setRenderLimit] = React.useState(RENDER_WINDOW);
  const renderLimitRef = React.useRef(RENDER_WINDOW);
  const preGrowHeightRef = React.useRef<number | null>(null);
  const visibleCountRef = React.useRef(0);
  visibleCountRef.current = visibleMessages.length;
  React.useEffect(() => {
    renderLimitRef.current = RENDER_WINDOW;
    setRenderLimit(RENDER_WINDOW); // fresh window per conversation
  }, [activeId]);
  // Restore the scroll position after the window grows (content was
  // inserted above the viewport; without this the view jumps).
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && preGrowHeightRef.current !== null) {
      const delta = el.scrollHeight - preGrowHeightRef.current;
      if (delta > 0) el.scrollTop += delta;
      preGrowHeightRef.current = null;
    }
  }, [renderLimit]);
  const windowed =
    visibleMessages.length > renderLimit
      ? visibleMessages.slice(-renderLimit)
      : visibleMessages;

  // reaction envelopes → targetId → emoji list
  const reactionMap = React.useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const m of messages) {
      if (m.kind !== "REACTION") continue;
      const p = parseSealed(thread?.plaintext[m.id]);
      const targetId = p?.targetId;
      const emoji = p?.emoji;
      if (typeof targetId === "string" && typeof emoji === "string") {
        (map[targetId] ??= []).push(emoji);
      }
    }
    return map;
  }, [messages, thread?.plaintext]);

  // auto-scroll: stick to bottom when near it or when own message lands
  const msgCount = messages.length;
  const prevMsgCount = React.useRef(0);
  React.useEffect(() => {
    // Count how many messages arrived BELOW the viewport while away —
    // that is the FAB badge (the classic unread-above-the-fold pattern).
    if (awayFromBottom && msgCount > prevMsgCount.current) {
      setBelowCount((c) => c + (msgCount - prevMsgCount.current));
    }
    prevMsgCount.current = msgCount;
    const el = scrollRef.current;
    if (!el || !activeId) return;
    const lastMsg = useErkama
      .getState()
      .threads[activeId]?.messages.slice(-1)[0];
    const isOwnLast = !!lastMsg && lastMsg.senderId === me?.id;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    if (nearBottom || isOwnLast)
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [msgCount, activeId, me?.id, typingNames.length]);

  // ── empty / opening states ──
  // Two distinct cases that must never render the same copy:
  //  · activeId set but the roster entry hasn't landed yet (opened from
  //    search, a deep link or a notification tap) → an OPENING skeleton.
  //    The "pick a conversation" copy here made the empty state and the
  //    opening chat appear simultaneously (the reported layout bug).
  //  · nothing selected at all → the idle empty state.
  if (!conv || !activeId) {
    if (activeId) {
      return (
        <div className="ucxp-col ucxp-chat-col" aria-busy="true">
          <div className="ucxp-chat-head">
            <span
              className="animate-pulse"
              style={{
                width: 190,
                height: 20,
                borderRadius: 9,
                background: "rgba(120,130,150,0.16)",
              }}
            />
          </div>
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 16,
            }}
          >
            <span
              className="ucxp-avatar animate-pulse"
              style={{
                width: 74,
                height: 74,
                background: "rgba(255,255,255,0.6)",
              }}
            />
            <span
              className="animate-pulse"
              style={{
                width: 220,
                height: 13,
                borderRadius: 7,
                background: "rgba(120,130,150,0.13)",
              }}
            />
          </div>
        </div>
      );
    }
    return (
      <div
        className="ucxp-col ucxp-chat-col"
        style={{
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          textAlign: "center",
          padding: 30,
        }}
      >
        <span
          className="ucxp-avatar"
          style={{ width: 74, height: 74, background: "rgba(255,255,255,0.6)" }}
        >
          <Lock
            strokeWidth={1.8}
            style={{ width: 28, height: 28, color: "var(--blue)" }}
          />
        </span>
        <h2 style={{ fontSize: 21, fontWeight: 700, color: "var(--ink)" }}>
          {t("shell.emptyChatTitle")}
        </h2>
        <p
          style={{
            fontSize: 14.5,
            color: "var(--muted)",
            maxWidth: 300,
            lineHeight: 1.5,
          }}
        >
          {t("shell.emptyChatSub")}
        </p>
      </div>
    );
  }

  const title =
    conv.type === "DIRECT"
      ? (other?.displayName ?? conv.name ?? "")
      : (conv.name ?? "");
  const online = other ? presence[other.id] === true : false;
  const isGroup = conv.type === "GROUP";
  // peer read-receipt for THIS conversation — ISO timestamp of the peer's
  // last-read moment (drives the blue double-check on own messages)
  const lastReadAt = activeId ? peerRead[activeId] : undefined;

  return (
    <div className="ucxp-col ucxp-chat-col">
      {/* header */}
      {forwarding ? (
        <div
          className="fixed inset-0 z-[280] flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t("chat.forwardTo")}
          onClick={() => setForwarding(null)}
        >
          <div
            className="w-full max-w-sm rounded-3xl border border-black/8 bg-white p-4 shadow-2xl"
            style={{ background: "rgba(255,255,255,0.98)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <div className="font-ndot text-[10px] tracking-[0.28em] text-black/60">
                {t("chat.forwardTo")}
              </div>
              <button
                type="button"
                onClick={() => setForwarding(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-black/50 transition-colors hover:bg-black/5"
                aria-label={t("common.close")}
              >
                <X size={15} aria-hidden />
              </button>
            </div>
            <div className="ucxp-scroll max-h-72 overflow-y-auto">
              {conversations
                .filter((c) => c.id !== activeId)
                .map((c) => {
                  const cname =
                    c.type === "DIRECT"
                      ? (c.members.find((m) => m.id !== me?.id)?.displayName ??
                        c.name ??
                        "")
                      : (c.name ?? "");
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-start transition-colors hover:bg-black/4"
                      onClick={() => {
                        const payload = forwarding;
                        setForwarding(null);
                        if (payload) void forwardTextTo(c.id, payload.text);
                      }}
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/6 text-[13px] font-bold text-black/60">
                        {cname.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-black/80">
                        {cname}
                      </span>
                      <Forward
                        size={13}
                        className="text-black/30"
                        aria-hidden
                      />
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      ) : null}

      <div className="ucxp-chat-head">
        <button
          type="button"
          className="ucxp-iconbtn-sm ucxp-mobile-back"
          onClick={() => {
            onBack();
            closeConversation();
          }}
          aria-label={t("common.back")}
        >
          <ArrowLeft strokeWidth={2.2} />
        </button>
        {isGroup ? (
          <GroupAvatar
            members={conv.members.filter((mm) => mm.id !== me?.id)}
            size={52}
          />
        ) : (
          <Avatar user={other} size={52} online={online} />
        )}
        <div style={{ minWidth: 0 }}>
          <div className="ucxp-chat-head-name truncate">
            {title || t("shell.unnamedGroup")}
          </div>
          <div className={`ucxp-chat-head-sub ${online ? "" : "is-muted"}`}>
            {typingNames.length > 0 ? (
              <span style={{ color: "var(--blue)" }}>
                {isGroup
                  ? `${typingNames[0]} ${t("chat.isTyping")}`
                  : t("chat.isTyping")}
              </span>
            ) : isGroup ? (
              t("shell.membersCount", { count: conv.members.length })
            ) : online ? (
              t("shell.presenceOnline")
            ) : (
              t("chat.encryptedChannel")
            )}
          </div>
        </div>
        <div className="ucxp-chat-head-actions">
          <button
            type="button"
            className="ucxp-iconbtn"
            onClick={() => void startCall(activeId, "audio")}
            aria-label={t("shell.startAudio")}
            title={t("shell.startAudio")}
          >
            <Phone strokeWidth={2} />
          </button>
          <button
            type="button"
            className="ucxp-iconbtn"
            onClick={() => void startCall(activeId, "video")}
            aria-label={t("shell.startVideo")}
            title={t("shell.startVideo")}
          >
            <Video strokeWidth={2} />
          </button>
          <button
            type="button"
            className="ucxp-iconbtn"
            onClick={() =>
              onToggleDetails ? onToggleDetails() : onOpenVerify(memberIds)
            }
            aria-label={t("common.more")}
          >
            <MoreHorizontal strokeWidth={2} />
          </button>
        </div>
      </div>

      {/* SEND LATER strip — pending scheduled sends for THIS chat (tap to
          manage: cancel, send now, or see every queued send across chats). */}
      {scheduledForConv.length > 0 ? (
        <button
          type="button"
          onClick={() => setScheduledOpen(true)}
          className="ucxp-sched-strip"
        >
          <CalendarClock
            strokeWidth={2.1}
            style={{
              width: 14,
              height: 14,
              color: "var(--blue)",
              flexShrink: 0,
            }}
          />
          <span className="ucxp-sched-count">
            {t("schedule.pending", { n: scheduledForConv.length })}
          </span>
          <span className="ucxp-sched-next">
            {t("schedule.next", {
              time: new Date(scheduledForConv[0].sendAt).toLocaleTimeString(
                undefined,
                {
                  hour: "2-digit",
                  minute: "2-digit",
                },
              ),
            })}
          </span>
        </button>
      ) : null}

      {/* body */}
      <div
        className="ucxp-chat-body ucxp-scroll"
        ref={scrollRef}
        onScroll={onBodyScroll}
      >
        {/* scroll-to-bottom FAB — visible whenever the viewport left the bottom */}
        {awayFromBottom ? (
          <button
            type="button"
            className="ucxp-scrollfab"
            onClick={scrollToBottom}
            aria-label={t("chat.jumpToLatest")}
            title={t("chat.jumpToLatest")}
          >
            <ChevronDown strokeWidth={2.2} style={{ width: 15, height: 15 }} />
            {belowCount > 0 ? (
              <span className="ucxp-scrollfab-badge">{belowCount}</span>
            ) : null}
          </button>
        ) : null}
        {/* LOAD OLDER — before-cursor history: the thread used to hard-stop
            at the last 200 rows; now the top of the scrollback is a cursor. */}
        {messages.length > 0 ? (
          <button
            type="button"
            className="ucxp-day"
            style={{
              display: "flex",
              margin: "0 auto",
              marginBottom: 6,
              padding: "6px 14px",
              borderRadius: 999,
              border: "1px solid var(--edge)",
              background: "var(--card)",
              cursor: "pointer",
              color: "var(--muted)",
              fontWeight: 600,
              fontSize: 11.5,
            }}
            onClick={() => {
              void useErkama.getState().loadOlderMessages();
            }}
          >
            <History
              strokeWidth={2}
              style={{
                width: 12,
                height: 12,
                verticalAlign: -2,
                marginRight: 5,
              }}
            />
            {t("chat.loadOlder")}
          </button>
        ) : null}

        {/* PINNED MESSAGES banner — user-pinned rows (zero-knowledge,
            client-only prefs) above the topic banner. Max 3 per chat. */}
        {activeId && (convPrefs.pinnedMsgs[activeId] ?? []).length > 0 ? (
          <div
            className="ucxp-pinned"
            style={{
              alignItems: "flex-start",
              flexDirection: "column",
              gap: 4,
            }}
          >
            {(convPrefs.pinnedMsgs[activeId] ?? []).map((pid) => {
              const pm = messages.find((mm) => mm.id === pid);
              const ppt = pm ? thread?.plaintext[pid] : undefined;
              return (
                <span
                  key={pid}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    minWidth: 0,
                    width: "100%",
                  }}
                >
                  <Pin
                    strokeWidth={2.1}
                    style={{ width: 13, height: 13, flexShrink: 0 }}
                  />
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span className="ucxp-pinned-label">
                      {t("chat.pinnedMessage")}
                    </span>
                    <span
                      className="ucxp-pinned-text"
                      style={{ display: "block" }}
                    >
                      {typeof ppt === "string" && ppt.length > 0
                        ? ppt.slice(0, 90)
                        : t("bubble.encryptedMessage")}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={t("chat.unpin")}
                    title={t("chat.unpin")}
                    onClick={() =>
                      applyConvPrefs((p) => toggleMsgPin(p, activeId, pid))
                    }
                    style={{
                      background: "none",
                      border: 0,
                      color: "var(--faint)",
                      cursor: "pointer",
                      display: "flex",
                      padding: 2,
                    }}
                  >
                    <X strokeWidth={2.2} style={{ width: 13, height: 13 }} />
                  </button>
                </span>
              );
            })}
          </div>
        ) : null}

        {/* pinned banner — group topic / shared note (exact design) */}
        {conv.topic ? (
          <div className="ucxp-pinned">
            <Pin strokeWidth={2.1} />
            <span style={{ minWidth: 0 }}>
              <span className="ucxp-pinned-label">
                {t("shell.pinnedLabel")}
              </span>
              <span className="ucxp-pinned-text" style={{ display: "block" }}>
                {conv.topic}
              </span>
            </span>
          </div>
        ) : null}

        {/* encryption system pill */}
        <span className="ucxp-syspill">
          <Lock strokeWidth={2.1} />
          {isGroup ? t("chat.e2eeGroup") : t("chat.e2eeOnlyBetween")}
        </span>

        {thread?.loading ? (
          <span className="ucxp-day">{t("common.loading")}</span>
        ) : null}

        {/* render-window honesty pill — the thread is windowed; scrolling
            up loads older history in chunks (performance). */}
        {windowed.length < visibleMessages.length ? (
          <span className="ucxp-day" title="Scroll up to load older messages">
            {t("chat.windowedHistory", {
              shown: windowed.length,
              total: visibleMessages.length,
            })}
          </span>
        ) : null}

        {windowed.map((m, i) => {
          const prev = windowed[i - 1];
          const next = windowed[i + 1];
          const showDay =
            !prev ||
            new Date(prev.createdAt).toDateString() !==
              new Date(m.createdAt).toDateString();
          const mine = m.senderId === me?.id;
          const pt = thread?.plaintext[m.id];
          const sealed = parseSealed(pt);
          const sender = users[m.senderId] ?? m.sender;
          const reactions = reactionMap[m.id] ?? [];
          const starred = convPrefs.stars.includes(m.id);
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
          const streakFirst = !sameSenderAsPrev;
          const streakLast = !sameSenderAsNext;
          // UNREAD DIVIDER — first non-own message that arrived after this
          // conversation was opened (previous visit boundary).
          const showUnreadDivider =
            i > 0 &&
            !mine &&
            m.kind !== "SYSTEM" &&
            openedAtRef.current > 0 &&
            new Date(m.createdAt).getTime() > openedAtRef.current &&
            (() => {
              const p = visibleMessages[i - 1];
              return !(
                p && new Date(p.createdAt).getTime() > openedAtRef.current
              );
            })();

          return (
            <React.Fragment key={m.id}>
              {showUnreadDivider ? (
                <div
                  className="ucxp-unread-divider"
                  role="separator"
                  aria-label={t("chat.newMessages")}
                >
                  <span>{t("chat.newMessages")}</span>
                </div>
              ) : null}
              {showDay ? (
                <span className="ucxp-day">{fmtDay(m.createdAt)}</span>
              ) : null}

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
                  }${i === visibleMessages.length - 1 ? " is-last" : ""}`}
                  onDoubleClick={() => {
                    // DOUBLE-CLICK → REPLY (WhatsApp muscle memory). The
                    // hover action stays for single-pointer/touch users.
                    const dblPt = thread?.plaintext[m.id];
                    setReplyTo({
                      id: m.id,
                      name:
                        users[m.senderId]?.displayName ??
                        m.sender?.displayName ??
                        "",
                      preview:
                        typeof dblPt === "string" && dblPt
                          ? dblPt.replace(/\s+/g, " ").slice(0, 80)
                          : m.kind === "IMAGE"
                            ? t("bubble.photo")
                            : t("bubble.encryptedMessage"),
                    });
                  }}
                >
                  {/* group sender label — accent color from the sender's
                      public profile (user data, inline is intentional) */}
                  {isGroup && !mine && streakFirst ? (
                    <span
                      className="ucxp-sender-name"
                      style={
                        sender?.accent ? { color: sender.accent } : undefined
                      }
                    >
                      {sender?.displayName}
                    </span>
                  ) : null}
                  {/* hover actions — reply + quick reactions (the reply/reaction
                      rendering existed but nothing could ever trigger it) */}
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
                          void navigator.clipboard
                            ?.writeText(pt)
                            .catch(() => {});
                          useErkama
                            .getState()
                            .pushToast("ok", "COPIED TO CLIPBOARD");
                        }}
                      >
                        <Copy
                          strokeWidth={2.1}
                          style={{ width: 13, height: 13 }}
                        />
                      </button>
                    ) : null}
                    {/* EDIT — re-open your own text message in the
                          composer (15-minute window; the pencil strip marks
                          the composer while editing). */}
                    {mine &&
                    m.kind === "TEXT" &&
                    typeof pt === "string" &&
                    pt.length > 0 &&
                    !parseSealed(pt) &&
                    Date.now() - new Date(m.createdAt).getTime() <
                      15 * 60_000 ? (
                      <button
                        type="button"
                        className="ucxp-msg-action"
                        aria-label={t("chat.editMessage")}
                        title={t("chat.editMessage")}
                        onClick={() => startEdit({ id: m.id, text: pt })}
                      >
                        <Pencil
                          strokeWidth={2.1}
                          style={{ width: 13, height: 13 }}
                        />
                      </button>
                    ) : null}
                    {/* PIN MESSAGE — zero-knowledge client-side pin (max 3
                          per chat; shows in the banner above the thread). */}
                    <button
                      type="button"
                      className="ucxp-msg-action"
                      aria-label={t("chat.pinMessage")}
                      title={t("chat.pinMessage")}
                      onClick={() =>
                        activeId &&
                        applyConvPrefs((p) => toggleMsgPin(p, activeId, m.id))
                      }
                      style={
                        activeId &&
                        (convPrefs.pinnedMsgs[activeId] ?? []).includes(m.id)
                          ? { color: "var(--blue)" }
                          : undefined
                      }
                    >
                      <Pin
                        strokeWidth={2.1}
                        style={{ width: 13, height: 13 }}
                      />
                    </button>
                    {/* STAR — local saved-messages marker (zero-knowledge) */}
                    <button
                      type="button"
                      className="ucxp-msg-action"
                      aria-label={
                        starred ? t("common.unstar") : t("common.star")
                      }
                      title={starred ? t("common.unstar") : t("common.star")}
                      onClick={() => applyConvPrefs((p) => toggleStar(p, m.id))}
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
                        onClick={() => setForwarding({ id: m.id, text: pt })}
                      >
                        <Forward
                          strokeWidth={2.1}
                          style={{ width: 13, height: 13 }}
                        />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="ucxp-msg-action"
                      aria-label={t("common.reply")}
                      title={t("common.reply")}
                      onClick={() =>
                        setReplyTo({
                          id: m.id,
                          name:
                            users[m.senderId]?.displayName ??
                            m.sender?.displayName ??
                            "",
                          preview:
                            typeof pt === "string" && pt
                              ? pt.replace(/\s+/g, " ").slice(0, 80)
                              : m.kind === "IMAGE"
                                ? t("bubble.photo")
                                : t("bubble.encryptedMessage"),
                        })
                      }
                    >
                      <Reply
                        strokeWidth={2.1}
                        style={{ width: 13, height: 13 }}
                      />
                    </button>
                    {(["❤️", "👍", "😂"] as const).map((e) => (
                      <button
                        key={e}
                        type="button"
                        className="ucxp-msg-action is-emoji"
                        aria-label={`React ${e}`}
                        title={`React ${e}`}
                        onClick={() => void sendReaction(m.id, e)}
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
                        Array.isArray(sealed.wave)
                          ? (sealed.wave as number[])
                          : []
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
                    <ShellPollBody
                      m={m}
                      sealed={sealed}
                      mine={mine}
                      threadMessages={messages}
                      threadPlaintext={thread?.plaintext ?? {}}
                    />
                  ) : sealed?.t === "roll" ? (
                    <div className="ucxp-bubble">
                      🎲 {String(sealed.game ?? "roll")}
                      {typeof sealed.value === "number"
                        ? ` → ${sealed.value}`
                        : ""}
                    </div>
                  ) : sealed?.t === "iou" ? (
                    <div className="ucxp-bubble">
                      💳 {t("preview.iou")}
                      {typeof sealed.amountCents === "number"
                        ? ` · ${(sealed.amountCents as number) / 100} ${String(sealed.currency ?? "")}`
                        : ""}
                    </div>
                  ) : null}

                  {m.kind === "TEXT"
                    ? (() => {
                        // reply preview
                        const quoted = m.replyToId
                          ? messages.find((q) => q.id === m.replyToId)
                          : undefined;
                        const quotedPt = quoted
                          ? thread?.plaintext[quoted.id]
                          : undefined;
                        let quotedPreview: string | null = null;
                        if (
                          typeof quotedPt === "string" &&
                          quotedPt.length > 0
                        ) {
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
                        return (
                          <div
                            className="ucxp-bubble"
                            style={{
                              fontSize:
                                FONT_SCALE_PX[me?.settings.fontScale ?? "m"] ??
                                undefined,
                            }}
                          >
                            {quoted && quotedPreview ? (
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
                                  {quoted.sender?.displayName ??
                                    users[quoted.senderId]?.displayName ??
                                    ""}
                                </strong>
                                {quotedPreview.slice(0, 90)}
                              </span>
                            ) : null}
                            {pt === null || pt === undefined
                              ? t("bubble.encryptedMessage")
                              : pt.length === 0
                                ? t("bubble.encryptedMessage")
                                : parseSealed(pt)
                                  ? t("bubble.encryptedMessage")
                                  : renderChatText(
                                      pt,
                                      me?.settings.markdown !== false,
                                    )}
                          </div>
                        );
                      })()
                    : null}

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
                      {thread?.senderVerified[m.id] ? (
                        <ShieldCheck
                          strokeWidth={2}
                          style={{ color: "var(--green)" }}
                        />
                      ) : null}
                      {fmtTime(m.createdAt)}
                      {/* delivery ticks — single check = sent, double check in the
                        accent blue = read (peer read-receipt timestamp covers it) */}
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
        })}

        {/* typing indicator */}
        {typingNames.length > 0 ? (
          <span className="ucxp-typing">
            <span className="ucxp-typing-dots" aria-hidden>
              <span />
              <span />
              <span />
            </span>
            {isGroup
              ? `${typingNames[0]} ${t("chat.isTyping")}`
              : t("chat.isTyping")}
          </span>
        ) : null}
      </div>

      <Composer
        onBack={onBack}
        convId={activeId}
        replyTo={replyTo}
        onClearReply={() => setReplyTo(null)}
        editing={editing}
        onClearEdit={() => setEditing(null)}
        members={conv.members}
        onStartEditLast={onStartEditLast}
      />

      {/* SEND LATER outbox sheet — every queued send across chats */}
      {scheduledOpen ? (
        <ShellScheduledSheet onClose={() => setScheduledOpen(false)} />
      ) : null}
    </div>
  );
}

/* ═══════════════════ SEND LATER — schedule dialog ═══════════════════ */

function ShellScheduleDialog({
  convId,
  initialText,
  replyToId,
  onQueued,
  onClose,
}: {
  convId: string;
  initialText: string;
  replyToId: string | null;
  onQueued: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [text, setText] = React.useState(initialText);
  const [presetIdx, setPresetIdx] = React.useState(0);
  const [sendAt, setSendAt] = React.useState(() => Date.now() + 5 * 60_000);
  const [busy, setBusy] = React.useState(false);

  const presets: Array<{ label: string; at: () => number }> = [
    { label: "5 MIN", at: () => Date.now() + 5 * 60_000 },
    { label: "15 MIN", at: () => Date.now() + 15 * 60_000 },
    { label: "1 HOUR", at: () => Date.now() + 60 * 60_000 },
    { label: "3 HOURS", at: () => Date.now() + 3 * 60 * 60_000 },
    { label: t("schedule.tonight"), at: () => nextClockAt(21, 0) },
    { label: t("schedule.tomorrow"), at: () => nextClockAt(9, 0) },
  ];

  const queue = () => {
    const clean = text.trim().slice(0, 4000);
    if (!clean || busy) return;
    setBusy(true);
    try {
      if (
        useErkama.getState().scheduleMessage(convId, clean, sendAt, replyToId)
      )
        onQueued();
    } finally {
      setBusy(false);
    }
  };

  const inPast = sendAt <= Date.now() + 5_000;

  return (
    <div
      className="fixed inset-0 z-[280] flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t("schedule.title")}
      onClick={onClose}
    >
      <div
        className="ucxp-scroll w-full max-w-md rounded-3xl border border-black/8 bg-white p-4 shadow-2xl"
        style={{ background: "rgba(255,255,255,0.98)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-center justify-between px-1">
          <div className="font-ndot text-[10px] tracking-[0.28em] text-black/60">
            {t("schedule.title")}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-black/50 transition-colors hover:bg-black/5"
            aria-label={t("common.close")}
          >
            <X size={15} aria-hidden />
          </button>
        </div>
        <p className="px-1 pb-3 text-[12px] leading-relaxed text-black/55">
          {t("schedule.hint")}
        </p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 4000))}
          maxLength={4000}
          rows={4}
          placeholder={t("chat.messagePlaceholderSoft")}
          aria-label={t("schedule.title")}
          className="ucxp-scroll min-h-[92px] w-full resize-none rounded-2xl border border-black/10 bg-white px-3.5 py-2.5 text-[14px] leading-snug text-black outline-none placeholder:text-black/35 focus:border-black/25"
          style={{ background: "rgba(0,0,0,0.03)" }}
        />
        <div className="mt-3 px-1 font-ndot text-[9.5px] tracking-[0.24em] text-black/45">
          {t("schedule.when")}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5 px-1">
          {presets.map((p, i) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setPresetIdx(i);
                setSendAt(p.at());
              }}
              aria-pressed={presetIdx === i}
              className={`h-9 rounded-full border px-3.5 text-[11px] font-bold transition-colors ${
                presetIdx === i
                  ? "border-transparent bg-[var(--blue)] text-white"
                  : "border-black/12 bg-white text-black/60 hover:border-black/30 hover:text-black"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div
          className="mt-3 flex items-center gap-2.5 rounded-2xl border border-black/10 px-3.5 py-2.5"
          style={{ background: "rgba(0,0,0,0.03)" }}
        >
          <CalendarClock
            size={15}
            className="shrink-0 text-[var(--blue)]"
            aria-hidden
          />
          <input
            type="datetime-local"
            value={(() => {
              const d = new Date(sendAt);
              const pad = (n: number) => String(n).padStart(2, "0");
              return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
            })()}
            min={(() => {
              const d = new Date();
              const pad = (n: number) => String(n).padStart(2, "0");
              return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
            })()}
            onChange={(e) => {
              const ts = new Date(e.target.value).getTime();
              if (Number.isFinite(ts)) {
                setSendAt(ts);
                setPresetIdx(-1);
              }
            }}
            aria-label={t("schedule.custom")}
            className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-black outline-none [color-scheme:light]"
          />
        </div>
        <div
          className="mt-2.5 flex items-center gap-2 rounded-2xl border border-black/8 px-3.5 py-2.5"
          style={{ background: "rgba(0,0,0,0.02)" }}
        >
          <Clock size={14} className="shrink-0 text-black/40" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-black/75">
            {t("schedule.sendAt", {
              time: new Date(sendAt).toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              }),
            })}
          </span>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-full border border-black/12 px-4 text-[12.5px] font-bold text-black/60 transition-colors hover:bg-black/5"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={queue}
            disabled={!text.trim() || inPast || busy}
            className="flex h-10 items-center gap-1.5 rounded-full bg-[var(--blue)] px-4 text-[12.5px] font-bold text-white transition-all hover:opacity-90 disabled:opacity-40"
          >
            <CalendarClock size={14} aria-hidden />
            {t("schedule.queue")}
          </button>
        </div>
        <div className="mt-3 text-center">
          <span className="text-[10.5px] font-semibold text-black/40">
            {t("schedule.privacyNote")}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════ SEND LATER — outbox sheet ═══════════════════ */

function ShellScheduledSheet({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const scheduled = useErkama((s) => s.scheduled);
  const conversations = useErkama((s) => s.conversations);
  const me = useErkama((s) => s.me);
  // 1-second re-render so the countdowns tick.
  const [, setTick] = React.useState(0);
  React.useEffect(() => {
    const iv = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(iv);
  }, []);

  const nameOf = (cid: string): string => {
    const c = conversations.find((x) => x.id === cid);
    if (!c) return t("schedule.convGone");
    if (c.name) return c.name;
    const other = c.members.find((m) => m.id !== me?.id);
    return other?.displayName ?? t("schedule.convGone");
  };

  const items = [...scheduled].sort((a, b) => a.sendAt - b.sendAt);

  return (
    <div
      className="fixed inset-0 z-[280] flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t("schedule.outboxTitle")}
      onClick={onClose}
    >
      <div
        className="ucxp-scroll w-full max-w-md rounded-3xl border border-black/8 bg-white p-4 shadow-2xl"
        style={{ background: "rgba(255,255,255,0.98)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-center justify-between px-1">
          <div className="font-ndot text-[10px] tracking-[0.28em] text-black/60">
            {t("schedule.outboxTitle")}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-black/50 transition-colors hover:bg-black/5"
            aria-label={t("common.close")}
          >
            <X size={15} aria-hidden />
          </button>
        </div>
        <p className="px-1 pb-3 text-[12px] leading-relaxed text-black/55">
          {t("schedule.outboxHint")}
        </p>
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <CalendarClock size={26} className="text-black/30" aria-hidden />
            <span className="text-[12.5px] font-semibold text-black/50">
              {t("schedule.empty")}
            </span>
          </div>
        ) : (
          <div className="ucxp-scroll max-h-80 space-y-2 overflow-y-auto px-1">
            {items.map((s) => {
              const due = s.sendAt <= Date.now();
              const retrying = s.attempts > 0 && due;
              return (
                <div
                  key={s.id}
                  className="rounded-2xl border px-3.5 py-2.5"
                  style={{
                    borderColor: retrying
                      ? "rgba(215,25,33,0.4)"
                      : "rgba(0,0,0,0.08)",
                    background: "rgba(0,0,0,0.02)",
                  }}
                >
                  <div className="flex items-center gap-2">
                    <Clock
                      size={13}
                      className="shrink-0 text-[var(--blue)]"
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-black/80">
                      {nameOf(s.convId)}
                    </span>
                    <span
                      className="shrink-0 text-[11px] font-semibold tabular-nums"
                      style={{
                        color: retrying
                          ? "var(--erk-red, #D71921)"
                          : "rgba(0,0,0,0.45)",
                      }}
                    >
                      {retrying
                        ? t("schedule.retrying", { n: s.attempts })
                        : due
                          ? t("schedule.sending")
                          : formatDistanceToNow(new Date(s.sendAt), {
                              addSuffix: true,
                            })}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 break-words text-[13px] leading-snug text-black/80">
                    {s.text}
                  </p>
                  <div className="mt-2 flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-[10.5px] font-semibold text-black/40">
                      {new Date(s.sendAt).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => useErkama.getState().cancelScheduled(s.id)}
                      className="flex h-9 items-center gap-1 rounded-full border border-black/12 px-3 text-[10.5px] font-bold text-black/55 transition-colors hover:border-black/30 hover:text-black"
                    >
                      <X size={11} aria-hidden />
                      {t("schedule.cancel")}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        useErkama.getState().sendScheduledNow(s.id)
                      }
                      disabled={due && !retrying}
                      className="flex h-9 items-center gap-1 rounded-full bg-[var(--blue)] px-3 text-[10.5px] font-bold text-white transition-all hover:opacity-90 disabled:opacity-40"
                    >
                      <Send size={11} aria-hidden />
                      {t("schedule.sendNow")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-3 text-center">
          <span className="text-[10.5px] font-semibold text-black/40">
            {t("schedule.privacyNote")}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════ INTERACTIVE E2EE POLL ═══════════════════ */

/** Live tally over sealed VOTE envelopes (latest vote per sender wins),
 *  poll-close via the sealed SIGNAL protocol envelope ({t:'pollclose'}).
 *  Fully interactive: tap to vote, revote freely, author can close. */
function ShellPollBody({
  m,
  sealed,
  mine,
  threadMessages,
  threadPlaintext,
}: {
  m: MessageDTO;
  sealed: Record<string, unknown>;
  mine: boolean;
  threadMessages: MessageDTO[];
  threadPlaintext: Record<string, string | null>;
}) {
  const { t } = useI18n();
  const myId = useErkama((s) => s.me?.id);
  const [busyVote, setBusyVote] = React.useState(false);

  const question =
    typeof sealed.question === "string" ? sealed.question : t("preview.poll");
  const options = Array.isArray(sealed.options)
    ? (sealed.options as string[])
    : [];
  const qid = typeof sealed.qid === "string" ? sealed.qid : m.id;

  const tally = React.useMemo(() => {
    const counts: number[] = options.map(() => 0);
    const latest = new Map<string, number>();
    let closed = false;
    for (const msg of threadMessages) {
      const raw = threadPlaintext[msg.id];
      if (typeof raw !== "string") continue;
      if (msg.kind === "SIGNAL") {
        try {
          const sig = JSON.parse(raw) as { t?: string; qid?: string };
          // Author-enforced governance: only the poll AUTHOR's close signal
          // freezes voting (envelopes are signed, senderId is server
          // truth) — a rogue member client cannot close anyone else's poll.
          if (
            sig &&
            sig.t === "pollclose" &&
            sig.qid === qid &&
            msg.senderId === m.senderId
          )
            closed = true;
        } catch {
          /* malformed signal */
        }
        continue;
      }
      if (msg.kind !== "VOTE") continue;
      try {
        const v = JSON.parse(raw) as {
          t?: string;
          qid?: string;
          optionIdx?: number;
        };
        if (!v || v.t !== "vote" || v.qid !== qid) continue;
        const idx = v.optionIdx;
        if (
          typeof idx !== "number" ||
          !Number.isInteger(idx) ||
          idx < 0 ||
          idx >= options.length
        )
          continue;
        latest.set(msg.senderId, idx); // latest vote per sender wins (revote = change)
      } catch {
        /* malformed vote envelope */
      }
    }
    for (const idx of latest.values()) counts[idx] += 1;
    return { counts, latest, total: latest.size, closed };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadMessages, threadPlaintext, qid, options.join("|")]);

  const myVote = myId ? tally.latest.get(myId) : undefined;

  const vote = async (idx: number) => {
    if (tally.closed || busyVote) return;
    setBusyVote(true);
    try {
      await useErkama.getState().sendVote(qid, idx);
    } finally {
      setBusyVote(false);
    }
  };

  if (options.length === 0) {
    return <div className="ucxp-bubble">📊 {question}</div>;
  }

  return (
    <div className="ucxp-bubble" style={{ minWidth: 250, display: "block" }}>
      <strong style={{ display: "block", marginBottom: 6 }}>
        📊 {question}
      </strong>
      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        {options.map((opt, idx) => {
          const n = tally.counts[idx] ?? 0;
          const pct = tally.total > 0 ? Math.round((n / tally.total) * 100) : 0;
          const mineVote = myVote === idx;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => void vote(idx)}
              disabled={tally.closed}
              aria-pressed={mineVote}
              className="ucxp-poll-opt"
              style={
                mineVote ? { borderColor: "rgba(0,120,252,0.55)" } : undefined
              }
            >
              <span
                className="ucxp-poll-fill"
                style={{
                  width: `${pct}%`,
                  background: mineVote
                    ? "rgba(0,120,252,0.16)"
                    : "rgba(0,0,0,0.06)",
                }}
                aria-hidden
              />
              <span className="ucxp-poll-label">{opt}</span>
              {mineVote ? (
                <Check size={13} className="ucxp-poll-check" aria-hidden />
              ) : null}
              <span className="ucxp-poll-n">{n}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)" }}>
          {t("poll.voters", { n: tally.total })}
        </span>
        {tally.closed ? (
          <span
            style={{
              fontSize: 9.5,
              fontWeight: 800,
              letterSpacing: "0.04em",
              color: "var(--green)",
            }}
          >
            {t("poll.closed")}
          </span>
        ) : (
          <span
            style={{
              fontSize: 9.5,
              fontWeight: 600,
              color: "rgba(0,0,0,0.35)",
            }}
          >
            {t("poll.tapToVote")}
          </span>
        )}
      </div>
      {/* Poll governance — the AUTHOR freezes voting; every client renders
          the frozen tally from the sealed SIGNAL envelope. */}
      {mine && !tally.closed ? (
        <button
          type="button"
          onClick={() => {
            if (busyVote) return;
            setBusyVote(true);
            void useErkama
              .getState()
              .sendPollClose(qid)
              .finally(() => setBusyVote(false));
          }}
          className="ucxp-poll-close"
        >
          <BarChart3 size={12} aria-hidden />
          {t("poll.close")}
        </button>
      ) : null}
    </div>
  );
}

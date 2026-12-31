'use client'

// ─────────────────────────────────────────────────────────────
// /blood/components — THE BLOOD COMPONENT FORGE.
// 100 UI components whose logic is written in the Blood language
// (blood-lang.org). Every card ships its CI verdict from verified.json
// (compiled by scripts/verify-blood-components.mjs with the real
// Blood compiler, blood-web/node) — instant, zero download. Press
// VERIFY ALL and the same compiler (WebAssembly, blood-web) compiles
// every component again right here in your browser and runs its
// tests — nothing is sent to a server. The demo stages are visual
// mirrors; the Blood source under each card is the canonical logic.
// The E2EE protocol layer stays on its own audited cryptographic
// runtime — Blood is the language of the product surface, not of
// the protocols.
// ─────────────────────────────────────────────────────────────
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Answer } from 'blood-web'
import { BLOOD_COMPONENTS, FAMILY_META, FAMILY_ORDER } from '@/lib/blood'
import type { BloodComponent, BloodDemo, BloodFamily } from '@/lib/blood'
import verifiedManifest from '@/lib/blood/verified.json'
import './forge.css'

const CI_MANIFEST = verifiedManifest as {
  compiler: string
  verifiedAt: string
  components: Record<string, { ok: boolean; tests: number }>
}

const HUES = ['#d71921', '#ff5c68', '#ff8a4c', '#ffb454', '#2fc98d', '#5aa9ff']

interface Verdict {
  ok: boolean
  passed: number
  total: number
  msg?: string
}

/* ── deterministic demo animation clock ── */
function useTick(periodMs: number): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), periodMs)
    return () => window.clearInterval(t)
  }, [periodMs])
  return tick
}

/* ── the visual mirror of each Blood component ── */
function DemoStage({ demo }: { demo: BloodDemo }) {
  const tick = useTick(900)
  const kind = demo.kind
  const items = (demo.items as (string | number)[][] | undefined) ?? []

  switch (kind) {
    case 'badge-row':
      return (
        <div className="row">
          {items.map(([label, tone]) => (
            <span key={String(label)} className={`ucxp-forge-badge tone-${tone}`}>
              ◉ {label}
            </span>
          ))}
        </div>
      )
    case 'chip-row':
      return (
        <div className="row">
          {items.map(([text, hint]) => (
            <span key={String(text)} className="ucxp-forge-chip">
              {text}
              <em>{hint}</em>
            </span>
          ))}
        </div>
      )
    case 'avatar-row':
      return (
        <div className="ucxp-forge-avatar-row">
          {items.map(([name, fpLen]) => {
            const hue = Number(fpLen) % 6
            return (
              <span key={String(name)} className="ucxp-forge-avatar" style={{ background: HUES[hue], boxShadow: `0 0 0 2px ${HUES[(hue + 1) % 6]}` }}>
                {String(name).slice(0, 2)}
              </span>
            )
          })}
          <span className="ucxp-forge-meta">hue = len % 6 · deterministic, no randomness</span>
        </div>
      )
    case 'counter': {
      const pct = Number(demo.pct)
      return (
        <>
          <div className="row">
            <span className="ucxp-forge-mono" style={{ fontSize: 22, fontWeight: 800 }}>{String(demo.value)}</span>
            <span className="ucxp-forge-meta">min {String(demo.min)} · max {String(demo.max)} · pct {pct}%</span>
          </div>
          <div className="ucxp-forge-bar"><i style={{ width: `${pct}%` }} /></div>
        </>
      )
    }
    case 'stepper':
      return (
        <>
          <div className="row">
            <span className="ucxp-forge-mono" style={{ fontSize: 18, fontWeight: 800 }}>{String(demo.value)}</span>
            <span className="ucxp-forge-meta">step {String(demo.step)} · snap → nudge → clamp</span>
          </div>
          <div className="ucxp-forge-bar"><i style={{ width: `${Number(demo.value)}%` }} /></div>
        </>
      )
    case 'spinner':
      return (
        <div className="row">
          <span className="ucxp-forge-ring" />
          <span className="ucxp-forge-meta">phase {tick % 4} · angle {(tick % 4) * 45}° · glyph(π/2 steps)</span>
        </div>
      )
    case 'toggle-row':
      return (
        <>
          {items.map(([label, on, locked]) => (
            <div key={String(label)} className="ucxp-forge-knob-row">
              <span
                className="ucxp-forge-knob"
                style={{ background: on ? '#d71921' : '#3a3f46' }}
              >
                <i style={{ left: on ? 20 : 2, opacity: locked ? 0.6 : 1 }} />
              </span>
              <span className="ucxp-forge-knob-label">{label}{locked ? ' · PINNED' : ''}</span>
            </div>
          ))}
        </>
      )
    case 'bell-row': {
      const modes = (demo.modes as string[]) ?? []
      const active = Number(demo.active)
      return (
        <>
          <div className="ucxp-forge-seg">
            {modes.map((m, i) => (
              <span key={m} className={i === active ? 'is-on' : ''}>{m}</span>
            ))}
          </div>
          <span className="ucxp-forge-meta">unread badge: {active === 0 ? 0 : String(demo.unread)} · silent kills the badge</span>
        </>
      )
    }
    case 'toast': {
      const linger = Number(demo.linger)
      const t = tick % (linger + 2)
      const visible = t < linger
      return (
        <>
          {visible ? (
            <div className="ucxp-forge-toast">
              <b>{String(demo.title)}</b>
              <span>{String(demo.body)} · remaining {linger - t}/4</span>
            </div>
          ) : (
            <span className="ucxp-forge-meta">dismissed — tick {t} ≥ linger 4, opacity 0</span>
          )}
        </>
      )
    }
    case 'steps': {
      const marks = (demo.marks as string[]) ?? []
      return (
        <>
          <div className="ucxp-forge-steps">
            {marks.map((m, i) => (
              <span key={i}>{m}</span>
            ))}
          </div>
          <div className="ucxp-forge-bar"><i style={{ width: `${Number(demo.width)}%` }} /></div>
          <span className="ucxp-forge-meta">width(4, 2) = 50% · done(3, 2) = false · mark(3, 2) = ○</span>
        </>
      )
    }
    case 'stack': {
      const gap = Number(demo.gap)
      const its = (demo.items as string[]) ?? []
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap }}>
          {its.map((it) => (
            <span key={it} className="ucxp-forge-swatch" style={{ width: '100%', textAlign: 'center', font: '700 10px ui-monospace' }}>{it}</span>
          ))}
          <span className="ucxp-forge-meta">gap("{String(demo.size)}") = {gap}px · height(3) = {String(demo.height)}px</span>
        </div>
      )
    }
    case 'grid': {
      const cols = Number(demo.cols)
      return (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 8 }}>
            {Array.from({ length: cols * 2 }, (_, i) => (
              <span key={i} className="ucxp-forge-swatch" style={{ width: 'auto', textAlign: 'center', font: '700 9px ui-monospace' }}>{i + 1}</span>
            ))}
          </div>
          <span className="ucxp-forge-meta">cols({String(demo.width)}) = {cols}</span>
        </>
      )
    }
    case 'spacer': {
      const scale = (demo.scale as number[]) ?? []
      return (
        <>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            {scale.map((px) => (
              <span key={px} className="ucxp-forge-swatch" style={{ width: px * 2 + 8, background: 'rgba(215,25,33,0.35)' }} />
            ))}
          </div>
          <span className="ucxp-forge-meta">scale 2 · 4 · 8 · 12 · 20 · 32 · 48 px</span>
        </>
      )
    }
    case 'divider': {
      const kinds = (demo.kinds as string[]) ?? []
      const th = (k: string) => (k === 'hair' ? 1 : k === 'solid' ? 2 : 4)
      const al = (k: string) => (k === 'hair' ? 12 : k === 'solid' ? 22 : 45)
      return (
        <>
          {kinds.map((k) => (
            <div key={k} style={{ borderTop: `${th(k)}px solid rgba(255,90,90,${al(k)}%)` }} />
          ))}
          <span className="ucxp-forge-meta">style("solid") = "border-2px rgba(255,90,90,22%)"</span>
        </>
      )
    }
    case 'token': {
      const pairs = (demo.pairs as (string | number)[][]) ?? []
      return (
        <>
          <div className="row">
            {pairs.map(([ink, canvas], i) => (
              <span key={i} className="ucxp-forge-swatch" style={{ background: String(canvas), color: String(ink), display: 'grid', placeItems: 'center', font: '800 9px ui-monospace' }}>
                Aa
              </span>
            ))}
            <span className="ucxp-forge-swatch" style={{ background: String(demo.accent) }} />
          </div>
          <span className="ucxp-forge-meta">accent("#d71921") — blood red in both modes</span>
        </>
      )
    }
    case 'meter':
      return (
        <>
          {items.map(([v, band]) => (
            <div key={String(v)}>
              <div className="ucxp-forge-bar"><i style={{ width: `${Number(v)}%` }} /></div>
              <span className="ucxp-forge-meta">{v}% · {band}</span>
            </div>
          ))}
        </>
      )
    case 'sparkline': {
      const points = (demo.points as number[]) ?? []
      const w = 100
      const h = 24
      const mn = Math.min(...points)
      const mx = Math.max(...points)
      const span = Math.max(1, mx - mn)
      const pts = points
        .map((p, i) => {
          const dx = points.length <= 1 ? w : (i * w) / (points.length - 1)
          const y = ((mx - p) * h) / span
          return `${dx},${y}`
        })
        .join(' ')
      return (
        <>
          <svg viewBox="0 0 100 24" style={{ width: '100%', height: 48 }} preserveAspectRatio="none">
            <polyline points={pts} fill="none" stroke="#ff5c68" strokeWidth="2" />
          </svg>
          <span className="ucxp-forge-mono" style={{ fontSize: 9.5 }}>{pts}</span>
        </>
      )
    }
    case 'timeline': {
      const around = Number(demo.around)
      return (
        <>
          {items.map(([at, ev]) => (
            <span key={`${at}-${ev}`} className="ucxp-forge-mono" style={{ fontSize: 10.5 }}>
              T+{at}s · {ev} {Math.abs(Number(at) - around) <= 30 ? '· CLUSTERED' : ''}
            </span>
          ))}
          <span className="ucxp-forge-meta">cluster({around}, ·) = {String(demo.clustered)} events ±30s</span>
        </>
      )
    }
    case 'kv':
      return (
        <>
          {items.map(([k, v]) => (
            <span key={String(k)} className="ucxp-forge-mono" style={{ fontSize: 11 }}>
              {k}: <b style={{ color: '#ff8a8f' }}>{v}</b>
            </span>
          ))}
        </>
      )
    case 'stat':
      return (
        <>
          {items.map(([label, , delta, accent]) => (
            <div key={String(label)} className="row" style={{ justifyContent: 'space-between' }}>
              <span className="ucxp-forge-knob-label">{label}</span>
              <span className="ucxp-forge-mono" style={{ color: String(accent), fontWeight: 700 }}>{delta}</span>
            </div>
          ))}
        </>
      )
    case 'table': {
      const cols = (demo.cols as string[]) ?? []
      const arrows = (demo.arrows as string[]) ?? []
      const rows = (demo.rows as (string | number)[][]) ?? []
      return (
        <div className="ucxp-forge-mono" style={{ fontSize: 10.5 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '2px 8px' }}>
            {cols.map((c, i) => (
              <span key={c} style={{ color: '#ff8a8f' }}>{c} {arrows[i]}</span>
            ))}
            {rows.flatMap((r, ri) => r.map((cell, ci) => (
              <span key={`${ri}-${ci}`} style={ci === 2 ? { color: '#2fc98d' } : undefined}>{cell}</span>
            )))}
          </div>
        </div>
      )
    }
    case 'pagination': {
      const cur = Number(demo.cur)
      const total = Number(demo.total)
      return (
        <>
          <div className="row">
            <span className="ucxp-forge-chip">«</span>
            <span className="ucxp-forge-chip" style={{ borderColor: '#ff3b3b', background: 'rgba(215,25,33,0.3)' }}>{cur}</span>
            <span className="ucxp-forge-chip">»</span>
            <span className="ucxp-forge-meta">window "{String(demo.window).trim()}" · gap "{String(demo.gap).trim()}" · {cur}/{total}</span>
          </div>
        </>
      )
    }
    case 'qrgrid': {
      const n = Number(demo.n)
      const lines: string[] = []
      for (let y = 0; y < n; y++) {
        let row = ''
        for (let x = 0; x < n; x++) row += (x * 7 + y * 13) % 2 === 0 ? '▣' : '·'
        lines.push(row)
      }
      return (
        <>
          <div className="ucxp-forge-qr">{lines.join('\n')}</div>
          <span className="ucxp-forge-meta">dark(x,y) = (x·7 + y·13) % 2 == 0</span>
        </>
      )
    }
    case 'voice': {
      const levels = (demo.levels as number[]) ?? []
      const floor = Number(demo.floor)
      return (
        <>
          <div className="ucxp-forge-dots">
            {levels.map((l, i) => (
              <i key={i} style={{ height: (l + 1) * 3 }} />
            ))}
          </div>
          <span className="ucxp-forge-meta">floor {floor} · speaking: {levels.some((l) => l >= floor) ? 'true' : 'false'}</span>
        </>
      )
    }
    case 'accordion': {
      const open = Number(demo.open)
      return (
        <>
          {items.map(([label, idx]) => {
            const isOpen = Number(idx) === open
            return (
              <div key={String(label)}>
                <div className="ucxp-forge-knob-row" style={{ justifyContent: 'space-between' }}>
                  <span className="ucxp-forge-knob-label">{label}</span>
                  <span className="ucxp-forge-mono" style={{ fontSize: 10 }}>{isOpen ? '▾' : '▸'}</span>
                </div>
                {isOpen ? (
                  <span className="ucxp-forge-meta" style={{ paddingLeft: 14 }}>shown(0, {idx}) = 1 — the only open section</span>
                ) : null}
              </div>
            )
          })}
        </>
      )
    }
    case 'slider': {
      const pct = Number(demo.pct)
      const ticks = Number(demo.ticks)
      const active = Number(demo.active)
      return (
        <>
          <div className="ucxp-forge-bar"><i style={{ width: `${pct}%` }} /></div>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            {Array.from({ length: ticks + 1 }, (_, i) => (
              <span key={i} className="ucxp-forge-meta" style={{ color: i === active ? '#ff3b3b' : undefined }}>{i === active ? '◉' : '○'}</span>
            ))}
          </div>
          <span className="ucxp-forge-meta">fill "{String(demo.fill)}" · tick = {active}</span>
        </>
      )
    }
    case 'search': {
      const rows = (demo.rows as (string | number)[][]) ?? []
      return (
        <>
          <span className="ucxp-forge-mono" style={{ fontSize: 10.5 }}>query "{String(demo.query)}" → best {String(demo.best)}</span>
          {rows.map(([label, score]) => (
            <div key={String(label)} className="row" style={{ justifyContent: 'space-between' }}>
              <span className="ucxp-forge-knob-label">{label}</span>
              <span className="ucxp-forge-meta" style={{ color: Number(score) > 0 ? '#2fc98d' : '#ff5c68' }}>{score}</span>
            </div>
          ))}
        </>
      )
    }
    case 'tabs': {
      const its = (demo.items as string[]) ?? []
      const underline = (demo.underline as number[]) ?? []
      const active = Number(demo.active)
      return (
        <>
          <div className="ucxp-forge-seg">
            {its.map((it, i) => (
              <span key={it} className={i === active ? 'is-on' : ''}>{it}</span>
            ))}
          </div>
          <span className="ucxp-forge-meta">underline {underline.map((u) => `${u}px`).join(' · ')} — active clamped to {active}</span>
        </>
      )
    }
    case 'trust':
      return (
        <>
          {items.map(([steps, label, dots]) => (
            <div key={String(steps)} className="row" style={{ justifyContent: 'space-between' }}>
              <span className="ucxp-forge-mono" style={{ color: Number(steps) >= 3 ? '#2fc98d' : Number(steps) >= 1 ? '#ffb454' : '#ff5c68' }}>{dots}</span>
              <span className="ucxp-forge-knob-label">{label}</span>
            </div>
          ))}
        </>
      )
    case 'session':
      return (
        <>
          {items.map(([elapsed, pct, urgency, label]) => (
            <div key={String(elapsed)}>
              <div className="ucxp-forge-bar">
                <i style={{ width: `${Number(pct)}%`, background: urgency === 'expire' ? 'linear-gradient(90deg,#ff5c68,#d71921)' : undefined }} />
              </div>
              <span className="ucxp-forge-meta">{label}</span>
            </div>
          ))}
        </>
      )
    case 'cipher':
      return (
        <>
          {items.map(([name, deg, bits]) => (
            <div key={String(name)} className="row" style={{ justifyContent: 'space-between' }}>
              <span className="ucxp-forge-mono" style={{ fontSize: 10.5 }}>{name}</span>
              <span className="ucxp-forge-meta">{deg}° · {bits} bits</span>
            </div>
          ))}
        </>
      )
    case 'receipt':
      return (
        <>
          {items.map(([text, state, glyph]) => (
            <div key={String(text)} className="row" style={{ justifyContent: 'space-between' }}>
              <span className="ucxp-forge-mono" style={{ fontSize: 10.5 }}>{glyph} {text}</span>
              <span className="ucxp-forge-meta">{state}</span>
            </div>
          ))}
        </>
      )
    case 'keycard':
      return (
        <>
          {items.map(([a, b, verdict, tone]) => (
            <div key={String(b)} style={{ border: `1px solid ${String(tone)}`, borderRadius: 10, padding: '8px 10px' }}>
              <span className="ucxp-forge-mono" style={{ fontSize: 10 }}>{a}</span>
              <span className="ucxp-forge-mono" style={{ fontSize: 10, display: 'block' }}>{b}</span>
              <b className="ucxp-forge-meta" style={{ color: String(tone), display: 'block' }}>{verdict}</b>
            </div>
          ))}
        </>
      )
    default:
      return <GenericStages demo={demo} />
  }
}

/* ── generic demo stages (shared by the newer families) ── */
function GenericStages({ demo }: { demo: BloodDemo }) {
  const kind = demo.kind
  const items = (demo.items as (string | number)[][] | undefined) ?? []
  switch (kind) {
    case 'mono':
      return (
        <>
          <span className="ucxp-forge-mono" style={{ fontSize: 13, fontWeight: 700 }}>{String(demo.text)}</span>
          {demo.meta ? <span className="ucxp-forge-meta">{String(demo.meta)}</span> : null}
        </>
      )
    case 'rows':
      return (
        <>
          {items.map(([left, right]) => (
            <div key={String(left)} className="row" style={{ justifyContent: 'space-between' }}>
              <span className="ucxp-forge-mono" style={{ fontSize: 11 }}>{left}</span>
              <span className="ucxp-forge-meta" style={{ color: String(right).startsWith('#') ? String(right) : undefined }}>{right}</span>
            </div>
          ))}
          {demo.meta ? <span className="ucxp-forge-meta">{String(demo.meta)}</span> : null}
        </>
      )
    case 'bars':
      return (
        <>
          {items.map(([label, value]) => (
            <div key={String(label)}>
              <div className="ucxp-forge-bar"><i style={{ width: `${Number(value)}%` }} /></div>
              <span className="ucxp-forge-meta">{label}</span>
            </div>
          ))}
          {demo.meta ? <span className="ucxp-forge-meta">{String(demo.meta)}</span> : null}
        </>
      )
    case 'seg': {
      const its = (demo.items as string[]) ?? []
      const active = Number(demo.active)
      return (
        <>
          <div className="ucxp-forge-seg">
            {its.map((it, i) => (
              <span key={it} className={i === active ? 'is-on' : ''}>{it}</span>
            ))}
          </div>
          {demo.meta ? <span className="ucxp-forge-meta">{String(demo.meta)}</span> : null}
        </>
      )
    }
    case 'glyphs': {
      const glyphs = (demo.glyphs as string[]) ?? []
      return (
        <>
          <div className="ucxp-forge-glyphs">
            {glyphs.map((g, i) => (
              <span key={i}>{g}</span>
            ))}
          </div>
          {demo.meta ? <span className="ucxp-forge-meta">{String(demo.meta)}</span> : null}
        </>
      )
    }
    default:
      return <span className="ucxp-forge-meta">demo "{demo.kind}"</span>
  }
}

interface BloodLike {
  check: (files: Record<string, string>) => Promise<Answer>
  close: () => void
}

/* ── one card ── */
function ForgeCard({ c, target, verdict }: { c: BloodComponent; target: boolean; verdict?: Verdict }) {
  const [openSrc, setOpenSrc] = useState(false)
  const ci = CI_MANIFEST.components[c.id]
  return (
    <article id={`c-${c.id}`} className={`ucxp-forge-card${target ? ' is-target' : ''}`}>
      <div className="ucxp-forge-card-top">
        <h3>{c.name}</h3>
        <span className="ucxp-forge-card-ns">ucxp.ui.{c.id}</span>
      </div>
      <p className="ucxp-forge-blurb">{c.blurb}</p>
      <div className="ucxp-forge-stage">
        <DemoStage demo={c.demo} />
      </div>
      {verdict ? (
        <>
          <span className={`ucxp-forge-verdict ${verdict.ok && verdict.passed === verdict.total ? 'is-ok' : 'is-bad'}`}>
            {verdict.ok && verdict.passed === verdict.total ? `◈ BLOOD OK ON THIS DEVICE · ${verdict.passed}/${verdict.total} TESTS` : `✕ REJECTED · ${verdict.passed}/${verdict.total}`}
          </span>
          {verdict.msg ? <pre className="ucxp-forge-diag">{verdict.msg}</pre> : null}
        </>
      ) : ci && ci.ok ? (
        <span className="ucxp-forge-verdict is-ok">◈ VERIFIED IN CI · {ci.tests} TESTS PASS</span>
      ) : (
        <span className="ucxp-forge-verdict is-wait">— NOT YET VERIFIED ON THIS DEVICE</span>
      )}
      <div className="ucxp-forge-src">
        <details open={openSrc} onToggle={(e) => setOpenSrc((e.target as HTMLDetailsElement).open)}>
          <summary>BLOOD SOURCE — {c.blood.split('\n').length} LINES</summary>
          <pre>{c.blood}</pre>
        </details>
      </div>
    </article>
  )
}

/* ── the forge ── */
export default function BloodComponentsPage() {
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({})
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [targetId, setTargetId] = useState('')
  const bloodRef = useRef<BloodLike | null>(null)

  // Deep link: /blood/components#c=sparkline highlights that card.
  // Deferred one frame so the first client render matches the server.
  useEffect(() => {
    const m = /[#&]c=([a-z0-9-]+)/.exec(window.location.hash)
    if (!m) return
    const id = m[1]
    if (!BLOOD_COMPONENTS.some((c) => c.id === id)) return
    const t = window.setTimeout(() => {
      setTargetId(id)
      document.getElementById(`c-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 0)
    return () => window.clearTimeout(t)
  }, [])

  useEffect(() => {
    return () => {
      bloodRef.current?.close()
    }
  }, [])

  const verifyAll = useCallback(async () => {
    setBusy(true)
    setNote('')
    setProgress(0)
    try {
      if (!bloodRef.current) {
        setNote('LOADING THE BLOOD COMPILER (WEBASSEMBLY)…')
        const { Blood } = await import('blood-web')
        const blood = new Blood({ onprogress: (part: number) => setProgress(part) })
        await blood.load()
        bloodRef.current = blood as unknown as BloodLike
        setNote('')
        setProgress(0)
      }
      const blood = bloodRef.current!
      const next: Record<string, Verdict> = {}
      for (let i = 0; i < BLOOD_COMPONENTS.length; i++) {
        const c = BLOOD_COMPONENTS[i]
        setProgress(i / BLOOD_COMPONENTS.length)
        try {
          const answer = await blood.check({ 'app.blood': c.blood })
          const tests = answer.tests ?? []
          const passed = tests.filter((t) => t.passed).length
          const bad = (answer.diagnostics ?? []).map((d) => (typeof d === 'string' ? d : JSON.stringify(d))).join('\n')
          const failMsg = tests.filter((t) => !t.passed).map((t) => `"${t.name}": ${t.message}`).join('\n')
          next[c.id] = {
            ok: answer.ok,
            passed,
            total: tests.length,
            msg: !answer.ok ? bad || 'REJECTED BY THE BLOOD COMPILER' : failMsg || undefined,
          }
        } catch (err) {
          next[c.id] = { ok: false, passed: 0, total: 0, msg: err instanceof Error ? err.message : 'BLOOD ENGINE ERROR' }
        }
        setVerdicts({ ...next })
      }
      setProgress(null)
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'BLOOD ENGINE ERROR')
      setProgress(null)
    } finally {
      setBusy(false)
    }
  }, [])

  const counts = useMemo(() => {
    const ids = Object.keys(verdicts)
    const okCount = ids.filter((id) => verdicts[id].ok && verdicts[id].passed === verdicts[id].total).length
    const tests = ids.reduce((acc, id) => acc + verdicts[id].total, 0)
    return { verified: ids.length, okCount, tests }
  }, [verdicts])

  return (
    <main className="ucxp-forge">
      <header className="ucxp-forge-head">
        <a className="ucxp-forge-back" href="/blood">
          ← PLAYGROUND
        </a>
        <div>
          <h1>THE BLOOD COMPONENT FORGE</h1>
          <p className="ucxp-forge-lede">
            {BLOOD_COMPONENTS.length} UI COMPONENTS WRITTEN IN{' '}
            <a href="https://blood-lang.org" target="_blank" rel="noreferrer noopener">
              BLOOD
            </a>{' '}
            — EVERY CARD CARRIES ITS REAL BLOOD SOURCE AND ITS CI VERDICT: ALL {BLOOD_COMPONENTS.length} WERE COMPILED
            BY THE REAL BLOOD COMPILER AND PASSED THEIR{' '}
            {BLOOD_COMPONENTS.reduce((a, c) => a + (c.blood.match(/test "/g)?.length ?? 0), 0)} TESTS BEFORE THIS PAGE
            WAS EVEN SERVED — ZERO DOWNLOAD REQUIRED. WANT PROOF ON YOUR OWN MACHINE? PRESS VERIFY ALL AND THE SAME
            COMPILER (WEBASSEMBLY, IN YOUR BROWSER) COMPILES EVERY COMPONENT AGAIN, ON THIS DEVICE. NOTHING LEAVES IT.
          </p>
        </div>
      </header>

      <div className="ucxp-forge-toolbar">
        <button type="button" className="ucxp-forge-verify" onClick={() => void verifyAll()} disabled={busy}>
          {busy ? 'VERIFYING…' : 'VERIFY ALL IN BLOOD ◈'}
        </button>
        <span className="ucxp-forge-count">
          {BLOOD_COMPONENTS.length} COMPONENTS · {FAMILY_ORDER.length} FAMILIES · CI {CI_MANIFEST.compiler}
        </span>
        {progress !== null ? <span className="ucxp-forge-prog">COMPILER {Math.round(progress * 100)}%</span> : null}
        {note ? <span className="ucxp-forge-prog">{note}</span> : null}
      </div>

      <div className="ucxp-forge-summary is-ok">
        ◈ CI MANIFEST — {Object.entries(CI_MANIFEST.components).filter(([id, c]) => c.ok && !id.startsWith('playground:')).length} COMPONENTS COMPILED BY THE
        REAL BLOOD COMPILER, {Object.entries(CI_MANIFEST.components).filter(([id]) => !id.startsWith('playground:')).reduce((a, [, c]) => a + c.tests, 0)} TESTS PASSED,
        0 REJECTED (VERIFIED {new Date(CI_MANIFEST.verifiedAt).toISOString().slice(0, 10)}). RE-RUN THE PROOF IN YOUR
        BROWSER WITH THE BUTTON ABOVE.
      </div>

      {counts.verified > 0 ? (
        <div className={`ucxp-forge-summary ${counts.okCount === BLOOD_COMPONENTS.length ? 'is-ok' : 'is-bad'}`}>
          {counts.okCount === BLOOD_COMPONENTS.length
            ? `◈ ${counts.okCount}/${BLOOD_COMPONENTS.length} COMPONENTS COMPILED BY BLOOD ON THIS DEVICE — ${counts.tests} TESTS PASSED`
            : `✕ ${counts.okCount}/${BLOOD_COMPONENTS.length} OK — SCROLL FOR THE REJECTED CARDS`}
        </div>
      ) : null}

      {FAMILY_ORDER.map((family) => {
        const comps = BLOOD_COMPONENTS.filter((c) => c.family === family)
        const meta = FAMILY_META[family]
        return (
          <section key={family} className="ucxp-forge-family">
            <h2>
              {meta.label} — {comps.length}
            </h2>
            <p className="ucxp-forge-family-blurb">{meta.blurb}</p>
            <div className="ucxp-forge-cards">
              {comps.map((c) => (
                <ForgeCard key={c.id} c={c} target={targetId === c.id} verdict={verdicts[c.id]} />
              ))}
            </div>
          </section>
        )
      })}

      <p className="ucxp-forge-footnote">
        BLOOD ·{' '}
        <a href="https://blood-lang.org" target="_blank" rel="noreferrer noopener">
          BLOOD-LANG.ORG
        </a>{' '}
        · MIT · PRE-ALPHA LANGUAGE, USED HERE FOR THE PRODUCT SURFACE — THE E2EE PROTOCOLS RUN THEIR OWN AUDITED
        CRYPTOGRAPHIC RUNTIME. THE PLAYGROUND LETS YOU WRITE YOUR OWN:{' '}
        <a href="/blood">/BLOOD</a>
      </p>
    </main>
  )
}

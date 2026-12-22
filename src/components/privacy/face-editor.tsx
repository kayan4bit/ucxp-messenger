'use client'

// ─────────────────────────────────────────────────────────────
// FACE EDITOR — the picture privacy gate.
//
// Opens automatically for every image attachment (when enabled):
//   1. METADATA panel — real EXIF/GPS findings with severities
//   2. AI DETECTION — on-device face boxes with per-face toggles
//   3. MANUAL boxes — drag to cover anything the model missed
//   4. MODE + STRENGTH — blur / pixelate / solid, 1–10
//   5. UNDO stack — every edit reversible
//   6. EXPORT — canvas re-encode: anonymized + metadata-free
//
// The ORIGINAL file is never touched. Cancel = nothing happens.
// ─────────────────────────────────────────────────────────────

import React from 'react'
import { ErModal, ErkButton, NDotText, DotSpinner, ErkBadge } from '@/components/ucxp/primitives'
import { useI18n } from '@/lib/i18n'
import { useErkama } from '@/lib/store'
import {
  prepareImage,
  runDetection,
  redraw,
  exportImage,
  type ImageAnonymizeWork,
} from '@/lib/privacy/image-anonymizer'
import {
  faceEngineState,
  onFaceEngineState,
  hasLowConfidence,
  type DetectedFace,
  type EngineState,
} from '@/lib/privacy/face-engine'
import { inspectImageMeta, type MetaReport } from '@/lib/privacy/meta-strip'

interface FaceEditorProps {
  open: boolean
  file: File | null
  /** Receives the processed (anonymized + metadata-stripped) file, or null on cancel. */
  onDone: (file: File | null) => void
}

interface EditorState {
  faces: DetectedFace[]
  enabledIds: Set<number>
  manualBoxes: { x: number; y: number; w: number; h: number }[]
  mode: 'blur' | 'pixelate' | 'solid'
  strength: number
}

export function FaceEditor({ open, file, onDone }: FaceEditorProps) {
  const { t } = useI18n()
  const privacyClient = useErkama((s) => s.privacyClient)
  const setPrivacyClient = useErkama((s) => s.setPrivacyClient)

  const workRef = React.useRef<ImageAnonymizeWork | null>(null)
  const canvasWrapRef = React.useRef<HTMLDivElement | null>(null)
  const [meta, setMeta] = React.useState<MetaReport | null>(null)
  const [detecting, setDetecting] = React.useState(false)
  const [engine, setEngine] = React.useState<EngineState>('idle')
  const [engineError, setEngineError] = React.useState('')
  const [state, setState] = React.useState<EditorState>({
    faces: [],
    enabledIds: new Set(),
    manualBoxes: [],
    mode: 'blur',
    strength: 6,
  })
  const historyRef = React.useRef<EditorState[]>([])
  const [busy, setBusy] = React.useState(false)
  const [drawing, setDrawing] = React.useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [gpsAck, setGpsAck] = React.useState(false)

  // ── mount canvas into the DOM wrapper ── (declared before the load
  // effect that calls it — the old order read the binding before its
  // declaration, which the compiler is free to reject)
  const mountCanvas = (work: ImageAnonymizeWork) => {
    const wrap = canvasWrapRef.current
    if (!wrap) return
    work.canvas.className = 'max-h-[46vh] w-auto max-w-full rounded-lg border border-erk-line/40 object-contain'
    wrap.replaceChildren(work.canvas)
  }

  // ── load file: metadata + detection ──
  React.useEffect(() => {
    if (!open || !file) return
    let cancelled = false
    setMeta(null)
    setDetecting(true)
    setGpsAck(false)
    setState({
      faces: [],
      enabledIds: new Set(),
      manualBoxes: [],
      mode: privacyClient.faceMode,
      strength: privacyClient.faceStrength,
    })
    historyRef.current = []
    ;(async () => {
      try {
        const [work, report] = await Promise.all([
          prepareImage(file),
          inspectImageMeta(file),
        ])
        if (cancelled) return
        workRef.current = work
        setMeta(report)
        // paint the pristine frame immediately
        redraw(work, { mode: 'blur', strength: 6 })
        mountCanvas(work)
        try {
          const faces = await runDetection(work, privacyClient.faceSensitivity)
          if (cancelled) return
          setState((prev) => {
            const next = {
              ...prev,
              faces,
              enabledIds: privacyClient.autoBlurAll
                ? new Set(faces.map((f) => f.id))
                : new Set<number>(),
            }
            return next
          })
        } catch (err) {
          // engine failure is SURFACED, never hidden — the user decides
          setEngineError(err instanceof Error ? err.message : String(err))
        } finally {
          if (!cancelled) setDetecting(false)
        }
      } catch (err) {
        if (!cancelled) {
          setEngineError(err instanceof Error ? err.message : String(err))
          setDetecting(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, file])

  // engine state mirror
  React.useEffect(() => {
    const sync = () => {
      const s = faceEngineState()
      setEngine(s.state)
      setEngineError(s.error)
    }
    sync()
    return onFaceEngineState(sync)
  }, [open])

  // ── redraw whenever the edit state changes ──
  React.useEffect(() => {
    const work = workRef.current
    if (!work || !open) return
    redraw(work, state)
  }, [state, open])

  const pushHistory = (prev: EditorState) => {
    historyRef.current.push(prev)
    if (historyRef.current.length > 30) historyRef.current.shift()
  }

  const undo = () => {
    const prev = historyRef.current.pop()
    if (prev) setState({ ...prev, enabledIds: new Set(prev.enabledIds) })
  }

  const toggleFace = (id: number) => {
    setState((prev) => {
      pushHistory(prev)
      const next = new Set(prev.enabledIds)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { ...prev, enabledIds: next }
    })
  }

  const blurAll = () => {
    setState((prev) => {
      pushHistory(prev)
      return { ...prev, enabledIds: new Set(prev.faces.map((f) => f.id)) }
    })
  }

  const clearAll = () => {
    setState((prev) => {
      pushHistory(prev)
      return { ...prev, enabledIds: new Set<number>() }
    })
  }

  // ── manual box drawing (normalized coords) ──
  const onCanvasDown = (e: React.PointerEvent) => {
    const work = workRef.current
    if (!work) return
    const rect = work.canvas.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width
    const y = (e.clientY - rect.top) / rect.height
    setDrawing({ x0: x, y0: y, x1: x, y1: y })
  }
  const onCanvasMove = (e: React.PointerEvent) => {
    if (!drawing) return
    const work = workRef.current
    if (!work) return
    const rect = work.canvas.getBoundingClientRect()
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    setDrawing({ ...drawing, x1: x, y1: y })
  }
  const onCanvasUp = () => {
    if (!drawing) return
    const w = Math.abs(drawing.x1 - drawing.x0)
    const h = Math.abs(drawing.y1 - drawing.y0)
    if (w > 0.01 && h > 0.01) {
      setState((prev) => {
        pushHistory(prev)
        return {
          ...prev,
          manualBoxes: [
            ...prev.manualBoxes,
            {
              x: Math.min(drawing.x0, drawing.x1),
              y: Math.min(drawing.y0, drawing.y1),
              w,
              h,
            },
          ],
        }
      })
    }
    setDrawing(null)
  }

  // ── export ──
  const confirm = async () => {
    const work = workRef.current
    if (!work || !file || busy) return
    // GPS high-severity finding requires acknowledgment
    const gpsHigh = meta?.findings.some((f) => f.severity === 'high')
    if (gpsHigh && !gpsAck && privacyClient.gpsWarn) return
    // No edits + user opted out of stripping → original file unchanged
    if (!hasEdits && !privacyClient.stripMetadata) {
      onDone(file)
      return
    }
    setBusy(true)
    try {
      // persist mode/strength as the new defaults
      void setPrivacyClient({ faceMode: state.mode, faceStrength: state.strength })
      const out = await exportImage(work, file.name)
      onDone(out)
    } finally {
      setBusy(false)
    }
  }

  const cancel = () => onDone(null)

  const gpsHigh = meta?.findings.some((f) => f.severity === 'high')
  const hasEdits = state.enabledIds.size > 0 || state.manualBoxes.length > 0
  const lowConf = hasLowConfidence(state.faces)
  const activeCount = state.faces.filter((f) => state.enabledIds.has(f.id)).length + state.manualBoxes.length

  return (
    <ErModal open={open && !!file} onClose={cancel} title={t('face.title')} width="max-w-2xl" closeOnBackdrop={false}>
      <div className="space-y-3">
        {/* engine status */}
        <div className="flex items-center gap-2">
          {engine === 'ready' ? (
            <ErkBadge tone="outline">AI DETECTION · ON-DEVICE</ErkBadge>
          ) : engine === 'loading' || detecting ? (
            <ErkBadge tone="dim">
              <DotSpinner className="mr-1 inline-block" /> {t('face.loading')}
            </ErkBadge>
          ) : (
            <ErkBadge tone="red">{t('face.unavailable')}</ErkBadge>
          )}
          {engine !== 'ready' && engineError ? (
            <span className="truncate text-[10px] text-erk-dim" title={engineError}>
              {engineError}
            </span>
          ) : null}
          <span className="ml-auto font-mono text-[10px] uppercase text-erk-dim">
            {meta ? `${meta.container} · ${meta.width}×${meta.height}` : ''}
          </span>
        </div>

        {/* canvas */}
        <div
          ref={canvasWrapRef}
          className="relative flex justify-center overflow-hidden rounded-lg bg-erk-bg p-2"
          onPointerDown={onCanvasDown}
          onPointerMove={onCanvasMove}
          onPointerUp={onCanvasUp}
          onPointerLeave={onCanvasUp}
        >
          {/* live drawing preview */}
          {drawing ? (
            <div
              className="pointer-events-none absolute border-2 border-dashed border-erk-red"
              style={{
                left: `${Math.min(drawing.x0, drawing.x1) * 100}%`,
                top: `${Math.min(drawing.y0, drawing.y1) * 100}%`,
                width: `${Math.abs(drawing.x1 - drawing.x0) * 100}%`,
                height: `${Math.abs(drawing.y1 - drawing.y0) * 100}%`,
              }}
            />
          ) : null}
        </div>
        <p className="text-center text-[10px] text-erk-dim">{t('face.drawHint')}</p>

        {/* low confidence warning */}
        {lowConf && engine === 'ready' ? (
          <div className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-300">
            {t('face.lowConfidence')}
          </div>
        ) : null}

        {/* face chips */}
        {state.faces.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <NDotText className="mr-1 text-[10px] uppercase text-erk-dim">{t('face.detected')}</NDotText>
            {state.faces.map((f) => (
              <button
                key={f.id}
                onClick={() => toggleFace(f.id)}
                className={`rounded border px-2 py-1 font-mono text-[10px] uppercase transition-colors ${
                  state.enabledIds.has(f.id)
                    ? 'border-erk-red bg-erk-red/15 text-erk-red'
                    : 'border-erk-line/50 text-erk-dim hover:border-erk-line'
                }`}
              >
                {t('face.face')} {f.id} · {Math.round(f.confidence * 100)}%
              </button>
            ))}
            <button onClick={blurAll} className="ml-auto rounded border border-erk-line/60 px-2 py-1 font-mono text-[10px] uppercase text-erk-bright hover:bg-erk-line/20">
              {t('face.blurAll')}
            </button>
            <button onClick={clearAll} className="rounded border border-erk-line/60 px-2 py-1 font-mono text-[10px] uppercase text-erk-bright hover:bg-erk-line/20">
              {t('face.clearAll')}
            </button>
            <button
              onClick={undo}
              disabled={historyRef.current.length === 0}
              className="rounded border border-erk-line/60 px-2 py-1 font-mono text-[10px] uppercase text-erk-bright hover:bg-erk-line/20 disabled:opacity-40"
            >
              {t('face.undo')}
            </button>
          </div>
        ) : null}

        {/* manual boxes chips */}
        {state.manualBoxes.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <NDotText className="mr-1 text-[10px] uppercase text-erk-dim">{t('face.manual')}</NDotText>
            {state.manualBoxes.map((b, i) => (
              <button
                key={i}
                onClick={() =>
                  setState((prev) => {
                    pushHistory(prev)
                    return { ...prev, manualBoxes: prev.manualBoxes.filter((_, k) => k !== i) }
                  })
                }
                className="rounded border border-erk-red/60 bg-erk-red/10 px-2 py-1 font-mono text-[10px] uppercase text-erk-red"
              >
                {t('face.box')} {i + 1} ✕
              </button>
            ))}
          </div>
        ) : null}

        {/* mode + strength */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded border border-erk-line/60">
            {(['blur', 'pixelate', 'solid'] as const).map((m) => (
              <button
                key={m}
                onClick={() =>
                  setState((prev) => {
                    pushHistory(prev)
                    return { ...prev, mode: m }
                  })
                }
                className={`px-3 py-1.5 font-mono text-[10px] uppercase ${
                  state.mode === m ? 'bg-erk-invert text-erk-bg' : 'text-erk-dim hover:bg-erk-line/20'
                }`}
              >
                {t(`face.mode.${m}`)}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 font-mono text-[10px] uppercase text-erk-dim">
            {t('face.strength')}
            <input
              type="range"
              min={1}
              max={10}
              value={state.strength}
              onChange={(e) => setState((prev) => ({ ...prev, strength: Number(e.target.value) }))}
              className="w-28 accent-[#D71921]"
            />
            <span className="w-6 text-erk-bright">{state.strength}</span>
          </label>
        </div>

        {/* metadata panel */}
        {meta ? (
          <div className="rounded border border-erk-line/50 bg-erk-bg/60 p-2">
            <NDotText className="mb-1 block text-[10px] uppercase text-erk-dim">
              {t('face.metadata')}
            </NDotText>
            {meta.findings.length === 0 ? (
              <p className="text-[11px] text-erk-dim">{t('face.metaClean')}</p>
            ) : (
              <ul className="max-h-28 space-y-0.5 overflow-y-auto text-[11px]">
                {meta.findings.slice(0, 12).map((f, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span
                      className={`inline-block h-1.5 w-1.5 rounded-full ${
                        f.severity === 'high' ? 'bg-erk-red' : f.severity === 'medium' ? 'bg-amber-400' : 'bg-erk-line'
                      }`}
                    />
                    <span className="text-erk-bright">{f.label}</span>
                    <span className="truncate text-erk-dim">{f.detail}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-1 text-[10px] text-erk-dim">{t('face.metaStripped')}</p>
          </div>
        ) : null}

        {/* GPS acknowledgment gate */}
        {gpsHigh && privacyClient.gpsWarn ? (
          <label className="flex items-start gap-2 rounded border border-erk-red/50 bg-erk-red/10 p-2 text-[11px] text-erk-bright">
            <input type="checkbox" checked={gpsAck} onChange={(e) => setGpsAck(e.target.checked)} className="mt-0.5 accent-[#D71921]" />
            <span>{t('face.gpsAck')}</span>
          </label>
        ) : null}

        {/* actions */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="font-mono text-[10px] uppercase text-erk-dim">
            {activeCount > 0 ? `${activeCount} ${t('face.regions')}` : t('face.noRegions')}
          </div>
          <div className="flex gap-2">
            <ErkButton variant="ghost" onClick={cancel}>
              {t('common.cancel')}
            </ErkButton>
            <ErkButton
              variant="primary"
              onClick={confirm}
              loading={busy}
              disabled={Boolean(gpsHigh && !gpsAck && privacyClient.gpsWarn)}
            >
              {hasEdits ? t('face.sendProtected') : t('face.sendStripped')}
            </ErkButton>
          </div>
        </div>
      </div>
    </ErModal>
  )
}

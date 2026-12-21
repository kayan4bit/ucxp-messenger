'use client'

// ─────────────────────────────────────────────────────────────
// VIDEO PRIVACY MODAL — full on-device anonymization pipeline
// for video attachments: detect + track faces on every frame,
// blur/pixelate/solid them, preserve audio sync, re-encode, then
// RECHECK the output for missed faces. Shows honest progress,
// engine state and detector coverage the whole way through.
// ─────────────────────────────────────────────────────────────

import React from 'react'
import { ErModal, ErkButton, NDotText, DotSpinner, ErkBadge } from '@/components/ucxp/primitives'
import { useI18n } from '@/lib/i18n'
import { useErkama } from '@/lib/store'
import { anonymizeVideo, type VideoAnonymizeProgress, type VideoAnonymizeResult } from '@/lib/privacy/video-anonymizer'

interface VideoPrivacyModalProps {
  open: boolean
  file: File | null
  /** Receives the processed file, the original (skip), or null on cancel. */
  onDone: (file: File | null) => void
}

export function VideoPrivacyModal({ open, file, onDone }: VideoPrivacyModalProps) {
  const { t } = useI18n()
  const privacyClient = useErkama((s) => s.privacyClient)
  const [running, setRunning] = React.useState(false)
  const [progress, setProgress] = React.useState<VideoAnonymizeProgress | null>(null)
  const [result, setResult] = React.useState<VideoAnonymizeResult | null>(null)
  const [error, setError] = React.useState('')
  const abortRef = React.useRef<AbortController | null>(null)

  // Reset when the modal closes — derived during render (the pattern the
  // React compiler requires) instead of a setState-in-effect cascade.
  // The abort() side effect itself stays in an effect below.
  const [wasOpen, setWasOpen] = React.useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    if (!open) {
      setProgress(null)
      setResult(null)
      setError('')
      setRunning(false)
    }
  }

  React.useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [open])

  const start = async () => {
    if (!file || running) return
    setRunning(true)
    setError('')
    setResult(null)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const out = await anonymizeVideo(
        file,
        {
          mode: privacyClient.faceMode,
          strength: privacyClient.faceStrength,
          sensitivity: privacyClient.faceSensitivity,
          enabledIds: undefined, // all faces
          manualBoxes: [],
          includeAudio: true,
        },
        (p) => setProgress(p),
        ctrl.signal,
      )
      setResult(out)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(false)
      abortRef.current = null
    }
  }

  const confirmSend = () => {
    if (!result || !file) return
    const base = file.name.replace(/\.[a-z0-9]+$/i, '')
    const ext = result.mimeType.includes('webm') ? '.webm' : '.mp4'
    const outFile = new File([result.blob], `${base}-private${ext}`, { type: result.mimeType })
    onDone(outFile)
  }

  const skip = () => onDone(file)
  const cancel = () => onDone(null)

  const phaseLabel = progress
    ? t(`vid.phase.${progress.phase}`)
    : t('vid.ready')

  return (
    <ErModal open={open && !!file} onClose={cancel} title={t('vid.title')} width="max-w-lg" closeOnBackdrop={false}>
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <ErkBadge tone="outline">{t('vid.onDevice')}</ErkBadge>
          <span className="ml-auto truncate font-mono text-[10px] text-erk-dim" title={file?.name}>
            {file?.name}
          </span>
        </div>

        <p className="text-[11px] leading-relaxed text-erk-dim">{t('vid.explain')}</p>

        {/* progress / state */}
        {running ? (
          <div className="rounded border border-erk-line/50 bg-erk-bg/60 p-3">
            <div className="mb-2 flex items-center gap-2">
              <DotSpinner className="text-erk" />
              <NDotText className="text-[11px] text-erk-bright" weight={700}>
                {phaseLabel}
              </NDotText>
              <span className="ml-auto font-mono text-[10px] text-erk-dim">
                {Math.round((progress?.progress ?? 0) * 100)}%
              </span>
            </div>
            <div className="h-1 w-full overflow-hidden rounded bg-erk-line/40">
              <div
                className="h-full bg-erk transition-all duration-200"
                style={{ width: `${Math.round((progress?.progress ?? 0) * 100)}%` }}
              />
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-[9px] uppercase text-erk-dim">
              <span>{`DETECTION ${progress?.detectionFps ?? 0} FPS`}</span>
              <span>{`${progress?.facesTracked ?? 0} ${t('vid.facesTracked')}`}</span>
              {progress?.engineError ? <span className="text-erk-red">{progress.engineError}</span> : null}
            </div>
          </div>
        ) : null}

        {/* unsupported engine */}
        {progress?.phase === 'unsupported' && !running ? (
          <div className="rounded border border-erk-red/50 bg-erk-red/10 p-3 text-[11px] text-erk-bright">
            {t('vid.unavailable')}
            {progress.engineError ? (
              <div className="mt-1 font-mono text-[9px] text-erk-dim">{progress.engineError}</div>
            ) : null}
          </div>
        ) : null}

        {/* result summary */}
        {result && !running ? (
          <div className="rounded border border-erk-line/50 bg-erk-bg/60 p-3">
            <div className="flex items-center gap-2">
              <ErkBadge tone="dim">{t('vid.done')}</ErkBadge>
              <span className="font-mono text-[10px] text-erk-dim">
                {result.width}×{result.height} · {Math.round(result.durationSec)}s ·{' '}
                {(result.blob.size / 1_048_576).toFixed(1)} MB
              </span>
            </div>
            <div className="mt-2 font-mono text-[9px] uppercase text-erk-dim">
              {`DETECTOR RAN ${result.detectorRanFrames}/${result.totalFrames} FRAMES`}
            </div>
            {result.recheckMissed.length > 0 ? (
              <div className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-300">
                {t('vid.recheckWarn', { count: result.recheckMissed.length })}
                <div className="mt-1 font-mono text-[9px] text-amber-200/70">
                  {result.recheckMissed.slice(0, 5).map((m, i) => `t+${m.atSec.toFixed(1)}s`).join(' · ')}
                </div>
              </div>
            ) : (
              <div className="mt-2 rounded border border-emerald-500/40 bg-emerald-500/10 p-2 text-[11px] text-emerald-300">
                {t('vid.recheckClean')}
              </div>
            )}
          </div>
        ) : null}

        {error ? (
          <div className="rounded border border-erk-red/50 bg-erk-red/10 p-3 text-[11px] text-erk-bright">
            {t('vid.failed')}: {error}
          </div>
        ) : null}

        {/* actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <ErkButton variant="ghost" onClick={cancel}>
            {t('common.cancel')}
          </ErkButton>
          {!result && !running ? (
            <>
              <ErkButton variant="ghost" onClick={skip} title={t('vid.skipTitle')}>
                {t('vid.skip')}
              </ErkButton>
              <ErkButton variant="primary" onClick={() => void start()}>
                {t('vid.anonymize')}
              </ErkButton>
            </>
          ) : null}
          {result && !running ? (
            <>
              <ErkButton variant="ghost" onClick={() => void start()}>
                {t('vid.redo')}
              </ErkButton>
              <ErkButton variant="primary" onClick={confirmSend}>
                {t('vid.sendProtected')}
              </ErkButton>
            </>
          ) : null}
        </div>
      </div>
    </ErModal>
  )
}

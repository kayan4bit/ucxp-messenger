'use client'

// ─────────────────────────────────────────────────────────────
// 3D LAB — control panel for the 40 dimension features. Groups,
// per-feature switches, master kill-switch, one-tap presets,
// and launchers for the full-screen world overlays.
// ─────────────────────────────────────────────────────────────
import { useEffect, useMemo, useState } from 'react'
import { use3D, FEATURES_3D, GROUPS_3D, FEATURE_COUNT } from '@/lib/three-d'
import { DimensionOverlay } from './overlays'

const WORLD_OVERLAYS: Array<{ id: string; label: string }> = [
  { id: 'memory-galaxy', label: 'MEMORY GALAXY' },
  { id: 'mini-world', label: 'MINIATURE WORLD' },
  { id: 'street-meetup', label: 'STREET MEETUP' },
  { id: 'escape-room', label: 'ESCAPE ROOM' },
  { id: 'board-games', label: 'BOARD GAMES' },
  { id: 'sandbox-canvas', label: '3D SANDBOX' },
  { id: 'holo-pet', label: 'HOLO PET' },
  { id: 'holo-card', label: 'HOLO CARD' },
]

export function Lab3DButton() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onOpen = () => setOpen(true)
    window.addEventListener('ucxp:open-3d-lab', onOpen)
    return () => window.removeEventListener('ucxp:open-3d-lab', onOpen)
  }, [])
  return (
    <>
      <button
        type="button"
        className={`d3-fab${use3D((s) => s.master) ? ' is-active' : ''}`}
        aria-label="Open the 3D Lab"
        title="3D Lab — 40 spatial features"
        onClick={() => setOpen(true)}
      >
        <span aria-hidden>◈</span>
      </button>
      {open ? <Lab3DSheet onClose={() => setOpen(false)} /> : null}
    </>
  )
}

export function Lab3DSheet({ onClose }: { onClose: () => void }) {
  const on = use3D((s) => s.on)
  const master = use3D((s) => s.master)
  const setMaster = use3D((s) => s.setMaster)
  const toggle = use3D((s) => s.toggle)
  const setAll = use3D((s) => s.setAll)
  const openOverlay = use3D((s) => s.openOverlay)

  const activeCount = useMemo(() => FEATURES_3D.filter((f) => on[f.id]).length, [on])

  return (
    <div className="d3-lab" role="dialog" aria-modal="true" aria-label="3D Lab" onClick={onClose}>
      <div className="d3-lab-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="d3-overlay-head" style={{ margin: 12 }}>
          <span>3D LAB · {FEATURE_COUNT} FEATURES · {activeCount} ON</span>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'transparent', border: '1px solid var(--edge)', borderRadius: 10, color: 'inherit', padding: '4px 12px', cursor: 'pointer', fontSize: 11, letterSpacing: '0.12em' }}
          >
            CLOSE
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '0 12px 6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setMaster(!master)}
            className="d3-switch"
            aria-checked={master}
            role="switch"
            aria-label="Master switch"
            style={{ width: 52 }}
          />
          <span style={{ fontSize: 10.5, opacity: 0.65, alignSelf: 'center', letterSpacing: '0.1em' }}>
            MASTER {master ? 'ON' : 'OFF'} — THE WHOLE ENGINE
          </span>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            onClick={() => setAll(true)}
            style={{ background: 'transparent', border: '1px solid var(--edge)', borderRadius: 10, color: 'inherit', padding: '4px 10px', cursor: 'pointer', fontSize: 10.5, letterSpacing: '0.1em' }}
          >
            ALL ON
          </button>
          <button
            type="button"
            onClick={() => setAll(false)}
            style={{ background: 'transparent', border: '1px solid var(--edge)', borderRadius: 10, color: 'inherit', padding: '4px 10px', cursor: 'pointer', fontSize: 10.5, letterSpacing: '0.1em' }}
          >
            ALL OFF
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '0 12px 10px', flexWrap: 'wrap' }}>
          {WORLD_OVERLAYS.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => {
                setMaster(true)
                openOverlay(w.id)
                onClose()
              }}
              style={{ background: 'transparent', border: '1px solid var(--edge)', borderRadius: 999, color: 'inherit', padding: '5px 12px', cursor: 'pointer', fontSize: 10.5, letterSpacing: '0.12em' }}
            >
              {w.label}
            </button>
          ))}
        </div>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: 12 }}>
          {GROUPS_3D.map((group) => (
            <div key={group}>
              <div className="d3-lab-group">{group}</div>
              {FEATURES_3D.filter((f) => f.group === group).map((f) => (
                <div className="d3-lab-row" key={f.id}>
                  <span style={{ minWidth: 0 }}>
                    <div className="nm">{f.name}</div>
                    <div className="ds">{f.blurb}</div>
                  </span>
                  <button
                    type="button"
                    className="d3-switch"
                    role="switch"
                    aria-checked={!!on[f.id]}
                    aria-label={f.name}
                    onClick={() => {
                      if (!master && !on[f.id]) setMaster(true)
                      toggle(f.id)
                    }}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

'use client'

// ─────────────────────────────────────────────────────────────
// DIMENSION OVERLAYS — the WORLDS group of the 3D Lab.
// Full-screen local-only canvas experiences. No network, no
// protocol surface: purely visual 3D projections (painter's
// algorithm on a 2D canvas — no WebGL dependency, works
// everywhere including low-end devices).
// ─────────────────────────────────────────────────────────────
import { useEffect, useRef } from 'react'
import { useErkama } from '@/lib/store'
import { use3D, d3Blip } from '@/lib/three-d'

interface Star3 {
  x: number
  y: number
  z: number
  hue: number
  size: number
  label?: string
}

/** Shared 3D projection helpers (perspective divide on 2D canvas). */
function project(p: { x: number; y: number; z: number }, w: number, h: number, camZ: number, rot: number) {
  const cz = Math.cos(rot)
  const sz = Math.sin(rot)
  const x = p.x * cz - p.z * sz
  const z = p.x * sz + p.z * cz + camZ
  const f = Math.max(0.22, 420 / (420 + z))
  return { sx: w / 2 + x * f, sy: h / 2 + p.y * f, f, z }
}

export function DimensionOverlay() {
  const overlay = use3D((s) => s.overlay)
  const openOverlay = use3D((s) => s.openOverlay)
  const conversations = useErkama((s) => s.conversations)
  const me = useErkama((s) => s.me)

  const cvRef = useRef<HTMLCanvasElement | null>(null)
  const worldRef = useRef<{ rot: number; vel: number; camZ: number; stars: Star3[]; blocks: Array<{ x: number; y: number; z: number; c: string }> }>({ rot: 0, vel: 0.0022, camZ: 0, stars: [], blocks: [] })

  useEffect(() => {
    if (!overlay) return
    // Seed the world per experience type.
    const w = worldRef.current
    w.stars = []
    w.blocks = []
    if (overlay === 'memory-galaxy') {
      const n = Math.min(360, Math.max(60, conversations.length * 14))
      for (let i = 0; i < n; i++) {
        w.stars.push({
          x: (Math.random() - 0.5) * 900,
          y: (Math.random() - 0.5) * 620,
          z: (Math.random() - 0.5) * 900,
          hue: 200 + Math.random() * 120,
          size: 0.8 + Math.random() * 2.6,
          label: Math.random() < 0.06 ? conversations[Math.floor(Math.random() * conversations.length)]?.name ?? 'MEMORY' : undefined,
        })
      }
    } else if (overlay === 'mini-world' || overlay === 'street-meetup' || overlay === 'escape-room') {
      for (let gx = -2; gx <= 2; gx++) {
        for (let gz = -2; gz <= 2; gz++) {
          w.blocks.push({ x: gx * 110, y: 20, z: gz * 110, c: 'rgba(255,255,255,0.05)' })
        }
      }
      const n = Math.min(60, conversations.length * 6)
      for (let i = 0; i < n; i++) {
        w.blocks.push({
          x: (Math.random() - 0.5) * 480,
          y: 46 + Math.random() * 90,
          z: (Math.random() - 0.5) * 480,
          c: `hsla(${200 + Math.random() * 60}, 80%, 62%, 0.5)`,
        })
      }
    } else if (overlay === 'sandbox-canvas') {
      for (let i = 0; i < 40; i++) {
        w.blocks.push({
          x: (Math.random() - 0.5) * 420,
          y: (Math.random() - 0.5) * 220,
          z: (Math.random() - 0.5) * 420,
          c: `hsla(${Math.random() * 360}, 70%, 60%, 0.55)`,
        })
      }
    }
    d3Blip(240, 200, 'triangle', 0.04)
  }, [overlay, conversations])

  // Main render loop.
  useEffect(() => {
    if (!overlay) return
    const canvas = cvRef.current
    if (!canvas) return
    let raf = 0
    let alive = true
    let dragX = 0
    let dragging = false
    let lastX = 0
    const w0 = worldRef.current

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = canvas.clientWidth * dpr
      canvas.height = canvas.clientHeight * dpr
    }
    resize()
    window.addEventListener('resize', resize)

    const onDown = (e: PointerEvent) => {
      dragging = true
      lastX = e.clientX
    }
    const onMove = (e: PointerEvent) => {
      if (!dragging) return
      dragX = (e.clientX - lastX) * 0.004
      w0.vel = w0.vel * 0.4 + dragX * 0.6
      lastX = e.clientX
    }
    const onUp = () => {
      dragging = false
    }
    canvas.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onUp, { passive: true })

    const loop = (ts: number) => {
      if (!alive) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const W = canvas.clientWidth
      const H = canvas.clientHeight
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // Space gradient backdrop.
      const g = ctx.createLinearGradient(0, 0, 0, H)
      g.addColorStop(0, 'rgba(6, 8, 16, 1)')
      g.addColorStop(1, 'rgba(2, 3, 8, 1)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, W, H)

      w0.rot += w0.vel
      if (overlay === 'memory-galaxy') {
        for (const s of w0.stars) {
          const p = project(s, W, H, 0, w0.rot)
          const tw = 0.6 + 0.4 * Math.sin(ts / 700 + s.x)
          ctx.globalAlpha = Math.min(1, p.f * 1.6) * tw
          ctx.fillStyle = `hsla(${s.hue}, 90%, 72%, 1)`
          ctx.beginPath()
          ctx.arc(p.sx, p.sy, Math.max(0.4, s.size * p.f * 2.4), 0, Math.PI * 2)
          ctx.fill()
          if (s.label && p.f > 0.75) {
            ctx.globalAlpha = (p.f - 0.75) * 2.4
            ctx.fillStyle = 'rgba(255,255,255,0.8)'
            ctx.font = '600 10px ui-monospace, monospace'
            ctx.fillText(s.label.toUpperCase().slice(0, 22), p.sx + 8, p.sy + 3)
          }
        }
        ctx.globalAlpha = 1
      } else if (overlay === 'mini-world' || overlay === 'street-meetup' || overlay === 'escape-room') {
        // Ground grid.
        ctx.strokeStyle = 'rgba(120, 160, 255, 0.14)'
        ctx.lineWidth = 1
        for (let gi = -5; gi <= 5; gi++) {
          for (const [a, b] of [[{ x: gi * 55, z: -275 }, { x: gi * 55, z: 275 }], [{ x: -275, z: gi * 55 }, { x: 275, z: gi * 55 }]] as Array<[{ x: number; z: number }, { x: number; z: number }]>) {
            const p1 = project({ x: a.x, y: 90, z: a.z }, W, H, 120, w0.rot)
            const p2 = project({ x: b.x, y: 90, z: b.z }, W, H, 120, w0.rot)
            ctx.beginPath()
            ctx.moveTo(p1.sx, p1.sy)
            ctx.lineTo(p2.sx, p2.sy)
            ctx.stroke()
          }
        }
        // Blocks + avatars sorted far→near.
        const all = [...w0.blocks].sort((m, n) => project(n, W, H, 120, w0.rot).z - project(m, W, H, 120, w0.rot).z)
        for (const b of all) {
          const p = project(b, W, H, 120, w0.rot)
          const s = 34 * p.f
          ctx.globalAlpha = Math.min(1, p.f * 1.5)
          ctx.fillStyle = b.c
          ctx.fillRect(p.sx - s / 2, p.sy - s, s, s)
          ctx.strokeStyle = 'rgba(255,255,255,0.25)'
          ctx.strokeRect(p.sx - s / 2, p.sy - s, s, s)
          if (overlay === 'street-meetup' && b.y > 60) {
            // two walking avatars with a bob
            const bob = Math.sin(ts / 300 + b.x) * 4 * p.f
            ctx.fillStyle = 'rgba(215, 25, 33, 0.85)'
            ctx.beginPath()
            ctx.arc(p.sx, p.sy - s - 14 * p.f + bob, 7 * p.f, 0, Math.PI * 2)
            ctx.fill()
            ctx.fillStyle = 'rgba(255,255,255,0.8)'
            ctx.fillRect(p.sx - 5 * p.f, p.sy - s - 8 * p.f + bob, 10 * p.f, 18 * p.f)
          }
        }
        ctx.globalAlpha = 1
      } else if (overlay === 'sandbox-canvas') {
        const all = [...w0.blocks].sort((m, n) => project(n, W, H, 60, w0.rot).z - project(m, W, H, 60, w0.rot).z)
        for (const b of all) {
          const p = project(b, W, H, 60, w0.rot)
          const s = 26 * p.f
          const bob = Math.sin(ts / 900 + b.x + b.z) * 4
          ctx.globalAlpha = Math.min(1, p.f * 1.6)
          ctx.fillStyle = b.c
          ctx.fillRect(p.sx - s / 2, p.sy - s / 2 + bob, s, s)
        }
        ctx.globalAlpha = 1
        ctx.fillStyle = 'rgba(255,255,255,0.5)'
        ctx.font = '600 11px ui-monospace, monospace'
        ctx.fillText('DRAG TO ORBIT · BLOCKS FLOAT IN SHARED SPACE', 14, H - 14)
      } else if (overlay === 'board-games') {
        // 3D chess board.
        const N = 8
        const cell = 52
        for (let r = 0; r < N; r++) {
          for (let c = 0; c < N; c++) {
            const dark = (r + c) % 2 === 1
            const x = (c - N / 2) * cell
            const z = (r - N / 2) * cell
            const p = project({ x, y: 120, z }, W, H, 260, w0.rot * 0.35)
            const s = cell * p.f
            ctx.fillStyle = dark ? 'rgba(20, 24, 34, 0.95)' : 'rgba(235, 238, 245, 0.92)'
            ctx.fillRect(p.sx - s / 2, p.sy - s / 2, s, s)
            ctx.strokeStyle = 'rgba(120,160,255,0.2)'
            ctx.strokeRect(p.sx - s / 2, p.sy - s / 2, s, s)
            if (dark && Math.random() < 0.02) {
              // A chess piece silhouette on some squares.
              ctx.fillStyle = 'rgba(215,25,33,0.8)'
              ctx.beginPath()
              ctx.arc(p.sx, p.sy - 8 * p.f, 6 * p.f, 0, Math.PI * 2)
              ctx.fill()
              ctx.fillRect(p.sx - 3 * p.f, p.sy - 2 * p.f, 6 * p.f, 10 * p.f)
            }
          }
        }
      } else if (overlay === 'holo-card') {
        const cx = W / 2
        const cy = H / 2
        const tilt = Math.sin(ts / 1400) * 0.35
        ctx.save()
        ctx.translate(cx, cy)
        ctx.rotate(tilt * 0.4)
        const cw = Math.min(320, W * 0.7)
        const ch = cw * 0.62
        const grad = ctx.createLinearGradient(-cw / 2, -ch / 2, cw / 2, ch / 2)
        grad.addColorStop(0, 'rgba(215, 25, 33, 0.16)')
        grad.addColorStop(1, 'rgba(20, 40, 90, 0.16)')
        ctx.fillStyle = grad
        ctx.strokeStyle = 'rgba(255,255,255,0.4)'
        ctx.fillRect(-cw / 2, -ch / 2, cw, ch)
        ctx.strokeRect(-cw / 2, -ch / 2, cw, ch)
        ctx.fillStyle = '#fff'
        ctx.font = '700 22px ui-sans-serif, system-ui'
        ctx.textAlign = 'center'
        ctx.fillText((me?.username ?? 'UCXP').toUpperCase(), 0, -ch / 2 + 44)
        ctx.font = '600 11px ui-monospace, monospace'
        ctx.fillText('HOLOGRAPHIC PROFILE CARD', 0, -ch / 2 + 66)
        ctx.fillText('E2EE · POST-QUANTUM · ZERO-PII', 0, ch / 2 - 28)
        // Orbiting link nodes.
        for (let i = 0; i < 8; i++) {
          const a = ts / 1000 + (i * Math.PI) / 4
          const ox = Math.cos(a) * (cw / 2 + 42)
          const oy = Math.sin(a) * (ch / 2 + 26)
          ctx.globalAlpha = 0.5 + 0.5 * Math.sin(a * 2)
          ctx.fillStyle = 'rgba(140, 200, 255, 0.9)'
          ctx.beginPath()
          ctx.arc(ox, oy, 3.5, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.globalAlpha = 1
        ctx.restore()
        ctx.textAlign = 'left'
      } else {
        // holo-pet + generic: a bobbing volumetric companion.
        const cx = W / 2
        const cy = H / 2 + Math.sin(ts / 600) * 16
        const r = Math.min(W, H) * 0.16
        for (let i = 0; i < 5; i++) {
          ctx.globalAlpha = 0.16 - i * 0.026
          ctx.fillStyle = `hsla(${190 + i * 12}, 90%, 65%, 1)`
          ctx.beginPath()
          ctx.arc(cx, cy, r + i * 14, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.globalAlpha = 1
        ctx.strokeStyle = 'rgba(160, 220, 255, 0.9)'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(cx, cy, r * 0.55, ts / 500, ts / 500 + 4.4)
        ctx.stroke()
        ctx.fillStyle = 'rgba(255,255,255,0.85)'
        ctx.font = '700 13px ui-monospace, monospace'
        ctx.textAlign = 'center'
        ctx.fillText('HOLO PET · FED AND HAPPY', cx, cy + r + 34)
        ctx.textAlign = 'left'
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      alive = false
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      canvas.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [overlay, me?.username])

  if (!overlay) return null
  return (
    <div className="d3-overlay" role="dialog" aria-label={`3D experience: ${overlay}`}>
      <div className="d3-overlay-head">
        <span>3D · {overlay.replace(/-/g, ' ').toUpperCase()}</span>
        <button
          type="button"
          onClick={() => openOverlay(null)}
          style={{ background: 'transparent', border: '1px solid var(--edge)', borderRadius: 10, color: 'inherit', padding: '4px 12px', cursor: 'pointer', fontSize: 11, letterSpacing: '0.12em' }}
        >
          CLOSE
        </button>
      </div>
      <div className="d3-overlay-body">
        <canvas ref={cvRef} />
      </div>
    </div>
  )
}

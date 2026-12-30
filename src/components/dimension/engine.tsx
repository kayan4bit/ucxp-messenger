'use client'

// ─────────────────────────────────────────────────────────────
// DIMENSION ENGINE — the runtime behind the 3D Lab.
// Local-only ambient layers + delegated interactions for the 40
// spatial features. One rAF loop, throttled observers, full cleanup.
// Nothing here touches the network or the E2EE protocol — visuals
// and haptics only, so privacy guarantees are unchanged.
// ─────────────────────────────────────────────────────────────
import { useEffect, useRef } from 'react'
import { useErkama } from '@/lib/store'
import { use3D, feature3DActive, d3Blip, pokeHaptic } from '@/lib/three-d'
import './dimension.css'

interface Particle {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  life: number
  hue: number
  size: number
}

/** Device tilt / pointer parallax → CSS vars (--d3-rx/--d3-ry/--d3-mag). */
function useTiltVars(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    let raf = 0
    let rx = 0
    let ry = 0
    const apply = () => {
      document.documentElement.style.setProperty('--d3-rx', rx.toFixed(2))
      document.documentElement.style.setProperty('--d3-ry', ry.toFixed(2))
      document.documentElement.style.setProperty('--d3-mag', Math.min(Math.abs(rx) + Math.abs(ry), 40).toFixed(2))
      raf = 0
    }
    const queue = () => {
      if (!raf) raf = requestAnimationFrame(apply)
    }
    const onPointer = (e: PointerEvent) => {
      rx = (e.clientX / window.innerWidth - 0.5) * 40
      ry = (e.clientY / window.innerHeight - 0.5) * 40
      queue()
    }
    const onOrient = (e: DeviceOrientationEvent) => {
      // beta: front-back tilt, gamma: left-right (phone)
      rx = Math.max(-40, Math.min(40, (e.gamma ?? 0) * 0.8))
      ry = Math.max(-40, Math.min(40, ((e.beta ?? 0) - 40) * 0.5))
      queue()
    }
    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('deviceorientation', onOrient, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('deviceorientation', onOrient)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [enabled])
}

export function DimensionEngine() {
  const master = use3D((s) => s.master)
  const on = use3D((s) => s.on)
  const zeroG = use3D((s) => s.zeroG)
  const reducedMotion = useErkama((s) => s.me?.settings.reducedMotion === true)
  const activeId = useErkama((s) => s.activeId)

  const feats = master && !reducedMotion
  const weatherOn = feats && !!on['weather-overlay']
  const trailOn = feats && !!on['ghost-trail']
  const fireOn = feats && !!on['campfire']
  const stageOn = feats && !!on['concert-stage']
  const portalOn = feats && !!on['portal-doors']
  const kineticOn = feats && !!on['kinetic-type']
  const sculptOn = feats && !!on['sculpture-reactions']
  const echoOn = feats && !!on['echo-messages']
  const gestureOn = feats && !!on['gesture-emoji']
  const pokeOn = feats && !!on['poke-haptics']
  const sliceOn = feats && !!on['time-slice']
  const depthOn = feats && !!on['depth-focus']

  useTiltVars(feats && (!!on['parallax-wallpaper'] || !!on['face-scan-bubbles'] || !!on['micro-expressions'] || !!on['bubble-shadows']))

  // Root gating attribute + per-feature classes on .ucxp-root.
  useEffect(() => {
    const root = document.querySelector('.ucxp-root')
    if (!root) return
    if (root.getAttribute('data-d3') !== (feats ? 'on' : 'off')) {
      root.setAttribute('data-d3', feats ? 'on' : 'off')
    }
    const classes = [
      'd3-parallax', 'd3-bubble-shadows', 'd3-depth-focus', 'd3-campfire',
      'd3-kinetic', 'd3-echo', 'd3-face-scan', 'd3-micro', 'd3-zerog', 'd3-weather',
    ]
    const wanted: Record<string, boolean> = {
      'd3-parallax': feats && !!on['parallax-wallpaper'],
      'd3-bubble-shadows': feats && !!on['bubble-shadows'],
      'd3-depth-focus': depthOn,
      'd3-campfire': fireOn,
      'd3-kinetic': kineticOn,
      'd3-echo': echoOn,
      'd3-face-scan': feats && !!on['face-scan-bubbles'],
      'd3-micro': feats && !!on['micro-expressions'],
      'd3-zerog': feats && zeroG && !!on['zero-gravity'],
      'd3-weather': weatherOn,
    }
    for (const c of classes) {
      const want = !!wanted[c]
      const has = root.classList.contains(c)
      if (want !== has) root.classList.toggle(c, want)
    }
  }, [feats, on, depthOn, fireOn, kineticOn, echoOn, zeroG, weatherOn])

  // ── PORTAL DOORS: veil on conversation switch ──
  useEffect(() => {
    if (!portalOn || !activeId) return
    const veil = document.createElement('div')
    veil.className = 'd3-portal-veil'
    veil.innerHTML = '<div class="d3-portal-door"></div>'
    document.body.appendChild(veil)
    d3Blip(196, 240, 'triangle')
    const t = setTimeout(() => veil.remove(), 900)
    return () => {
      clearTimeout(t)
      veil.remove()
    }
  }, [portalOn, activeId])

  // ── Canvas ambient layers: weather / ghost trail / campfire / stage ──
  const wxRef = useRef<HTMLCanvasElement | null>(null)
  const fxRef = useRef<HTMLCanvasElement | null>(null)
  const sxRef = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const anyCanvas = weatherOn || trailOn || fireOn || stageOn
    if (!anyCanvas) return
    let raf = 0
    let alive = true
    const weather: Particle[] = []
    const trail: Particle[] = []
    const fire: Particle[] = []
    const stageBars: number[] = new Array(28).fill(0).map(() => Math.random() * 0.5)
    let stageBeat = 0
    let lastCrackle = 0

    const ensureCanvas = (ref: React.RefObject<HTMLCanvasElement | null>) => {
      const c = ref.current
      if (!c) return null
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = window.innerWidth
      const h = window.innerHeight
      if (c.width !== w * dpr || c.height !== h * dpr) {
        c.width = w * dpr
        c.height = h * dpr
      }
      return { ctx: c.getContext('2d'), dpr, w, h }
    }

    const spawnWeather = (w: number, h: number) => {
      const n = Math.min(140, Math.floor((w * h) / 14000))
          while (weather.length < n) {
            weather.push({
              x: Math.random() * w,
              y: Math.random() * h,
              z: 0.3 + Math.random() * 0.7,
              vx: -0.3 - Math.random() * 0.4,
              vy: 2 + Math.random() * 3.5,
              life: 1,
              hue: 205,
              size: 1,
            })
          }
          while (weather.length > n) weather.pop()
    }

    const loop = (ts: number) => {
      if (!alive) return
      if (weatherOn) {
        const st = ensureCanvas(wxRef)
        if (st?.ctx) {
          const { ctx, dpr, w, h } = st
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, w, h)
          spawnWeather(w, h)
          ctx.strokeStyle = 'rgba(160, 190, 255, 0.5)'
          for (const p of weather) {
            p.x += p.vx * p.z
            p.y += p.vy * p.z
            if (p.y > h + 12) {
              p.y = -12
              p.x = Math.random() * w
            }
            if (p.x < -12) p.x = w + 12
            ctx.globalAlpha = 0.18 + p.z * 0.5
            ctx.lineWidth = p.z * 1.6
            ctx.beginPath()
            ctx.moveTo(p.x, p.y)
            ctx.lineTo(p.x + p.vx * 2 * p.z, p.y + 9 * p.z)
            ctx.stroke()
          }
          ctx.globalAlpha = 1
        }
      }
      if (trailOn) {
        const st = ensureCanvas(fxRef)
        if (st?.ctx) {
          const { ctx, dpr, w, h } = st
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, w, h)
          // Pull the pointer-path particles queued by the listener.
          const queued = trailQueue.splice(0, trailQueue.length)
          for (const p of queued) trail.push(p)
          if (trail.length > 220) trail.splice(0, trail.length - 220)
          for (let i = trail.length - 1; i >= 0; i--) {
            const p = trail[i]
            p.life -= 0.006
            if (p.life <= 0) {
              trail.splice(i, 1)
              continue
            }
            ctx.globalAlpha = Math.min(1, p.life) * 0.55
            ctx.fillStyle = `hsla(${p.hue}, 90%, 70%, 1)`
            ctx.beginPath()
            ctx.arc(p.x, p.y, p.size * (0.4 + p.life), 0, Math.PI * 2)
            ctx.fill()
          }
          ctx.globalAlpha = 1
        }
      }
      if (fireOn) {
        const st = ensureCanvas(fxRef)
        if (st?.ctx) {
          const { ctx, dpr, w, h } = st
          const cx = w / 2
          const cy = h * 0.8
          for (let i = fire.length - 1; i >= 0; i--) {
            const p = fire[i]
            p.life -= 0.02
            if (p.life <= 0) {
              fire.splice(i, 1)
              continue
            }
            p.x += p.vx
            p.y += p.vy
            p.vy -= 0.05
            ctx.globalAlpha = p.life
            ctx.fillStyle = `hsla(${p.hue}, 95%, ${55 + p.life * 20}%, 1)`
            ctx.beginPath()
            ctx.arc(cx + p.x, cy + p.y, p.size * p.life, 0, Math.PI * 2)
            ctx.fill()
          }
          while (fire.length < 90) {
            fire.push({
              x: (Math.random() - 0.5) * 46,
              y: Math.random() * 12,
              z: 1,
              vx: (Math.random() - 0.5) * 0.7,
              vy: -(1 + Math.random() * 2.4),
              life: 0.7 + Math.random() * 0.3,
              hue: 18 + Math.random() * 26,
              size: 2.5 + Math.random() * 4,
            })
          }
          ctx.globalAlpha = 1
          // Procedural crackle — quiet noise burst every few seconds.
          if (ts - lastCrackle > 2800) {
            lastCrackle = ts
            d3Blip(70 + Math.random() * 40, 60, 'sawtooth', 0.015)
          }
        }
      }
      if (stageOn) {
        const st = ensureCanvas(sxRef)
        if (st?.ctx) {
          const { ctx, dpr, w, h } = st
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, w, h)
          // Pseudo-beat: 2 Hz pulse + per-bar wobble (no mic access —
          // privacy: the "music" is generative, not recorded audio).
          const beatPhase = (ts / 1000) * 2 * Math.PI * 1.1
          const beat = Math.max(0, Math.sin(beatPhase)) ** 3
          stageBeat = 0.82 * stageBeat + 0.18 * (0.2 + beat)
          const bw = w / stageBars.length
          for (let i = 0; i < stageBars.length; i++) {
            const v = stageBars[i]
            const target = stageBeat * (0.35 + Math.random() * 0.65)
            stageBars[i] = v + (target - v) * 0.25
            const bh = stageBars[i] * h * 0.34
            const x = i * bw
            const grad = ctx.createLinearGradient(0, h, 0, h - bh)
            grad.addColorStop(0, 'rgba(215, 25, 33, 0.55)')
            grad.addColorStop(1, 'rgba(255, 120, 160, 0.08)')
            ctx.fillStyle = grad
            ctx.fillRect(x + 2, h - bh, bw - 4, bh)
          }
          // Dancing silhouettes on the stage line
          ctx.fillStyle = 'rgba(255,255,255,0.06)'
          for (let i = 0; i < 5; i++) {
            const px = w * (0.2 + i * 0.15)
            const bounce = Math.sin(beatPhase * 2 + i) * 8 * stageBeat
            ctx.fillRect(px - 10, h - 90 + bounce, 20, 60)
            ctx.beginPath()
            ctx.arc(px, h - 102 + bounce, 11, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      alive = false
      cancelAnimationFrame(raf)
    }
  }, [weatherOn, trailOn, fireOn, stageOn])

  // Ghost trail: glow dots follow the pointer (the reading path).
  useEffect(() => {
    if (!trailOn) return
    let last = 0
    const onMove = (e: PointerEvent) => {
      const now = performance.now()
      if (now - last < 90) return
      last = now
      if (!use3D.getState().master) return
      trailQueue.push({
        x: e.clientX,
        y: e.clientY,
        z: 1,
        vx: 0,
        vy: 0,
        life: 1,
        hue: 205 + Math.random() * 40,
        size: 5 + Math.random() * 4,
      })
      if (trailQueue.length > 160) trailQueue.splice(0, trailQueue.length - 160)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => window.removeEventListener('pointermove', onMove)
  }, [trailOn])

  // ── Delegated interactions: sculptures, kinetic slam, poke, time-slice ──
  useEffect(() => {
    if (!feats) return
    const sculptSprites = ['🗿', '⚽', '🧊', '🎲', '🪩', '🏆']
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      // SCULPTURE REACTIONS — any emoji reaction pill click drops a 3D object
      if (sculptOn) {
        const pill = target.closest('[class*="reaction"], [data-reaction]') as HTMLElement | null
        if (pill) {
          const r = pill.getBoundingClientRect()
          const jelly = Math.random() < 0.5
          const el = document.createElement('div')
          el.className = `d3-sculpt${jelly ? ' is-jelly' : ''}`
          el.textContent = sculptSprites[Math.floor(Math.random() * sculptSprites.length)]
          el.style.left = `${r.left + r.width / 2 - 22}px`
          el.style.top = `${Math.max(8, r.top - 120)}px`
          document.body.appendChild(el)
          d3Blip(jelly ? 300 : 140, 120, 'sine', 0.05)
          const bubble = pill.closest('.ucxp-bubble') as HTMLElement | null
          bubble?.classList.add('d3-sculpt-squish')
          setTimeout(() => bubble?.classList.remove('d3-sculpt-squish'), 560)
          setTimeout(() => el.remove(), 2400)
        }
      }
      // TACTILE 3D POKE — avatar taps fire directional haptics.
      if (pokeOn) {
        const avatar = target.closest('.ucxp-avatar, [class*="avatar"]') as HTMLElement | null
        if (avatar) {
          const r = avatar.getBoundingClientRect()
          const side = e.clientX < r.left + r.width / 2 ? 'left' : 'right'
          pokeHaptic(side)
        }
      }
    }
    const onContextMenuLite = (e: PointerEvent) => {
      // TIME-SLICE — press & hold on an image bubble freezes clones.
      if (!sliceOn) return
      const target = e.target as HTMLElement | null
      if (!target || target.tagName !== 'IMG') return
      const bubble = target.closest('.ucxp-bubble') as HTMLElement | null
      if (!bubble) return
      const r = bubble.getBoundingClientRect()
      for (let i = 0; i < 5; i++) {
        const clone = document.createElement('div')
        clone.className = 'd3-timeslice-clone'
        clone.style.backgroundImage = `url(${(target as HTMLImageElement).src})`
        clone.style.backgroundSize = 'cover'
        const w = Math.max(60, r.width * 0.32)
        clone.style.width = `${w}px`
        clone.style.height = `${w * 0.7}px`
        clone.style.left = `${r.left + i * 26}px`
        clone.style.top = `${r.top + i * 20}px`
        clone.style.animationDelay = `${i * 0.09}s`
        document.body.appendChild(clone)
        setTimeout(() => clone.remove(), 2200)
      }
      d3Blip(520, 180, 'sine', 0.04)
    }
    let holdTimer = 0
    const onDown = (e: PointerEvent) => {
      if (!sliceOn) return
      holdTimer = window.setTimeout(() => onContextMenuLite(e), 420)
    }
    const onUp = () => clearTimeout(holdTimer)
    document.addEventListener('click', onClick, { passive: true })
    document.addEventListener('pointerdown', onDown, { passive: true })
    document.addEventListener('pointerup', onUp, { passive: true })
    document.addEventListener('pointercancel', onUp, { passive: true })
    return () => {
      document.removeEventListener('click', onClick)
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onUp)
    }
  }, [feats, sculptOn, pokeOn, sliceOn])

  // ── KINETIC TYPOGRAPHY + ECHO TAGS — watch for new bubbles ──
  useEffect(() => {
    if (!kineticOn && !echoOn) return
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.addedNodes) {
          const el = node instanceof HTMLElement ? node : null
          if (!el) continue
          const bubbles = el.classList?.contains('ucxp-bubble') ? [el] : Array.from(el.querySelectorAll?.('.ucxp-bubble') ?? [])
          for (const b of bubbles as HTMLElement[]) {
            if (kineticOn && b.classList.contains('is-out')) {
              const crack = document.createElement('div')
              crack.className = 'd3-crack'
              document.body.appendChild(crack)
              setTimeout(() => crack.remove(), 520)
              d3Blip(90, 140, 'square', 0.05)
            }
            if (echoOn) {
              const text = (b.textContent ?? '').toLowerCase()
              if (text.includes('/cavern') || text.includes('/stadium')) {
                b.classList.add('d3-echoed')
                b.textContent = b.textContent?.replace(/\/(cavern|stadium)\s*/i, '') ?? null
              }
            }
          }
        }
      }
    })
    mo.observe(document.body, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [kineticOn, echoOn])

  // ── GESTURE EMOJIS — draw on empty chat space → 3D particle burst ──
  useEffect(() => {
    if (!gestureOn) return
    const stage = document.createElement('div')
    stage.className = 'd3-gesture-stage'
    const canvas = document.createElement('canvas')
    stage.appendChild(canvas)
    document.body.appendChild(stage)
    let raf = 0
    let alive = true
    let drawing = false
    const pts: Array<{ x: number; y: number }> = []
    const parts: Particle[] = []
    let lastX = 0
    let lastY = 0
    const resize = () => {
      canvas.width = window.innerWidth
      canvas.height = window.innerHeight
    }
    resize()
    window.addEventListener('resize', resize)
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null
      // Only cast gestures from neutral areas — never over controls.
      if (t && (t.closest('button, a, input, textarea, [class*="bubble"], [class*="composer"], [class*="sidebar"], [role="dialog"]'))) return
      drawing = true
      lastX = e.clientX
      lastY = e.clientY
    }
    const onMove = (e: PointerEvent) => {
      if (!drawing) return
      pts.push({ x: e.clientX, y: e.clientY })
      if (pts.length > 220) pts.shift()
      lastX = e.clientX
      lastY = e.clientY
    }
    const recognize = (): string => {
      if (pts.length < 12) return ''
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      let cross = 0
      for (let i = 1; i < pts.length; i++) {
        minX = Math.min(minX, pts[i].x, pts[i - 1].x)
        maxX = Math.max(maxX, pts[i].x, pts[i - 1].x)
        minY = Math.min(minY, pts[i].y, pts[i - 1].y)
        maxY = Math.max(maxY, pts[i].y, pts[i - 1].y)
        const d1 = pts[i].y - pts[i - 1].y
        const d2 = pts[i].x - pts[i - 1].x
        if (i > 1) {
          const p1 = (pts[i - 1].y - pts[i - 2].y) * d2
          const p2 = (pts[i].x - pts[i - 1].x) * d1
          if ((p1 < 0 && p2 > 0) || (p1 > 0 && p2 < 0)) cross++
        }
      }
      const w = maxX - minX
      const h = maxY - minY
      if (cross >= 6 && w > 80 && h > 60) return 'CIRCLE'
      if (cross === 1 && w > 100 && h < 60) return 'ZIGZAG'
      if (cross >= 2 && w > 60 && h > 100) return 'SPIRAL'
      return h > w && h > 120 ? 'SLASH' : w > h && w > 120 ? 'SWEEP' : ''
    }
    const onUp = () => {
      if (!drawing) return
      drawing = false
      const shape = recognize()
      pts.length = 0
      if (!shape) return
      const cast = document.createElement('div')
      cast.className = 'd3-gesture-cast'
      cast.textContent = `3D GESTURE · ${shape}`
      cast.style.left = `${lastX - 70}px`
      cast.style.top = `${lastY - 40}px`
      document.body.appendChild(cast)
      setTimeout(() => cast.remove(), 1300)
      const hue = shape === 'CIRCLE' ? 40 : shape === 'ZIGZAG' ? 0 : shape === 'SPIRAL' ? 280 : 200
      for (let i = 0; i < 90; i++) {
        const a = Math.random() * Math.PI * 2
        const sp = 1 + Math.random() * 5
        parts.push({
          x: lastX,
          y: lastY,
          z: 1,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 1.5,
          life: 1,
          hue: hue + Math.random() * 40,
          size: 2 + Math.random() * 5,
        })
      }
      d3Blip(320, 300, 'triangle', 0.05)
      d3Blip(640, 220, 'sine', 0.035)
    }
    const loop = () => {
      if (!alive) return
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        if (drawing && pts.length > 1) {
          ctx.strokeStyle = 'rgba(140, 200, 255, 0.65)'
          ctx.lineWidth = 3
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(pts[0].x, pts[0].y)
          for (const p of pts) ctx.lineTo(p.x, p.y)
          ctx.stroke()
        }
        for (let i = parts.length - 1; i >= 0; i--) {
          const p = parts[i]
          p.life -= 0.012
          if (p.life <= 0) {
            parts.splice(i, 1)
            continue
          }
          p.x += p.vx
          p.y += p.vy
          p.vy += 0.06
          ctx.globalAlpha = p.life
          ctx.fillStyle = `hsla(${p.hue}, 90%, 65%, 1)`
          ctx.beginPath()
          ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.globalAlpha = 1
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    document.addEventListener('pointerdown', onDown, { passive: true })
    document.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('pointerup', onUp, { passive: true })
    return () => {
      alive = false
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      stage.remove()
    }
  }, [gestureOn])

  // ── ZERO-GRAVITY — physics clone layer (toggle via Lab or shake) ──
  useEffect(() => {
    if (!feats || !zeroG) return
    const layer = document.createElement('div')
    layer.className = 'd3-layer'
    layer.style.pointerEvents = 'none'
    document.body.appendChild(layer)
    interface Body {
      el: HTMLElement
      x: number
      y: number
      vx: number
      vy: number
      r: number
    }
    const bodies: Body[] = []
    const bubbles = Array.from(document.querySelectorAll<HTMLElement>('.ucxp-bubble'))
    for (const b of bubbles.slice(-14)) {
      const r = b.getBoundingClientRect()
      const clone = b.cloneNode(true) as HTMLElement
      clone.classList.add('d3-zerog-bubble')
      clone.style.width = `${r.width}px`
      clone.style.left = '0px'
      clone.style.top = '0px'
      clone.style.visibility = 'hidden'
      layer.appendChild(clone)
      bodies.push({
        el: clone,
        x: r.left,
        y: r.top,
        vx: (Math.random() - 0.5) * 0.8,
        vy: (Math.random() - 0.5) * 0.8,
        r: r.width / 2,
      })
      b.style.visibility = 'hidden'
    }
    let raf = 0
    let alive = true
    const W = () => window.innerWidth
    const H = () => window.innerHeight
    const loop = () => {
      if (!alive) return
      for (const b of bodies) {
        b.x += b.vx
        b.y += b.vy
        b.vy += 0.004
        // Wall bounces
        if (b.x < 0) {
          b.x = 0
          b.vx = Math.abs(b.vx) * 0.86
        }
        if (b.x + b.r * 2 > W()) {
          b.x = W() - b.r * 2
          b.vx = -Math.abs(b.vx) * 0.86
        }
        if (b.y < 0) {
          b.y = 0
          b.vy = Math.abs(b.vy) * 0.86
        }
        if (b.y + 40 > H()) {
          b.y = H() - 40
          b.vy = -Math.abs(b.vy) * 0.86
        }
        // Pairwise collisions (n≤14 → cheap)
        for (const o of bodies) {
          if (o === b) continue
          const dx = o.x - b.x
          const dy = o.y - b.y
          const md = (b.r + o.r) * 0.9
          const d2 = dx * dx + dy * dy
          if (d2 > 0.01 && d2 < md * md) {
            const d = Math.sqrt(d2)
            const push = ((md - d) / d) * 0.35
            b.x -= dx * push
            b.y -= dy * push
            o.x += dx * push
            o.y += dy * push
            const tvx = b.vx
            b.vx = b.vx * 0.7 + o.vx * 0.3
            o.vx = o.vx * 0.7 + tvx * 0.3
            const tvy = b.vy
            b.vy = b.vy * 0.7 + o.vy * 0.3
            o.vy = o.vy * 0.7 + tvy * 0.3
          }
        }
        // 3D dolly rotation with horizontal velocity — depth illusion.
        const rotY = Math.max(-24, Math.min(24, b.vx * 14))
        b.el.style.transform = `translate3d(${b.x}px, ${b.y}px, 0) rotateY(${rotY}deg)`
        b.el.style.visibility = 'visible'
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    // Flick to throw: pointer velocity injection on drag.
    const onDown = (e: PointerEvent) => {
      for (const b of bodies) {
        const r = b.el.getBoundingClientRect()
        if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
          const startX = e.clientX
          const startY = e.clientY
          const move = (ev: PointerEvent) => {
            b.vx = (ev.clientX - startX) * 0.16
            b.vy = (ev.clientY - startY) * 0.16
          }
          const up = () => {
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', up)
          }
          window.addEventListener('pointermove', move, { passive: true })
          window.addEventListener('pointerup', up, { passive: true })
        }
      }
    }
    layer.addEventListener('pointerdown', onDown, { passive: true })
    // SHAKE to exit zero-g (accelerometer spikes).
    let lastShake = 0
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity
      if (!a) return
      const mag = Math.abs((a.x ?? 0)) + Math.abs((a.y ?? 0)) + Math.abs((a.z ?? 0))
      if (mag > 34 && Date.now() - lastShake > 1500) {
        lastShake = Date.now()
        use3D.getState().setZeroG(false)
      }
    }
    window.addEventListener('devicemotion', onMotion, { passive: true })
    return () => {
      alive = false
      cancelAnimationFrame(raf)
      layer.removeEventListener('pointerdown', onDown)
      window.removeEventListener('devicemotion', onMotion)
      // Restore original bubbles.
      const originals = Array.from(document.querySelectorAll<HTMLElement>('.ucxp-bubble'))
      for (const b of originals.slice(-14)) b.style.visibility = ''
      layer.remove()
    }
  }, [feats, zeroG])

  // ── Shake-to-enter zero gravity (owner's #11: "shake your phone") ──
  useEffect(() => {
    if (!feats || !on['zero-gravity']) return
    let lastShake = 0
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity
      if (!a) return
      const mag = Math.abs(a.x ?? 0) + Math.abs(a.y ?? 0) + Math.abs(a.z ?? 0)
      if (mag > 34 && Date.now() - lastShake > 2200) {
        lastShake = Date.now()
        use3D.getState().setZeroG(!use3D.getState().zeroG)
        d3Blip(120, 260, 'sawtooth', 0.05)
      }
    }
    window.addEventListener('devicemotion', onMotion, { passive: true })
    return () => window.removeEventListener('devicemotion', onMotion)
  }, [feats, on])

  return (
    <>
      {weatherOn ? (
        <div className="d3-layer d3-weather-layer" aria-hidden>
          <canvas ref={wxRef} className="d3-canvas" />
        </div>
      ) : null}
      {trailOn || fireOn ? (
        <div className="d3-layer d3-fx-layer" aria-hidden>
          <canvas ref={fxRef} className="d3-canvas" />
          {fireOn ? <div className="d3-campfire-glow" /> : null}
        </div>
      ) : null}
      {stageOn ? (
        <div className="d3-layer d3-stage-layer" aria-hidden>
          <canvas ref={sxRef} className="d3-canvas" />
        </div>
      ) : null}
    </>
  )
}

/** Shared trail queue (pointer path → ghost trail particles, consumed
 *  by the fx canvas loop). */
const trailQueue: Particle[] = []

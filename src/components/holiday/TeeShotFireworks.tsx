import { useEffect, useRef } from 'react'

/*
 * New Year's fireworks over the homepage hero: a golf ball flies in on a shot-tracer arc and
 * bursts at the top of its flight. A short opening show, then a single shot now and then.
 * Decorative only: no clicks, hidden from screen readers, and never drawn for visitors who
 * prefer reduced motion. It stops while the hero is off screen or the tab is hidden.
 */

const PALETTES = [
  ['#ffd98a', '#e9b64f'],
  ['#fff8e6', '#ffd98a'],
  ['#a9dcb9', '#fff8e6'],
] as const

/** Seconds into the visit that the opening shots are struck; after that, one every GAP seconds. */
const OPENING = [0.8, 1.9, 2.5, 4.0, 4.5, 5.0]
const GAP = [5, 9] as const
const FLIGHT = 1.25
const SPARK_LIFE = 1.9
const GRAVITY = 46
const DRAG = 1.7

interface Shot {
  at: number
  from: [number, number]
  bend: [number, number]
  to: [number, number]
  size: number
  colors: readonly [string, string]
  sparks: { angle: number; speed: number; life: number; color: string }[]
}

function makeShot(at: number, n: number, w: number, h: number): Shot {
  const left = n % 2 === 0
  const small = w < 640
  // Burst toward the sides on wide screens so the headline stays clear; up top on phones.
  const across = small ? 0.12 + Math.random() * 0.26 : 0.09 + Math.random() * 0.2
  const x = (left ? across : 1 - across) * w
  const y = (small ? 0.1 + Math.random() * 0.12 : 0.2 + Math.random() * 0.24) * h
  // Struck from the outside edge, so the tracer never crosses the headline.
  const fromX = left ? x * 0.3 : w - (w - x) * 0.3
  const colors = PALETTES[n % PALETTES.length]
  const size = (small ? 105 : 190) * (0.8 + Math.random() * 0.4)
  const count = small ? 60 : 110
  return {
    at,
    from: [fromX, h + 8],
    bend: [fromX, y + h * 0.12],
    to: [x, y],
    size,
    colors,
    sparks: Array.from({ length: count }, (_, i) => ({
      angle: (i / count) * Math.PI * 2 + Math.random() * 0.12,
      speed: i % 3 === 0 ? 0.45 + Math.random() * 0.2 : 0.85 + Math.random() * 0.2,
      life: SPARK_LIFE * (0.7 + Math.random() * 0.3),
      color: colors[i % 3 === 0 ? 1 : 0],
    })),
  }
}

function flightPoint(s: Shot, t: number): [number, number] {
  const u = 1 - t
  return [0, 1].map((k) => u * u * s.from[k] + 2 * u * t * s.bend[k] + t * t * s.to[k]) as [number, number]
}

function drawShot(ctx: CanvasRenderingContext2D, s: Shot, now: number) {
  const t = now - s.at
  if (t < 0) return
  const ease = (v: number) => 1 - (1 - v) ** 1.8

  // The tracer, fading once the ball has burst.
  const fade = t < FLIGHT ? 1 : Math.max(0, 1 - (t - FLIGHT) / 0.5)
  if (fade > 0) {
    const head = Math.min(1, t / FLIGHT)
    const tail = Math.max(0, head - 0.55)
    ctx.lineCap = 'round'
    for (let i = 0; i < 18; i++) {
      const [x0, y0] = flightPoint(s, ease(tail + ((head - tail) * i) / 18))
      const [x1, y1] = flightPoint(s, ease(tail + ((head - tail) * (i + 1)) / 18))
      ctx.globalAlpha = fade * 0.85 * ((i + 1) / 18)
      ctx.strokeStyle = s.colors[0]
      ctx.lineWidth = 0.8 + (i / 18) * 1.8
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      ctx.stroke()
    }
    if (t < FLIGHT) {
      const [x, y] = flightPoint(s, ease(head))
      ctx.globalAlpha = 1
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(x, y, 3.6, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  const b = t - FLIGHT
  if (b < 0) return
  if (b < 0.35) {
    const glow = ctx.createRadialGradient(s.to[0], s.to[1], 0, s.to[0], s.to[1], s.size * 0.7)
    glow.addColorStop(0, s.colors[0])
    glow.addColorStop(1, 'rgba(255,217,138,0)')
    ctx.globalAlpha = 0.55 * (1 - b / 0.35)
    ctx.fillStyle = glow
    ctx.fillRect(s.to[0] - s.size, s.to[1] - s.size, s.size * 2, s.size * 2)
  }
  for (const p of s.sparks) {
    if (b > p.life) continue
    const at = (time: number): [number, number] => {
      const r = s.size * p.speed * (1 - Math.exp(-DRAG * 1.6 * time))
      return [s.to[0] + Math.cos(p.angle) * r, s.to[1] + Math.sin(p.angle) * r + (GRAVITY * time * time) / 2]
    }
    const [x0, y0] = at(Math.max(0, b - 0.3))
    const [x1, y1] = at(b)
    const left = 1 - b / p.life
    ctx.globalAlpha = Math.min(1, left * 1.7)
    ctx.strokeStyle = p.color
    ctx.lineWidth = 1 + left * 1.5
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.lineTo(x1 + 0.1, y1)
    ctx.stroke()
  }
}

export function TeeShotFireworks() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof window.matchMedia !== 'function' || typeof IntersectionObserver === 'undefined') return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let w = 0
    let h = 0
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      w = canvas.clientWidth
      h = canvas.clientHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const sizes = new ResizeObserver(resize)
    sizes.observe(canvas)
    resize()

    let clock = 0
    let last = 0
    let raf = 0
    let struck = 0
    let nextAt: number = OPENING[0]
    let shots: Shot[] = []

    const frame = (ms: number) => {
      // The show's own clock: it pauses with the loop, so nothing piles up while hidden.
      clock += last ? Math.min(0.05, (ms - last) / 1000) : 0
      last = ms
      if (clock >= nextAt) {
        shots.push(makeShot(clock, struck, w, h))
        struck += 1
        nextAt = struck < OPENING.length ? OPENING[struck] : clock + GAP[0] + Math.random() * (GAP[1] - GAP[0])
      }
      shots = shots.filter((s) => clock - s.at < FLIGHT + SPARK_LIFE)
      ctx.clearRect(0, 0, w, h)
      for (const s of shots) drawShot(ctx, s, clock)
      ctx.globalAlpha = 1
      raf = requestAnimationFrame(frame)
    }

    let onScreen = false
    const sync = () => {
      const run = onScreen && !document.hidden
      if (run && !raf) {
        last = 0
        raf = requestAnimationFrame(frame)
      } else if (!run && raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }
    const seen = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
      sync()
    })
    seen.observe(canvas)
    document.addEventListener('visibilitychange', sync)

    return () => {
      cancelAnimationFrame(raf)
      seen.disconnect()
      sizes.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

  return (
    <>
      {/* Dusk over the course, so the gold reads against the grass. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#0b1d2b]/75 via-[#0f2a26]/50 to-[#0f2a26]/20"
      />
      <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
    </>
  )
}

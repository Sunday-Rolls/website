import { useId } from 'react'

/** Classic multicolour bulbs: the unlit glass, and the colour it glows when lit. */
const COLORS = [
  { glass: '#9e1f1f', lit: '#ff4a3d' },
  { glass: '#1d6b33', lit: '#3fd46a' },
  { glass: '#1d3f8f', lit: '#4d8dff' },
  { glass: '#a8740f', lit: '#ffc83a' },
  { glass: '#a3461a', lit: '#ff8a3d' },
] as const

const WIRE = '#1f3a2a'
/** Pixels between the points the wire hangs from, how far it sags, and how wide a strand to draw. */
const SWAG = 64
const SAG = 7
const STRAND = 3840
/** Where along each swag the bulbs hang (0..1). */
const BULB_AT = [0.27, 0.73] as const

/** Repeatable "random" numbers, so every visit (and the server render) draws the same strand. */
const rand = (i: number) => {
  const x = Math.sin(i * 12.9898 + 4.1414) * 43758.5453
  return x - Math.floor(x)
}

type Bulb = { x: number; y: number; tilt: number; color: (typeof COLORS)[number]; dur: number; delay: number }

function strand(): { wire: string; bulbs: Bulb[] } {
  let wire = 'M0 0'
  const bulbs: Bulb[] = []
  for (let i = 0; i * SWAG < STRAND; i++) {
    const x0 = i * SWAG
    wire += ` Q${x0 + SWAG / 2} ${SAG * 2} ${x0 + SWAG} 0`
    BULB_AT.forEach((t, k) => {
      const n = i * BULB_AT.length + k
      // On the curve, hanging straight down with a little swing either way.
      bulbs.push({
        x: x0 + t * SWAG,
        y: 4 * SAG * t * (1 - t),
        tilt: (k === 0 ? -1 : 1) * (6 + rand(n) * 8),
        color: COLORS[(n * 3) % COLORS.length],
        dur: 1.8 + rand(n + 101) * 2.2,
        delay: -rand(n + 211) * 4,
      })
    })
  }
  return { wire, bulbs }
}

const STRAND_SHAPE = strand()

/**
 * A string of Christmas lights hanging from the header's bottom edge, over the top of the page.
 * Purely decorative: it can't be clicked and screen readers skip it. Bulbs twinkle unless the
 * visitor prefers reduced motion.
 */
export function HolidayLights() {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const { wire, bulbs } = STRAND_SHAPE

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-full h-7 overflow-hidden">
      <svg width={STRAND} height="28" viewBox={`0 -1 ${STRAND} 28`} className="block">
        <defs>
          {COLORS.map((c, i) => (
            <radialGradient key={i} id={`${id}-glow-${i}`}>
              <stop offset="0" stopColor={c.lit} stopOpacity="0.55" />
              <stop offset="1" stopColor={c.lit} stopOpacity="0" />
            </radialGradient>
          ))}
        </defs>
        <path d={wire} fill="none" stroke={WIRE} strokeWidth="1.5" />
        {bulbs.map((b, i) => {
          const glow = `url(#${id}-glow-${COLORS.indexOf(b.color)})`
          return (
            <g key={i} transform={`translate(${b.x.toFixed(1)} ${b.y.toFixed(1)}) rotate(${b.tilt.toFixed(1)})`}>
              <rect x="-2" y="-0.5" width="4" height="4.5" rx="0.8" fill={WIRE} />
              <ellipse cx="0" cy="9.5" rx="3.4" ry="5.6" fill={b.color.glass} />
              <g
                className="holiday-bulb"
                style={
                  {
                    '--twinkle-dur': `${b.dur.toFixed(2)}s`,
                    '--twinkle-delay': `${b.delay.toFixed(2)}s`,
                  } as React.CSSProperties
                }
              >
                <circle cx="0" cy="9.5" r="10" fill={glow} />
                <ellipse cx="0" cy="9.5" rx="3.4" ry="5.6" fill={b.color.lit} />
                <ellipse cx="-1.1" cy="7.4" rx="0.9" ry="1.8" fill="#fff" opacity="0.7" />
              </g>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

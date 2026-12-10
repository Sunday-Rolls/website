import { OLD_MAN } from '@/components/brand/old-man'

const RED = '#b3342c'
const RED_SHADE = '#8e2a24'
const FUR = '#f6efe0'
const FUR_TUFT = '#dcd0b6'

/**
 * A Santa hat for the logo's old man, in the same units as OldManHead (logo pixels x 3, facing
 * left), so it sits over his flat cap wherever his head is drawn. The fur band covers the cap
 * and its visor; the tip flops back behind him.
 */
export function SantaHat() {
  return (
    <g stroke={OLD_MAN.outline} strokeWidth="5.5" strokeLinejoin="round" strokeLinecap="round">
      <path
        fill={RED}
        d="M60 46 C62 18 92 -6 130 -6 C162 -6 188 10 202 36 C206 44 198 50 192 44 C184 32 176 28 168 32 L170 48 Z"
      />
      <path fill={RED_SHADE} stroke="none" d="M150 -2 C172 4 190 18 200 36 C196 30 186 22 172 22 C168 10 160 4 150 -2 Z" />
      <path
        fill={FUR}
        d="M48 52 C46 40 70 33 110 33 C150 33 172 37 176 46 C179 56 172 63 160 61 C130 55 90 56 62 64 C52 66 48 60 48 52 Z"
      />
      <path fill="none" stroke={FUR_TUFT} strokeWidth="3" d="M70 45 l3 3 M92 42 l3 3 M116 41 l3 3 M140 42 l3 3 M160 45 l3 3" />
      <circle cx="200" cy="48" r="13" fill={FUR} />
    </g>
  )
}

/** Places SantaHat over the logo picture's 0 0 79 120 box (head trace units to logo units). */
export const HEAD_TO_LOGO = 'translate(3.4 7.2) scale(0.33214)'

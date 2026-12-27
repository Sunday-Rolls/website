import { OLD_MAN } from '@/components/brand/old-man'

const GREEN = '#1b3a2f'
const GOLD = '#d9b25f'
const CREAM = '#f6f2e8'

/**
 * A New Year's party hat for the logo's old man, in the same units as OldManHead (logo pixels
 * x 3, facing left). It perches on top of his flat cap, tipped back a little.
 */
export function PartyHat() {
  return (
    <g transform="rotate(9 118 24)" stroke={OLD_MAN.outline} strokeWidth="5.5" strokeLinejoin="round" strokeLinecap="round">
      <path fill={GREEN} d="M74 22 L118 -84 L162 22 Q118 38 74 22 Z" />
      <path fill={GOLD} stroke="none" d="M84 -1 L93 -23 L149 6 L156 22 Q153 25 146 26 Z M101 -43 L110 -65 L129 -55 L138 -33 Z" />
      <path fill="none" d="M74 22 L118 -84 L162 22 Q118 38 74 22 Z" />
      <circle cx="118" cy="-86" r="15" fill={CREAM} />
    </g>
  )
}

/** Places PartyHat over the logo picture's 0 0 79 120 box (head trace units to logo units). */
export const HEAD_TO_LOGO = 'translate(3.4 7.2) scale(0.33214)'

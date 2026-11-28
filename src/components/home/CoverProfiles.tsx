import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type LazyExoticComponent,
} from 'react'
import { assetUrl } from '@/lib/asset-url'
import { pushEvent } from '@/lib/gtm'
import { cn } from '@/lib/utils'
import { Container } from '@/components/ui/Container'
import { FeaturedProductBanner } from '@/components/home/FeaturedProductBanner'

type Profile = {
  key: string
  name: string
  /** One- or two-word personality shown on the profile tab. */
  personality: string
  /** Colour of the tab's accent bar when it is the current profile. */
  accent: string
  thumb: string
  Banner: ComponentType | LazyExoticComponent<ComponentType>
}

function lazyBanner(load: () => Promise<{ default: ComponentType }>) {
  return lazy(load)
}

/**
 * The lineup, in order. The Retro Roller is first and loads with the page; every other profile is a
 * separate download that only happens when a visitor gets near it.
 */
const PROFILES: Profile[] = [
  { key: 'retro-roller', name: 'Retro Roller', personality: 'The original', accent: '#d9b24c', thumb: '/assets/home/profiles/retro-roller.webp', Banner: FeaturedProductBanner },
  { key: 'sunday-stripes', name: 'Sunday Stripes', personality: 'Coastal', accent: '#8fb0dc', thumb: '/assets/home/profiles/sunday-stripes.webp', Banner: lazyBanner(() => import('@/components/home/StripesBanner').then((m) => ({ default: m.StripesBanner }))) },
  { key: 'breakfast-roller', name: 'Breakfast Roller', personality: 'Early riser', accent: '#ec6a1e', thumb: '/assets/home/profiles/breakfast-roller.webp', Banner: lazyBanner(() => import('@/components/home/BreakfastBanner').then((m) => ({ default: m.BreakfastBanner }))) },
  { key: 'flagstick-fuel', name: 'Flagstick Fuel', personality: 'High energy', accent: '#f4c20d', thumb: '/assets/home/profiles/flagstick-fuel.webp', Banner: lazyBanner(() => import('@/components/home/FuelBanner').then((m) => ({ default: m.FuelBanner }))) },
  { key: 'birdie-machine', name: 'Birdie Machine', personality: 'Mystery solver', accent: '#2bb8c6', thumb: '/assets/home/profiles/birdie-machine.webp', Banner: lazyBanner(() => import('@/components/home/MysteryBanner').then((m) => ({ default: m.MysteryBanner }))) },
  { key: 'sunny-side-up', name: 'Sunny Side Up', personality: 'Short-order', accent: '#d7352b', thumb: '/assets/home/profiles/sunny-side-up.webp', Banner: lazyBanner(() => import('@/components/home/SunnyDinerBanner').then((m) => ({ default: m.SunnyDinerBanner }))) },
  { key: 'corduroy', name: 'The Corduroy', personality: 'Old money', accent: '#c9a45c', thumb: '/assets/home/profiles/corduroy.webp', Banner: lazyBanner(() => import('@/components/home/CorduroyBanner').then((m) => ({ default: m.CorduroyBanner }))) },
  { key: 'coin-collector', name: 'Coin Collector', personality: 'Gamer', accent: '#ffd23f', thumb: '/assets/home/profiles/coin-collector.webp', Banner: lazyBanner(() => import('@/components/home/CoinBanner').then((m) => ({ default: m.CoinBanner }))) },
  { key: 'doodle', name: 'The Doodle', personality: 'Creative', accent: '#8b8b86', thumb: '/assets/home/profiles/doodle.webp', Banner: lazyBanner(() => import('@/components/home/DoodleBanner').then((m) => ({ default: m.DoodleBanner }))) },
  { key: 'morning-dew', name: 'Morning Dew', personality: 'Dawn patrol', accent: '#9be22d', thumb: '/assets/home/profiles/morning-dew.webp', Banner: lazyBanner(() => import('@/components/home/DewBanner').then((m) => ({ default: m.DewBanner }))) },
]

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * Headcover Profiles (A/B test home-cover-carousel, arm b).
 * Every cover's spotlight in one swipeable lineup: a header that frames them as profiles, a row of
 * numbered profile tabs, and full-width slides. Swipe on touch, arrows or tabs anywhere. Slides
 * download only when near, animations pause off-screen, and each profile reached is tracked.
 */
export function CoverProfiles() {
  const trackRef = useRef<HTMLDivElement>(null)
  const slideRefs = useRef<Array<HTMLDivElement | null>>([])
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const viewed = useRef(new Set<string>())
  const [active, setActive] = useState(0)
  const [mounted, setMounted] = useState<Set<number>>(() => new Set([0, 1]))
  const [height, setHeight] = useState<number | undefined>(undefined)

  // Keep the current profile and its neighbours mounted (once mounted, a slide stays mounted).
  useEffect(() => {
    setMounted((prev) => {
      const next = new Set(prev)
      for (const i of [active - 1, active, active + 1]) if (i >= 0 && i < PROFILES.length) next.add(i)
      return next.size === prev.size ? prev : next
    })
    const profile = PROFILES[active]
    if (!viewed.current.has(profile.key)) {
      viewed.current.add(profile.key)
      pushEvent('profile_view', { profile: profile.key, profile_position: active + 1 })
    }
    tabRefs.current[active]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [active])

  // Ease the track to the current slide's height (the designs are not all the same height).
  useEffect(() => {
    const slide = slideRefs.current[active]
    if (!slide) return
    const measure = () => setHeight(slide.offsetHeight || undefined)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(slide)
    return () => observer.disconnect()
  }, [active, mounted])

  // Follow swipes: the current profile is whichever slide the track has snapped to.
  useEffect(() => {
    const track = trackRef.current
    if (!track) return
    let frame = 0
    const onScroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!track.clientWidth) return
        const index = Math.round(track.scrollLeft / track.clientWidth)
        setActive(Math.max(0, Math.min(PROFILES.length - 1, index)))
      })
    }
    track.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      track.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [])

  const goTo = useCallback((index: number) => {
    const next = Math.max(0, Math.min(PROFILES.length - 1, index))
    setActive(next)
    const track = trackRef.current
    if (!track) return
    const reduceMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    track.scrollTo?.({ left: next * track.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' })
  }, [])

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const next = active + (event.key === 'ArrowRight' ? 1 : -1)
    goTo(next)
    tabRefs.current[Math.max(0, Math.min(PROFILES.length - 1, next))]?.focus()
  }

  const current = PROFILES[active]

  return (
    <section
      className="relative bg-cream"
      aria-roledescription="carousel"
      aria-labelledby="home-profiles-heading"
    >
      <Container className="space-y-5 pt-section-y pb-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl space-y-2">
            <p className="font-body text-label font-semibold tracking-[0.3em] text-matte-black/60 uppercase">The lineup</p>
            <h2 id="home-profiles-heading" className="font-display text-page-title text-heritage-green">
              Headcover Profiles
            </h2>
            <p className="font-body text-lg text-matte-black/75">
              Every cover has a personality. Swipe to meet the whole lineup.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <p className="mr-1 font-body text-sm tabular-nums text-matte-black/70" aria-live="polite">
              <span className="font-semibold text-heritage-green">{pad(active + 1)}</span> / {pad(PROFILES.length)}
              <span className="sr-only">: {current.name}</span>
            </p>
            <ArrowButton direction="prev" disabled={active === 0} onClick={() => goTo(active - 1)} />
            <ArrowButton direction="next" disabled={active === PROFILES.length - 1} onClick={() => goTo(active + 1)} />
          </div>
        </div>

        {/* Profile tabs */}
        <div
          className="-mx-container-x flex snap-x gap-3 overflow-x-auto px-container-x pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="group"
          aria-label="Headcover profiles"
          onKeyDown={onTabKeyDown}
        >
          {PROFILES.map((profile, index) => {
            const isActive = index === active
            return (
              <button
                key={profile.key}
                ref={(el) => {
                  tabRefs.current[index] = el
                }}
                type="button"
                aria-current={isActive ? 'true' : undefined}
                onClick={() => goTo(index)}
                className={cn(
                  'group relative flex shrink-0 snap-start items-center gap-3 overflow-hidden border bg-white py-2 pr-4 pl-2 text-left transition-[border-color,box-shadow,transform] duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-heritage-green',
                  isActive
                    ? 'border-heritage-green shadow-[0_8px_20px_-12px_rgba(0,0,0,0.5)]'
                    : 'border-sand hover:-translate-y-0.5 hover:border-heritage-green/50',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn('absolute inset-x-0 bottom-0 h-1 transition-opacity duration-300', isActive ? 'opacity-100' : 'opacity-0')}
                  style={{ backgroundColor: profile.accent }}
                />
                <img
                  src={assetUrl(profile.thumb)}
                  alt=""
                  width={44}
                  height={44}
                  loading="lazy"
                  decoding="async"
                  className={cn('h-11 w-11 rounded-full object-cover ring-2 transition-[filter]', isActive ? 'ring-heritage-green' : 'ring-sand grayscale-[35%] group-hover:grayscale-0')}
                />
                <span className="leading-tight">
                  <span className="block font-body text-[0.65rem] font-semibold tracking-[0.2em] text-matte-black/55 uppercase">
                    No. {pad(index + 1)} · {profile.personality}
                  </span>
                  <span className={cn('block font-display text-lg', isActive ? 'text-heritage-green' : 'text-matte-black/80')}>
                    {profile.name}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </Container>

      {/* Slides */}
      <div
        ref={trackRef}
        className="flex snap-x snap-mandatory items-start overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] transition-[height] duration-500 ease-out motion-reduce:transition-none [&::-webkit-scrollbar]:hidden"
        style={{ height }}
      >
        {PROFILES.map((profile, index) => {
          const isActive = index === active
          const Banner = profile.Banner
          return (
            <div
              key={profile.key}
              ref={(el) => {
                slideRefs.current[index] = el
              }}
              role="group"
              aria-roledescription="slide"
              aria-label={`${index + 1} of ${PROFILES.length}: ${profile.name}`}
              aria-hidden={isActive ? undefined : true}
              inert={!isActive}
              data-profile={profile.key}
              className={cn(
                'w-full shrink-0 snap-start snap-always',
                // Off-screen slides stop animating.
                !isActive && '[&_*]:[animation-play-state:paused]',
              )}
            >
              {mounted.has(index) ? (
                <Suspense fallback={<SlidePlaceholder accent={profile.accent} />}>
                  <Banner />
                </Suspense>
              ) : (
                <SlidePlaceholder accent={profile.accent} />
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function SlidePlaceholder({ accent }: { accent: string }) {
  return (
    <div
      aria-hidden="true"
      className="h-[38rem] w-full animate-pulse lg:h-[44rem]"
      style={{ background: `linear-gradient(180deg, ${accent}22, ${accent}0d)` }}
    />
  )
}

function ArrowButton({
  direction,
  disabled,
  onClick,
}: {
  direction: 'prev' | 'next'
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={direction === 'prev' ? 'Previous headcover profile' : 'Next headcover profile'}
      className="inline-flex h-11 w-11 items-center justify-center border border-heritage-green text-heritage-green transition-colors hover:bg-heritage-green hover:text-white disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-heritage-green"
    >
      <span aria-hidden="true">{direction === 'prev' ? '←' : '→'}</span>
    </button>
  )
}

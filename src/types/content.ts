export interface NavLink {
  label: string
  href: string
}

/** Sitewide sale bar above the header, shown only between `startsAt` and `endsAt`. */
export interface PromoBannerContent {
  /** ISO time with offset, e.g. "2026-11-23T00:00:00-06:00". */
  startsAt: string
  /** First moment the bar is gone (exclusive). */
  endsAt: string
  eyebrow: string
  headline: string
  detail: string
  cta: { label: string; href: string }
}

/** Sitewide holiday look: tee-shot fireworks over the homepage hero, a party hat on the old man and confetti when his putt drops. */
export interface HolidayThemeContent {
  /** ISO time with offset, e.g. "2026-12-10T00:00:00-06:00". */
  startsAt: string
  /** First moment it's gone (exclusive). */
  endsAt: string
}

export interface SiteContent {
  promoBanner?: PromoBannerContent
  holidayTheme?: HolidayThemeContent
  brand: {
    name: string
    shortName: string
    tagline: string
    description: string
  }
  navigation: {
    primary: NavLink[]
    footerShop: NavLink[]
    footerCompany: NavLink[]
    footerSupport: NavLink[]
  }
  footer: {
    columns: {
      shop: string
      company: string
      support: string
    }
    contact?: {
      email: string
      phone: string
    }
    social?: {
      facebook?: string
      instagram?: string
      etsy?: string
    }
    copyright: string
  }
  buttons: Record<string, string>
}

export interface PageMeta {
  title: string
  description: string
}

export interface ContentLink {
  labelKey?: string
  label?: string
  href: string
}

export type ValueIcon = 'flag' | 'spool' | 'bag' | 'shield'

export interface HomeProductBlock {
  id: string
  title: string
  subtitle?: string
  filter: string
  shopAll: ContentLink
}

export interface HomeContent {
  meta: PageMeta
  hero: {
    headline: string
    subheadline: string
    cta: ContentLink
    video?: string
    poster?: string
    posterWebp?: string
    posterWebpSrcSet?: string
  }
  values: {
    items: Array<{ label: string; icon?: ValueIcon }>
  }
  /** Flagship-product banner: copy beside a spotlit cutout of the cover. */
  featured?: {
    title: string
    tagline?: string
    lines: string[]
    /** Putter fits (center-shafted, mallet), each with the colourways it comes in. */
    fits: Array<{
      label: string
      /** Which putters it fits, shown under the picker. */
      note?: string
      colorways: Array<{
        label: string
        /** CSS colour for the swatch button. */
        swatch: string
        href: string
        /** Square cutout of the cover on a transparent background (WebP). */
        image: string
      }>
    }>
    cta: ContentLink
  }
  /** Birdie Machine banner (A/B test home-mystery-banner, arm b). One fit only. */
  mystery?: {
    eyebrow?: string
    /** Small line above the headline ("The Case of the"). */
    kicker?: string
    title: string
    subtitle?: string
    lines: string[]
    /** Tab label on the case file. */
    caseNumber?: string
    /** Typed rows on the case file card. */
    evidence?: Array<{ label: string; value: string }>
    href: string
    /** Square photo of the cover on the warm-sand backdrop (WebP). */
    image: string
    cta: { label: string }
  }
  /** Corduroy banner (A/B test home-corduroy-banner, arm b). */
  corduroy?: {
    eyebrow?: string
    title: string
    subtitle?: string
    lines: string[]
    /** Rows in the club register: label, gold dotted leader, value. */
    register?: Array<{ label: string; value: string }>
    /** Putter fits, each linking to its own product. */
    fits: Array<{
      label: string
      note?: string
      href: string
      /** Square photo of the cover on the warm-sand backdrop (WebP), 1200px. */
      image: string
      /** Same photo at 720px for small screens. */
      imageSmall?: string
    }>
    /** Name engraved on the brass plaque under the frame. */
    plaque?: string
    cta: { label: string }
  }
  /** Morning Dew banner (A/B test home-dew-banner, arm b). One fit only. */
  dew?: {
    eyebrow?: string
    /** Headline, one entry per line; the last line glows citrus. */
    titleLines: string[]
    subtitle?: string
    lines: string[]
    /** Rows on the tee-sheet card. */
    teeSheet?: Array<{ label: string; value: string }>
    href: string
    /** Square photo of the cover on the warm-sand backdrop (WebP). */
    image: string
    cta: { label: string }
  }
  productBlocks: HomeProductBlock[]
  socials?: {
    eyebrow?: string
    title: string
  }
  mediaBreak?: {
    video: string
    poster?: string
    posterWebp?: string
    posterWebpSrcSet?: string
    caption?: string
  }
  reviews: {
    title: string
    items: ProductReview[]
  }
  story: {
    eyebrow?: string
    title: string
    lines: string[]
    cta: ContentLink
  }
  newsletter: {
    eyebrow?: string
    title: string
    description: string
    placeholder: string
    submitLabel: string
    submittingLabel: string
    successMessage: string
    errorMessage: string
    consent?: string
  }
}

export interface ShopSection {
  /** Matches `product.subcategory`, or `product.category` for towels and apparel. */
  id: string
  title: string
  subtitle?: string
  /** Short label overlaid on each product card in the section, e.g. "New!". */
  badge?: string
}

export interface ShopContent {
  meta: PageMeta
  header: {
    title: string
    subtitle: string
  }
  /** Paragraph under the header; links are written [label](/path). */
  intro?: string
  sections: ShopSection[]
  emptyState: {
    title: string
    description: string
  }
  _docs?: Record<string, string>
}

export interface ProductReview {
  author: string
  location?: string
  rating: number
  /** Empty string for star-only Etsy ratings with no written review. */
  text: string
  /** Listing title from Etsy when present (especially useful for star-only reviews). */
  listing?: string
  /** Shopify product handle when the review is tied to a specific product. */
  productHandle?: string
  /** Stable id for site-submitted reviews (and dedupe). */
  id?: string
  /** Where the review came from. */
  source?: 'etsy' | 'site'
  /** ISO timestamp for site-submitted reviews. */
  createdAt?: string
}

export interface ProductContent {
  meta: PageMeta
  loading: string
  notFound: {
    title: string
    description: string
  }
  featuresHeading: string
  dimensionsHeading?: string
  /** Size chip label for apparel, e.g. "Size". */
  sizeLabel?: string
  /** Shown when Add to cart is pressed before a size is picked. */
  sizeRequired?: string
  defaultFeatures: string[]
  story: {
    title: string
    description: string
  }
  reviews?: {
    heading: string
    empty: string
    /** Shown when this product has no reviews but sibling products do. */
    emptyWithSimilar: string
    leaveCta: string
    summary: {
      outOf: string
      countOne: string
      countMany: string
      histogramLabel: string
    }
    form: {
      title: string
      nameLabel: string
      namePlaceholder: string
      locationLabel: string
      locationPlaceholder: string
      ratingLabel: string
      reviewLabel: string
      reviewPlaceholder: string
      submitLabel: string
      cancelLabel: string
      success: string
      error: string
      submitError: string
    }
    similar?: {
      heading: string
      headcovers: string
      towels: string
    }
    items: ProductReview[]
  }
}

export interface AboutContent {
  meta: PageMeta
  hero: {
    /** The page's H1 ("About Sunday Rolls Golf"); `title` then shows as the large tagline. */
    heading?: string
    title: string
    eyebrow?: string
    lines: string[]
  }
  values: {
    title?: string
    items: Array<{ label: string; description?: string }>
  }
  team?: {
    title: string
    subtitle?: string
    labels: {
      hometown: string
      handicap: string
      favoriteCourse: string
    }
    members: TeamMember[]
  }
}

export interface TeamMember {
  name: string
  role: string
  hometown: string
  handicap: string
  favoriteCourse: string
  image: string
}

export interface ContactContent {
  meta: PageMeta
  header: {
    title: string
    /** Short brand paragraph under the subtitle. */
    intro?: string
    subtitle: string
  }
  form: {
    name: { label: string; placeholder: string }
    email: { label: string; placeholder: string }
    subject: { label: string; placeholder: string }
    message: { label: string; placeholder: string }
    submitLabelKey: string
    submittingLabel?: string
    successMessage?: string
    errorMessage?: string
  }
  sidebar: {
    title: string
    email: { label: string; value: string }
    phone: { label: string; value: string }
  }
  returnPolicy?: {
    id: string
    title: string
    shipToLabel: string
    address: string
    body: string[]
  }
}

export interface CartContent {
  meta: PageMeta
  header: {
    title: string
    continueShoppingKey: string
    continueShoppingHref: string
  }
  summary: {
    subtotalLabel: string
    discountLabel: string
    totalLabel: string
    checkoutLabelKey: string
  }
  freeShipping: {
    threshold: number
    progressLabel: string
    remainingLabel: string
    unlockedLabel: string
    barLabel: string
  }
  towelUpsell: {
    minTotal: number
    maxTotal: number
    preferredHandle: string
    eyebrow: string
    title: string
    description: string
    colorLabel: string
    ctaLabel: string
    addingLabel: string
  }
  /** Add-on card for apparel, shown while no shirt is in the cart and the total is in [minTotal, maxTotal). */
  apparelUpsell?: {
    minTotal: number
    maxTotal: number
    eyebrow: string
    title: string
    description: string
    sizeLabel: string
    sizeRequired: string
    ctaLabel: string
    addingLabel: string
  }
  lineActions: {
    quantityLabel: string
    removeLabel: string
    decreaseLabel: string
    increaseLabel: string
  }
  status: {
    loading: string
    updating: string
    adding: string
    removing: string
    unavailable: string
  }
  emptyState: {
    title: string
    description: string
    cta: ContentLink
  }
}

export interface NotFoundContent {
  meta: PageMeta
  title: string
  code: string
  description: string
  cta: ContentLink
}

/**
 * Optional `experiments` block in a page JSON: experiment key → arm → partial content that
 * deep-merges over the page for visitors in that arm. Stripped by `usePageContent`.
 */
export type PageExperiments = Record<string, Record<string, Record<string, unknown>>>

export type PageContentMap = {
  home: HomeContent
  shop: ShopContent
  product: ProductContent
  about: AboutContent
  contact: ContactContent
  cart: CartContent
  'not-found': NotFoundContent
}

export type PageKey = keyof PageContentMap

import { collectionPath, getCollectionForSection } from '@/lib/collections'
import { getCatalogProducts } from '@/lib/product-catalog'
import type { HeadcoverSubcategory, ProductFeature } from '@/lib/shopify'

/** The three putter types we make covers for, in the order shoppers see them. */
export const PUTTER_FITS: { subcategory: HeadcoverSubcategory; label: string; detail: string }[] = [
  {
    subcategory: 'center-shafted',
    label: 'L.A.B. DF3',
    detail: 'Fits the L.A.B. DF3, DF3i, VZN.1i and other center-shafted mallets.',
  },
  {
    subcategory: 'mallet',
    label: 'TaylorMade Spider',
    detail: 'Fits the TaylorMade Spider and other heel-shafted mallets.',
  },
  {
    subcategory: 'oz-mezz',
    label: 'L.A.B. Oz.1 / Mezz.1',
    detail: 'Fits the L.A.B. Oz.1, Oz.1i and Mezz.1 center-shaft models. Also fits the Scotty Cameron Phantom 5 OC.',
  },
]

export interface PutterFitOption {
  subcategory: HeadcoverSubcategory
  label: string
  detail: string
  /** Where tapping this option goes. Undefined for the current product's own type. */
  href?: string
  current: boolean
  /** True when href is the same design made for that putter, not the collection page. */
  sameDesign: boolean
}

/**
 * "Retro Roller - Grey", "Mallet - Retro Roller Grey" and
 * "Sunday Stripes - Oz.1/1i/Mezz.1" name the same design for different putters:
 * drop the putter prefix or suffix and the punctuation so they compare equal.
 */
export function designKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/^(mallet|oz)\s*-\s*/, '')
    .replace(/\s*-\s*oz[^-]*$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * One option per putter type for a headcover: the current one, the same design
 * for another putter when we make it, otherwise that putter's collection page.
 * Empty for products that aren't headcovers.
 */
export function putterFitOptions(product: {
  title: string
  handle: string
  subcategory?: HeadcoverSubcategory
}): PutterFitOption[] {
  if (!product.subcategory) return []
  const key = designKey(product.title)
  const published = getCatalogProducts().filter((entry) => entry.status === 'Published')

  return PUTTER_FITS.map((fit) => {
    if (fit.subcategory === product.subcategory) {
      return { ...fit, current: true, sameDesign: true }
    }
    const sibling = published.find(
      (entry) =>
        entry.subcategory === fit.subcategory &&
        entry.handle !== product.handle &&
        designKey(entry.title) === key,
    )
    if (sibling) {
      return { ...fit, href: `/products/${sibling.handle}`, current: false, sameDesign: true }
    }
    const collection = getCollectionForSection(fit.subcategory)
    return {
      ...fit,
      href: collection ? collectionPath(collection.slug) : undefined,
      current: false,
      sameDesign: false,
    }
  })
}

/**
 * Shopify descriptions often repeat the Key Features and Dimensions that the
 * page already lists. Keep only the lead-in so phone shoppers reach the buy
 * button sooner.
 */
export function leadDescription(description: string, keyFeatures?: ProductFeature[]): string {
  const markers = [...(keyFeatures ?? []).map((feature) => `${feature.label}:`), 'Dimensions:']
  let cut = description.length
  for (const marker of markers) {
    const index = description.indexOf(marker)
    if (index > 0 && index < cut) cut = index
  }
  return description.slice(0, cut).trim()
}

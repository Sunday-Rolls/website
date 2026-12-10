import { describe, expect, it } from 'vitest'
import { productSeoTitle } from '@/lib/product-seo.mjs'

describe('productSeoTitle', () => {
  it('names the fit people search for', () => {
    expect(productSeoTitle({ title: 'Coin Collector', category: 'headcovers', subcategory: 'oz-mezz' })).toBe(
      'Coin Collector — L.A.B. Oz & Mezz Putter Cover | Sunday Rolls Golf',
    )
    expect(productSeoTitle({ title: 'Retro Roller - Grey', category: 'headcovers', subcategory: 'center-shafted' })).toBe(
      'Retro Roller Grey — L.A.B. DF3 Putter Cover | Sunday Rolls Golf',
    )
    expect(productSeoTitle({ title: 'Mallet - The Corduroy', category: 'headcovers', subcategory: 'mallet' })).toBe(
      'The Corduroy — Spider Mallet Putter Cover | Sunday Rolls Golf',
    )
  })

  it('reads naturally for towels', () => {
    expect(productSeoTitle({ title: 'Golf Towel - Green Stripe', category: 'towels' })).toBe(
      'Green Stripe Waffle Golf Towel | Sunday Rolls Golf',
    )
  })
})

describe('productMetaDescription', () => {
  it('differs for color versions that share copy', async () => {
    const { productMetaDescription } = await import('@/lib/product-seo.mjs')
    const description = 'The Retro Roller brings nostalgic gaming energy straight to the course.'
    const grey = productMetaDescription({ title: 'Retro Roller - Grey', category: 'headcovers', subcategory: 'center-shafted', description })
    const purple = productMetaDescription({ title: 'Retro Roller - Purple', category: 'headcovers', subcategory: 'center-shafted', description })
    expect(grey).toBe('Retro Roller Grey L.A.B. DF3 Putter Cover by Sunday Rolls Golf. ' + description)
    expect(purple).not.toBe(grey)
  })

  it('stays under 160 characters', async () => {
    const { productMetaDescription } = await import('@/lib/product-seo.mjs')
    const description = 'word '.repeat(80)
    expect(productMetaDescription({ title: 'Morning Dew', category: 'headcovers', subcategory: 'center-shafted', description }).length).toBeLessThanOrEqual(158)
  })
})

describe('content helpers', () => {
  it('prefers a hand-written title and meta description', async () => {
    const { productSeoTitle, productMetaDescription } = await import('@/lib/product-seo.mjs')
    const towel = { title: 'Golf Towel - Solid Black', category: 'towels', seoTitle: 'Black Golf Towel | Sunday Rolls Golf', metaDescription: 'A black golf towel.' }
    expect(productSeoTitle(towel)).toBe('Black Golf Towel | Sunday Rolls Golf')
    expect(productMetaDescription(towel)).toBe('A black golf towel.')
  })

  it('splits and strips [label](/path) links', async () => {
    const { splitInlineLinks, stripInlineLinks } = await import('@/lib/product-seo.mjs')
    expect(splitInlineLinks('See [the shop](/shop) now')).toEqual([
      { text: 'See ' },
      { text: 'the shop', href: '/shop' },
      { text: ' now' },
    ])
    expect(stripInlineLinks('See [the shop](/shop) now')).toBe('See the shop now')
  })

  it('builds a BreadcrumbList', async () => {
    const { breadcrumbJsonLd } = await import('@/lib/product-seo.mjs')
    const data = breadcrumbJsonLd([['Home', 'https://x/'], ['Shop', 'https://x/shop/']])
    expect(data['@type']).toBe('BreadcrumbList')
    expect(data.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://x/' },
      { '@type': 'ListItem', position: 2, name: 'Shop', item: 'https://x/shop/' },
    ])
  })
})

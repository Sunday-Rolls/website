import { describe, expect, it } from 'vitest'
import { shopifyInventory } from './inventory.js'
import { pageForViews, resolveSku, skuCatalog } from './product-groups.js'
import { buildProductsView } from './views.js'
import type { Order } from './types.js'

const catalog = skuCatalog(
  shopifyInventory([
    { sku: 'SR-RETRO-DF3-GRY', productTitle: 'Retro Roller', variantTitle: 'Grey', quantity: 5, active: true },
    { sku: 'SR-RETRO-MAL-GRY', productTitle: 'Mallet - Retro Roller', variantTitle: 'Grey', quantity: 3, active: true },
    { sku: 'SR-DOODLE-DF3', productTitle: 'The Doodle', variantTitle: 'Default Title', quantity: 2, active: true },
  ]),
)

const order = (channel: Order['channel'], source: Order['source'], lines: Array<[string, string | null, number]>, id: string): Order => ({
  id,
  externalId: `${channel}:${id}`,
  channel,
  source,
  orderedAt: '2026-11-10T15:00:00.000Z',
  revenue: lines.reduce((s, l) => s + l[2], 0),
  fees: 0,
  shippingCost: 0,
  marketingCost: 0,
  state: null,
  customerEmail: null,
  isReturning: false,
  trafficSource: null,
  lines: lines.map(([productName, productSku, lineRevenue]) => ({ productName, productSku, category: 'Headcover', quantity: 1, unitPrice: lineRevenue, lineRevenue })),
})

describe('Products grouped by SKU', () => {
  it('resolves a SKU from the line, then from the website name', () => {
    expect(resolveSku({ productName: 'anything', productSku: 'SR-DOODLE-DF3' }, catalog)).toBe('SR-DOODLE-DF3')
    expect(resolveSku({ productName: 'Mallet - Retro Roller Grey', productSku: null }, catalog)).toBe('SR-RETRO-MAL-GRY')
    expect(resolveSku({ productName: 'Mallet – Retro Roller - Grey', productSku: 'SQ6617356' }, catalog)).toBe('SR-RETRO-MAL-GRY')
    expect(resolveSku({ productName: 'Mystery cover', productSku: 'OLD-1' }, catalog)).toBe('OLD-1')
    expect(resolveSku({ productName: 'Mystery cover', productSku: null }, catalog)).toBeNull()
  })

  it('merges different channel titles into one row named like the website', () => {
    const orders = [
      order('etsy', 'etsy', [['LAB DF3 Putter Cover – Center Shaft Mallet Headcover | Retro Gaming, Grey', 'SR-RETRO-DF3-GRY', 80]], 'a'),
      order('ebay', 'ebay', [['Putter Cover for LAB DF3 DF3i Center Shaft Mallet Headcover Retro Gamer Gray', 'SR-RETRO-DF3-GRY', 80]], 'b'),
      order('shopify', 'shopify', [['Retro Roller - Grey', null, 80]], 'c'),
      order('squarespace', 'manual', [['Retro Roller - Grey', 'SQ6360452', 80]], 'd'),
      order('shopify', 'shopify', [['Mystery cover', null, 50]], 'e'),
    ]
    const view = buildProductsView({
      range: { start: '2026-11-01', end: '2026-11-30' } as never,
      orders,
      productViews: [],
      catalog,
    })
    const retro = view.products.find((p) => p.sku === 'SR-RETRO-DF3-GRY')
    expect(retro).toMatchObject({ name: 'Retro Roller - Grey', units: 4, revenue: 320, orders: 4 })
    expect(view.products.find((p) => p.name === 'Mystery cover')).toMatchObject({ sku: null, units: 1 })
    expect(view.products.filter((p) => p.units > 0)).toHaveLength(2)
  })
})

describe('old product names', () => {
  const full = skuCatalog({
    skuNames: {
      'SR-RETRO-DF3-GRY': 'Retro Roller - Grey',
      'SR-RETRO-DF3-PUR': 'Retro Roller - Purple',
      'SR-RETRO-DF3-YEL': 'Retro Roller - Yellow',
      'SR-RETRO-MAL-GRY': 'Mallet - Retro Roller - Grey',
      'SR-RETRO-MAL-WHT': 'Mallet - Retro Roller - White',
      'SR-STRIPES-DF3': 'Sunday Stripes',
      'SR-STRIPES-MAL': 'Mallet - Sunday Stripes',
      'SR-BIRDIE-DF3': 'The Birdie Machine',
      'SR-TOWEL-GRN': 'Golf Towel - Green Stripe',
      'SR-TOWEL-BLK': 'Golf Towel - Solid Black',
    },
  })
  const cases: Array<[string, string | null]> = [
    ['Retro Roller', 'SR-RETRO-DF3-GRY'],
    ['Pre-Order: Retro Roller', 'SR-RETRO-DF3-GRY'],
    ['Retro Roller - Grey (L.A.B. DF3)', 'SR-RETRO-DF3-GRY'],
    ['Retro Roller - Purple', 'SR-RETRO-DF3-PUR'],
    ['Retro Roller - Yellow (L.A.B. DF3)', 'SR-RETRO-DF3-YEL'],
    ['PRE ORDER - Mallet Retro Roller', 'SR-RETRO-MAL-GRY'],
    ['Mallet Retro Roller - Grey (TaylorMade Spider)', 'SR-RETRO-MAL-GRY'],
    ['Mallet Retro Roller - White (TaylorMade Spider)', 'SR-RETRO-MAL-WHT'],
    ['Center-Shafted Mallet Golf Putter Headcover. L.A.B. Putter Headcover - DF3. Compatible w/ Spider ZT. Vintage Gameboy.', 'SR-RETRO-DF3-GRY'],
    ['Retro Gaming Golf Putter Cover - Center Shaft L.A.B. Mallet Headcover, Magnetic Closure', 'SR-RETRO-DF3-GRY'],
    ['Mallet Putter Headcover. Heel Shaft - Golf Putter cover. Vintage Gameboy', 'SR-RETRO-MAL-GRY'],
    ['White Retro Gaming Heel Shaft Putter Cover | Magnetic', 'SR-RETRO-MAL-WHT'],
    ['LAB DF3 Putter Headcover, Center-Shafted Mallet Putter Headcover, Retro Roller', 'SR-RETRO-DF3-GRY'],
    ['Sunday Stripes (L.A.B. DF3)', 'SR-STRIPES-DF3'],
    ['PRE ORDER - Sunday Stripes', 'SR-STRIPES-DF3'],
    ['Mallet Sunday Stripes (TaylorMade Spider)', 'SR-STRIPES-MAL'],
    ['Pre-Order - The Birdie Machine', 'SR-BIRDIE-DF3'],
    ['SR - Striped Golf Towel - Green Stripe', 'SR-TOWEL-GRN'],
    ['SR - Solid Golf Towel - Black', 'SR-TOWEL-BLK'],
    ['T-Shirt', null],
  ]
  it.each(cases)('%s → %s', (name, sku) => {
    expect(resolveSku({ productName: name, productSku: null }, full)).toBe(sku)
  })
})

describe('old marketplace titles by design', () => {
  const live = skuCatalog({
    skuNames: {
      'SR-CORD-DF3': 'The Corduroy',
      'SR-CORD-MAL': 'Mallet - The Corduroy',
      'SR-STRIPES-DF3': 'Sunday Stripes',
      'SR-STRIPES-MAL': 'Mallet - Sunday Stripes',
      'SR-BIRDIE-DF3': 'The Birdie Machine',
      'SR-DEW-DF3': 'Morning Dew',
      'SR-TOWEL-BLUSTR': 'Golf Towel - Blue Stripe',
    },
  })
  const cases: Array<[string, string | null]> = [
    ['Corduroy LAB DF3 Putter Headcover, Center-Shaft Mallet Headcover', 'SR-CORD-DF3'],
    ['Corduroy Mallet Putter Headcover, Heel-Shaft - Golf Putter Cover', 'SR-CORD-MAL'],
    ['Seersucker Mallet Putter Headcover, Heel-Shaft - Golf Putter Cover', 'SR-STRIPES-MAL'],
    ['Gift for Him | Blue Stripe Center Shaft Mallet Headcover', 'SR-STRIPES-MAL'],
    ['LAB DF3 Putter Headcover, Center-Shafted Mallet Putter Headcover, Birdie Machine', 'SR-BIRDIE-DF3'],
    ['Morning Dew Mallet Putter Headcover, LAB DF3 Center Shaft', 'SR-DEW-DF3'],
    ['Golf Towel - Blue Stripe', 'SR-TOWEL-BLUSTR'],
    ['Striped Golf Towel, 16x24, Blue', null],
    ['The Tee', null],
  ]
  it.each(cases)('%s → %s', (name, sku) => {
    expect(resolveSku({ productName: name, productSku: null }, live)).toBe(sku)
  })
})

describe('page views join by URL', () => {
  const range = { start: '2026-12-01', end: '2026-12-31' } as never
  const stock = (sku: string, handle: string, productTitle: string, variantTitle = 'Default Title', active = true) => ({
    sku, handle, productTitle, variantTitle, quantity: 5, active,
  })
  const site = skuCatalog(
    shopifyInventory([
      stock('SR-STRIPES-DF3', 'sunday-stripes', 'Sunday Stripes'),
      stock('SR-STRIPES-OZ', 'oz-sunday-stripes', 'Sunday Stripes - Oz.1/1i/Mezz.1'),
      stock('SR-TEE-BLK-L', 'sr-tee-black', 'The SR Tee - Black', 'L'),
      stock('SR-TEE-BLK-XL', 'sr-tee-black', 'The SR Tee - Black', 'XL'),
    ]),
  )
  const sale = (lines: Array<[string, string | null, number]>, id: string) => ({
    ...order('shopify', 'shopify', lines, id),
    orderedAt: '2026-12-09T15:00:00.000Z',
  })
  const viewed = (productName: string, views: number) => ({ date: '2026-12-09', productName, category: 'Product page', views })

  it('keeps a product renamed in Shopify on one row', () => {
    const view = buildProductsView({
      range,
      orders: [
        sale([['L.A.B. OZ.1i & Mezz.1 Putter Headcover - Sunday Stripes', 'SR-STRIPES-OZ', 80]], 'a'),
        sale([['Sunday Stripes - Oz.1/1i/Mezz.1', 'SR-STRIPES-OZ', 80]], 'b'),
      ],
      productViews: [viewed('Oz Sunday Stripes', 40), viewed('Sunday Stripes', 9)],
      catalog: site,
    })
    expect(view.products.map((p) => [p.name, p.sku, p.units, p.views])).toEqual([
      ['Sunday Stripes - Oz.1/1i/Mezz.1', 'SR-STRIPES-OZ', 2, 40],
      ['Sunday Stripes', 'SR-STRIPES-DF3', 0, 9],
    ])
  })

  it('shows sizes that share a page as one row, counting an order with both sizes once', () => {
    const view = buildProductsView({
      range,
      orders: [
        sale([['The SR Tee - Black', 'SR-TEE-BLK-L', 30], ['The SR Tee - Black', 'SR-TEE-BLK-XL', 30]], 'a'),
        sale([['The SR Tee - Black', 'SR-TEE-BLK-XL', 30]], 'b'),
      ],
      productViews: [viewed('Sr Tee Black', 50)],
      catalog: site,
    })
    expect(view.products).toHaveLength(1)
    expect(view.products[0]).toMatchObject({
      name: 'The SR Tee - Black', sku: 'SR-TEE-BLK-L, SR-TEE-BLK-XL', units: 3, revenue: 90, orders: 2, views: 50, viewToOrderRate: 4,
    })
  })

  it('places old Squarespace slugs on the page they redirect to', () => {
    const c = skuCatalog(
      shopifyInventory([
        stock('SR-BIRDIE-DF3', 'the-birdie-machine', 'The Birdie Machine'),
        stock('SR-STRIPES-MAL', 'mallet-sunday-stripes', 'Mallet - Sunday Stripes'),
        stock('SR-TOWEL-BLUSTR', 'golf-towel-blue-stripe', 'Golf Towel - Blue Stripe'),
        stock('SR-TOWEL-BLU', 'golf-towel-solid-blue', 'Golf Towel - Solid Blue'),
        stock('SR-TEE-BLK-L', 'sr-tee-black', 'The SR Tee - Black', 'L'),
      ]),
    )
    const handle = (name: string) => pageForViews(name, c)?.handle ?? null
    expect(handle('Birdie Machine')).toBe('the-birdie-machine')
    expect(handle('Sunday Stripes Mallet')).toBe('mallet-sunday-stripes')
    expect(handle('Golf Towel Striped Blue')).toBe('golf-towel-blue-stripe')
    expect(handle('Golf Towel Solid Blue')).toBe('golf-towel-solid-blue')
    expect(handle('The Tee')).toBe('sr-tee-black')
    expect(handle('Oz And Mezz Putter Cover')).toBeNull()
  })

  it('still works with stock saved before pages were recorded', () => {
    const old = skuCatalog({ skuNames: { 'SR-STRIPES-DF3': 'Sunday Stripes' } })
    const view = buildProductsView({ range, orders: [], productViews: [viewed('Sunday Stripes', 9)], catalog: old })
    expect(view.products).toMatchObject([{ sku: 'SR-STRIPES-DF3', views: 9 }])
  })
})

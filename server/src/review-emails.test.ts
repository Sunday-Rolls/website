import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import {
  buildOutgoing,
  createMemoryReviewEmailStore,
  createReviewEmailService,
  planReviewEmails,
  renderReviewEmail,
  reviewLink,
  skipReason,
  toDeliveredOrder,
  unsubscribeUrl,
  verifyUnsubscribe,
  type DeliveredOrder,
  type OutgoingEmail,
  type ReviewEmailConfig,
} from './review-emails.js'

const NOW = Date.parse('2026-12-14T15:00:00Z')
const day = 86_400_000

const config: ReviewEmailConfig = {
  delayDays: 3,
  startAt: '2026-11-01T00:00:00Z',
  dailyLimit: 40,
  minDaysBetweenPerAddress: 7,
  from: 'Sunday Rolls Golf <hello@sundayrollsgolf.com>',
  replyTo: 'hello@sundayrollsgolf.com',
  siteOrigin: 'https://www.sundayrollsgolf.com',
  apiOrigin: 'https://api.example.com',
  secret: 'test-secret',
  intervalMs: 3_600_000,
}

let seq = 0
function order(over: Partial<DeliveredOrder> = {}): DeliveredOrder {
  seq += 1
  return {
    id: `gid://shopify/Order/${seq}`,
    name: `#${1000 + seq}`,
    email: `buyer${seq}@example.com`,
    firstName: 'Pat',
    createdAt: '2026-12-01T12:00:00Z',
    sourceName: 'channel:21037214',
    test: false,
    cancelled: false,
    financialStatus: 'PAID',
    tags: [],
    deliveredAt: new Date(NOW - 4 * day).toISOString(),
    products: [{ handle: 'retro-roller-grey', title: 'Retro Roller - Grey', imageUrl: 'https://cdn.shopify.com/x.png' }],
    ...over,
  }
}

function plan(orders: DeliveredOrder[], extra: Partial<Parameters<typeof planReviewEmails>[0]> = {}) {
  return planReviewEmails({
    orders,
    records: new Map(),
    optedOut: new Set(),
    recentlyEmailed: new Set(),
    sentLast24h: 0,
    config,
    now: NOW,
    ...extra,
  })
}

describe('toDeliveredOrder', () => {
  const node = {
    id: 'gid://shopify/Order/1',
    name: '#1157',
    email: ' Susan@Example.com ',
    createdAt: '2026-12-01T18:22:37Z',
    test: false,
    sourceName: 'channel:21037214',
    cancelledAt: null,
    displayFinancialStatus: 'PAID',
    tags: [],
    customer: { firstName: 'Susan' },
    shippingAddress: { firstName: 'Mitchell' },
    fulfillments: [
      { status: 'SUCCESS', deliveredAt: '2026-12-04T20:25:21Z' },
      { status: 'SUCCESS', deliveredAt: '2026-12-06T10:00:00Z' },
      { status: 'CANCELLED', deliveredAt: null },
    ],
    lineItems: {
      nodes: [
        { title: 'A', product: { handle: 'mallet-sunday-stripes', title: 'Mallet - Sunday Stripes', featuredMedia: { preview: { image: { url: 'https://cdn/a.png' } } } } },
        { title: 'A again', product: { handle: 'mallet-sunday-stripes', title: 'Mallet - Sunday Stripes', featuredMedia: null } },
        { title: 'Gift card', product: null },
      ],
    },
  }

  it('uses the latest delivery, the buyer’s first name and one entry per product', () => {
    const o = toDeliveredOrder(node)
    expect(o.deliveredAt).toBe('2026-12-06T10:00:00Z')
    expect(o.firstName).toBe('Susan')
    expect(o.email).toBe('Susan@Example.com')
    expect(o.products).toEqual([{ handle: 'mallet-sunday-stripes', title: 'Mallet - Sunday Stripes', imageUrl: 'https://cdn/a.png' }])
  })

  it('is not delivered until every shipment is', () => {
    const o = toDeliveredOrder({
      ...node,
      fulfillments: [
        { status: 'SUCCESS', deliveredAt: '2026-12-04T20:25:21Z' },
        { status: 'SUCCESS', deliveredAt: null },
      ],
    })
    expect(o.deliveredAt).toBeNull()
  })
})

describe('skipReason', () => {
  const none = new Set<string>()
  it.each([
    ['tiktok', order({ sourceName: 'tiktok' })],
    ['tiktok', order({ email: 'v4bh2@scs.tiktokw.us' })],
    ['test', order({ test: true })],
    ['test', order({ tags: ['analytics-test'] })],
    ['cancelled', order({ cancelled: true })],
    ['refunded', order({ financialStatus: 'REFUNDED' })],
    ['no-email', order({ email: null })],
    ['no-products', order({ products: [] })],
    ['before-start', order({ createdAt: '2026-10-20T00:00:00Z' })],
    ['not-delivered', order({ deliveredAt: null })],
  ] as const)('%s', (reason, o) => {
    expect(skipReason(o, config.startAt, none)).toBe(reason)
  })

  it('skips people who unsubscribed, whatever the case of their address', () => {
    expect(skipReason(order({ email: 'Pat@Example.com' }), config.startAt, new Set(['pat@example.com']))).toBe('unsubscribed')
  })

  it('still emails partly refunded orders', () => {
    expect(skipReason(order({ financialStatus: 'PARTIALLY_REFUNDED' }), config.startAt, new Set())).toBeNull()
  })
})

describe('planReviewEmails', () => {
  it('waits the full delay after delivery', () => {
    const early = order({ deliveredAt: new Date(NOW - 2 * day).toISOString() })
    const ready = order({ deliveredAt: new Date(NOW - 3 * day - 1000).toISOString() })
    const p = plan([early, ready])
    expect(p.due.map((g) => g.orders[0].name)).toEqual([ready.name])
    expect(p.upcoming).toEqual([{ name: early.name, email: early.email, sendAfter: new Date(NOW + day).toISOString() }])
  })

  it('never emails an order twice, but retries a failed send', () => {
    const sent = order()
    const failed = order()
    const gaveUp = order()
    const p = plan([sent, failed, gaveUp], {
      records: new Map([
        [sent.id, { orderId: sent.id, status: 'sent', attempts: 1 }],
        [failed.id, { orderId: failed.id, status: 'failed', attempts: 1 }],
        [gaveUp.id, { orderId: gaveUp.id, status: 'failed', attempts: 3 }],
      ]),
    })
    expect(p.due.map((g) => g.orders[0].id)).toEqual([failed.id])
    expect(p.alreadySent).toBe(2)
  })

  it('puts orders from the same person in one email', () => {
    const a = order({ email: 'tim@example.com', products: [{ handle: 'a', title: 'A', imageUrl: null }] })
    const b = order({ email: 'Tim@Example.com', products: [{ handle: 'b', title: 'B', imageUrl: null }, { handle: 'a', title: 'A', imageUrl: null }] })
    const p = plan([a, b])
    expect(p.due).toHaveLength(1)
    expect(p.due[0].orders.map((o) => o.name)).toEqual([a.name, b.name])
    expect(p.due[0].products.map((x) => x.handle)).toEqual(['a', 'b'])
  })

  it('holds back an address that was emailed recently', () => {
    const o = order({ email: 'tim@example.com' })
    const p = plan([o], { recentlyEmailed: new Set(['tim@example.com']) })
    expect(p.due).toHaveLength(0)
    expect(p.waiting).toBe(1)
  })

  it('sends the newest deliveries first and stops at the daily limit', () => {
    const orders = Array.from({ length: 5 }, (_, i) => order({ deliveredAt: new Date(NOW - (10 + i) * day).toISOString() }))
    const p = plan(orders, { sentLast24h: 37 })
    expect(p.due.map((g) => g.orders[0].name)).toEqual([orders[0].name, orders[1].name, orders[2].name])
    expect(p.waiting).toBe(2)
  })

  it('counts what it skips, except orders still on their way', () => {
    const p = plan([order({ sourceName: 'tiktok' }), order({ cancelled: true }), order({ deliveredAt: null })])
    expect(p.skipped).toEqual({ tiktok: 1, cancelled: 1 })
  })
})

describe('unsubscribe links', () => {
  it('round-trips the address and rejects tampering', () => {
    const url = new URL(unsubscribeUrl(config, 'Pat@Example.com'))
    expect(url.origin + url.pathname).toBe('https://api.example.com/review-emails/unsubscribe')
    const e = url.searchParams.get('e')!
    const t = url.searchParams.get('t')!
    expect(verifyUnsubscribe(config.secret, e, t)).toBe('pat@example.com')
    expect(verifyUnsubscribe('other-secret', e, t)).toBeNull()
    expect(verifyUnsubscribe(config.secret, Buffer.from('someone@else.com').toString('base64url'), t)).toBeNull()
    expect(verifyUnsubscribe(config.secret, e, undefined)).toBeNull()
  })
})

describe('renderReviewEmail', () => {
  it('names the product and links to its review form', () => {
    const email = renderReviewEmail({
      firstName: 'Susan',
      products: [{ handle: 'mallet-sunday-stripes', title: 'Mallet - Sunday Stripes', imageUrl: 'https://cdn/a.png' }],
      siteOrigin: config.siteOrigin,
      unsubscribeUrl: 'https://api.example.com/u',
    })
    expect(email.subject).toBe("How's the Mallet - Sunday Stripes?")
    expect(email.html).toContain('Hi Susan,')
    const link = reviewLink(config.siteOrigin, 'mallet-sunday-stripes')
    expect(link).toMatch(/^https:\/\/www\.sundayrollsgolf\.com\/products\/mallet-sunday-stripes\?review=1&utm_source=review_email/)
    expect(email.html).toContain(link.replaceAll('&', '&amp;'))
    expect(email.text).toContain(link)
    expect(email.html).toContain('https://api.example.com/u')
  })

  it('escapes names and uses a general subject for several products', () => {
    const email = renderReviewEmail({
      firstName: '<b>Al</b>',
      products: [
        { handle: 'a', title: 'A', imageUrl: null },
        { handle: 'b', title: 'B', imageUrl: null },
      ],
      siteOrigin: config.siteOrigin,
      unsubscribeUrl: 'https://api.example.com/u',
    })
    expect(email.subject).toBe("How's your Sunday Rolls order?")
    expect(email.html).not.toContain('<b>Al</b>')
    expect(email.html).toContain('&lt;b&gt;Al&lt;/b&gt;')
  })

  it('sends from hello@ with one-click unsubscribe headers', () => {
    const out = buildOutgoing(config, { email: 'pat@example.com', firstName: null, products: [{ handle: 'a', title: 'A', imageUrl: null }] })
    expect(out.from).toBe('Sunday Rolls Golf <hello@sundayrollsgolf.com>')
    expect(out.replyTo).toBe('hello@sundayrollsgolf.com')
    expect(out.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(out.headers?.['List-Unsubscribe']).toContain('/review-emails/unsubscribe?e=')
  })
})

function service(orders: DeliveredOrder[], send = vi.fn<(e: OutgoingEmail) => Promise<void>>().mockResolvedValue(undefined)) {
  const store = createMemoryReviewEmailStore()
  const svc = createReviewEmailService({ store, config, fetchOrders: async () => orders, send, now: () => NOW })
  return { store, svc, send }
}

describe('review email service', () => {
  it('sends nothing until it is turned on', async () => {
    const { svc, send } = service([order()])
    const result = await svc.run()
    expect(result.ran).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('sends each order once', async () => {
    const o = order({ email: 'pat@example.com' })
    const { store, svc, send } = service([o])
    await store.setEnabled(true, 'sam@example.com')
    expect((await svc.run()).sent).toBe(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][0].to).toBe('pat@example.com')
    expect((await svc.run()).sent).toBe(0)
    expect(send).toHaveBeenCalledTimes(1)
    expect(store.rows.get(o.id)?.status).toBe('sent')
  })

  it('records a failed send and tries again next run', async () => {
    const o = order()
    const send = vi.fn<(e: OutgoingEmail) => Promise<void>>().mockRejectedValueOnce(new Error('Resend HTTP 500')).mockResolvedValue(undefined)
    const { store, svc } = service([o], send)
    await store.setEnabled(true, 'sam@example.com')
    expect((await svc.run()).failed).toBe(1)
    expect(store.rows.get(o.id)).toMatchObject({ status: 'failed', error: 'Resend HTTP 500', attempts: 1 })
    expect((await svc.run()).sent).toBe(1)
    expect(store.rows.get(o.id)).toMatchObject({ status: 'sent', attempts: 2 })
  })

  it('sends a test without logging it against any order', async () => {
    const { store, svc, send } = service([order()])
    const result = await svc.sendTest('sam@example.com')
    expect(result.subject).toMatch(/^\[Test\] /)
    expect(send.mock.calls[0][0].to).toBe('sam@example.com')
    expect(store.rows.size).toBe(0)
  })
})

describe('unsubscribe routes', () => {
  function app() {
    const { store, svc } = service([])
    const a = createApp({
      config: { corsOrigins: [], requireBrowserOrigin: true, contactApiKey: '' },
      sendContactEmail: vi.fn(),
      reviewEmails: svc,
    })
    return { a, store }
  }

  it('asks to confirm on GET and unsubscribes on POST', async () => {
    const { a, store } = app()
    const url = new URL(unsubscribeUrl(config, 'pat@example.com'))
    const path = `${url.pathname}${url.search}`

    const get = await a.request(path)
    expect(get.status).toBe(200)
    expect(await get.text()).toContain('Stop review emails?')
    expect(store.optOuts.size).toBe(0)

    const post = await a.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    })
    expect(post.status).toBe(200)
    expect(await post.text()).toContain('You’re unsubscribed')
    expect(store.optOuts.has('pat@example.com')).toBe(true)
  })

  it('rejects a bad link', async () => {
    const { a, store } = app()
    const res = await a.request('/review-emails/unsubscribe?e=abc&t=nope', { method: 'POST' })
    expect(res.status).toBe(400)
    expect(store.optOuts.size).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import {
  clickConversionFromOrder,
  conversionUploadMissingEnv,
  googleDateTime,
  loadConversionUploadConfigFromEnv,
  partialFailureErrors,
  uploadClickConversions,
  uploadRecentOrderConversions,
  type ClickConversion,
  type ConversionUploadConfig,
} from './google-ads-conversions.js'
import type { GoogleAdsCredentials } from './google-ads.js'
import type { ShopifyCredentials, ShopifyOrderRaw } from './shopify.js'

const ACTION = 'customers/2996974701/conversionActions/123'

const creds: GoogleAdsCredentials = {
  clientId: 'id',
  clientSecret: 'secret',
  refreshToken: 'refresh',
  customerId: '2996974701',
  apiVersion: 'v26',
}

const order = (over: Partial<ShopifyOrderRaw> = {}): ShopifyOrderRaw => ({
  id: 1001,
  name: '#1157',
  created_at: '2026-12-01T12:22:43-06:00',
  financial_status: 'paid',
  total_price: '160.00',
  note_attributes: [
    { name: '_sr_source', value: 'google' },
    { name: '_sr_click', value: 'gclid' },
    { name: '_sr_gclid', value: 'Cj0KCQ-abc' },
  ],
  ...over,
})

describe('env', () => {
  const base = {
    GOOGLE_ADS_CLIENT_ID: 'a',
    GOOGLE_ADS_CLIENT_SECRET: 'b',
    GOOGLE_ADS_REFRESH_TOKEN: 'c',
    GOOGLE_ADS_CUSTOMER_ID: '299-697-4701',
  }
  it('is off until the conversion action id is set', () => {
    expect(conversionUploadMissingEnv(base)).toBe('GOOGLE_ADS_PURCHASE_CONVERSION_ACTION_ID')
    expect(loadConversionUploadConfigFromEnv(base)).toBeNull()
  })
  it('builds the action resource name and defaults', () => {
    const config = loadConversionUploadConfigFromEnv({ ...base, GOOGLE_ADS_PURCHASE_CONVERSION_ACTION_ID: '123' })
    expect(config).toMatchObject({
      conversionAction: ACTION,
      currencyCode: 'USD',
      lookbackDays: 7,
      intervalMs: 60 * 60_000,
    })
    expect(
      loadConversionUploadConfigFromEnv({
        ...base,
        GOOGLE_ADS_PURCHASE_CONVERSION_ACTION_ID: '123',
        GOOGLE_ADS_CONVERSION_UPLOAD_MINUTES: '0',
      })?.intervalMs,
    ).toBe(0)
  })
})

describe('clickConversionFromOrder', () => {
  it('turns an order with a gclid into a conversion in UTC', () => {
    expect(googleDateTime('2026-12-01T12:22:43-06:00')).toBe('2026-12-01 18:22:43+00:00')
    expect(clickConversionFromOrder(order(), ACTION)).toEqual({
      orderId: '1001',
      orderName: '#1157',
      conversionAction: ACTION,
      conversionDateTime: '2026-12-01 18:22:43+00:00',
      conversionValue: 160,
      currencyCode: 'USD',
      gclid: 'Cj0KCQ-abc',
    })
  })
  it('uses gbraid / wbraid when there is no gclid', () => {
    const c = clickConversionFromOrder(order({ note_attributes: [{ name: '_sr_gbraid', value: '0AAA' }] }), ACTION)
    expect(c?.gbraid).toBe('0AAA')
    expect(c?.gclid).toBeUndefined()
  })
  it('skips orders without a click id value, and ones that should not count', () => {
    expect(clickConversionFromOrder(order({ note_attributes: [{ name: '_sr_click', value: 'gclid' }] }), ACTION)).toBeNull()
    expect(clickConversionFromOrder(order({ cancelled_at: '2026-12-02T00:00:00Z' }), ACTION)).toBeNull()
    expect(clickConversionFromOrder(order({ financial_status: 'refunded' }), ACTION)).toBeNull()
    expect(clickConversionFromOrder(order({ total_price: '0.00' }), ACTION)).toBeNull()
  })
})

describe('uploadClickConversions', () => {
  const conv = (id: string): ClickConversion => ({
    orderId: id,
    orderName: `#${id}`,
    conversionAction: ACTION,
    conversionDateTime: '2026-12-01 18:22:43+00:00',
    conversionValue: 80,
    currencyCode: 'USD',
    gclid: `g${id}`,
  })

  it('sends partial-failure uploads and sorts each result', async () => {
    let sent: { url: string; body: Record<string, unknown> } | null = null
    const fetchImpl = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)) }
      const failure = (index: number, code: string) => ({
        errorCode: { conversionUploadError: code },
        message: code,
        location: { fieldPathElements: [{ fieldName: 'conversions', index }] },
      })
      return new Response(
        JSON.stringify({
          results: [{}, {}, {}, {}],
          partialFailureError: {
            details: [
              {
                errors: [
                  failure(1, 'CLICK_CONVERSION_ALREADY_EXISTS'),
                  failure(2, 'CLICK_NOT_FOUND'),
                  failure(3, 'EXPIRED_CLICK'),
                ],
              },
            ],
          },
        }),
        { status: 200 },
      )
    }) as typeof fetch

    const outcomes = await uploadClickConversions(creds, ['1', '2', '3', '4'].map(conv), { fetchImpl, token: 't' })
    expect(outcomes.map((o) => o.status)).toEqual(['uploaded', 'duplicate', 'retry', 'rejected'])
    expect(sent!.url).toBe('https://googleads.googleapis.com/v26/customers/2996974701:uploadClickConversions')
    expect(sent!.body.partialFailure).toBe(true)
    const first = (sent!.body.conversions as Array<Record<string, unknown>>)[0]
    expect(first).toEqual({
      orderId: '1',
      conversionAction: ACTION,
      conversionDateTime: '2026-12-01 18:22:43+00:00',
      conversionValue: 80,
      currencyCode: 'USD',
      gclid: 'g1',
    })
  })

  it('throws the Google Ads message when the whole request fails', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: { message: 'Request contains an invalid argument.' } }), {
        status: 400,
      })) as unknown as typeof fetch
    await expect(uploadClickConversions(creds, [conv('1')], { fetchImpl, token: 't' })).rejects.toThrow(
      'invalid argument',
    )
  })

  it('reads nothing from a response without failures', () => {
    expect(partialFailureErrors({ results: [{}] }).size).toBe(0)
  })
})

describe('uploadRecentOrderConversions', () => {
  const config: ConversionUploadConfig = {
    ads: creds,
    conversionAction: ACTION,
    currencyCode: 'USD',
    lookbackDays: 7,
    intervalMs: 0,
  }
  const shopify = { shop: 'x' } as ShopifyCredentials

  it('uploads new click orders once, and retries clicks Google does not know yet', async () => {
    const orders = [
      order({ id: 1, name: '#1' }),
      order({ id: 2, name: '#2' }),
      order({ id: 3, name: '#3', note_attributes: [] }),
    ]
    let since = ''
    const fetchOrders = (async (_c: ShopifyCredentials, opts?: { createdAtMin?: string }) => {
      since = opts?.createdAtMin ?? ''
      return orders
    }) as never
    const calls: string[][] = []
    const upload = (async (_c: GoogleAdsCredentials, batch: ClickConversion[]) => {
      calls.push(batch.map((b) => b.orderName))
      return batch.map((b) =>
        b.orderName === '#2' && calls.length === 1
          ? { status: 'retry' as const, error: 'CLICK_NOT_FOUND' }
          : { status: 'uploaded' as const },
      )
    }) as never
    const settled = new Set<string>()
    const now = () => Date.parse('2026-12-08T00:00:00Z')

    const first = await uploadRecentOrderConversions({ config, shopify, settled, now, fetchOrders, upload })
    expect(since).toBe('2026-12-01T00:00:00.000Z')
    expect(first).toMatchObject({ ordersChecked: 3, withClickId: 2, uploaded: ['#1'] })
    expect(first.retry).toEqual([{ order: '#2', error: 'CLICK_NOT_FOUND' }])

    const second = await uploadRecentOrderConversions({ config, shopify, settled, now, fetchOrders, upload })
    expect(calls).toEqual([['#1', '#2'], ['#2']])
    expect(second.uploaded).toEqual(['#2'])
  })
})

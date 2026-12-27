import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('google-auth-library', () => ({
  GoogleAuth: class {
    async getClient() {
      return { getAccessToken: async () => ({ token: 'tok' }) }
    }
  },
}))

import { clearIncomeStatementCache, loadIncomeStatement, parseIncomeStatement, parseStatementNumber } from './income-statement.js'

const sheet = [
  ['Sunday Rolls Golf: Profit and Loss'],
  ['Trailing 12 months ending', 'November 2026'],
  ['Revenue comes from the Data tabs.'],
  [],
  ['', 'Source', 'Oct 26', 'Nov 26', 'TTM total', '% of revenue', 'YTD 2026'],
  ['REVENUE'],
  ['  Etsy', 'Etsy', '$1,336', '$3,867', '$5,203', '50.0%', '$5,203'],
  ['  eBay', 'Data · eBay orders', '-', '$1,171', '$1,171', '11.3%', '$1,171'],
  ['Net revenue', '', '$1,336', '$5,038', '$6,374', '100.0%', '$6,374'],
  [],
  ['OPERATING INCOME', '', '($445)', '$7,522', '$7,077', '4.0%', '$7,077'],
  ['  Operating margin %', '', '(7.5%)', '42.5%', '4.0%', '', '4.0%'],
]

describe('parseStatementNumber', () => {
  it('reads money, negatives, percents, multiples and blanks', () => {
    expect(parseStatementNumber('$1,234')).toBe(1234)
    expect(parseStatementNumber('($445)')).toBe(-445)
    expect(parseStatementNumber('(7.5%)')).toBe(-7.5)
    expect(parseStatementNumber('3.4x')).toBe(3.4)
    expect(parseStatementNumber('$88.32')).toBe(88.32)
    expect(parseStatementNumber('-')).toBeNull()
    expect(parseStatementNumber('')).toBeNull()
  })
})

describe('parseIncomeStatement', () => {
  it('finds the columns and classifies rows', () => {
    const st = parseIncomeStatement(sheet)
    expect(st.title).toBe('Sunday Rolls Golf: Profit and Loss')
    expect(st.periodLabel).toBe('Trailing 12 months ending November 2026')
    expect(st.columns).toEqual(['Oct 26', 'Nov 26', 'TTM total', '% of revenue', 'YTD 2026'])
    expect(st.monthColumns).toEqual([0, 1])
    expect([st.ttmColumn, st.shareColumn, st.ytdColumn]).toEqual([2, 3, 4])
    expect(st.rows.map((r) => [r.label, r.kind])).toEqual([
      ['REVENUE', 'section'],
      ['Etsy', 'line'],
      ['eBay', 'line'],
      ['Net revenue', 'total'],
      ['Operating income', 'total'],
      ['Operating margin %', 'percent'],
    ])
    expect(st.rows[1].cells[1]).toEqual({ text: '$3,867', value: 3867 })
    expect(st.rows[4].cells[0].value).toBe(-445)
    expect(st.rows[2].source).toBe('Data · eBay orders')
  })

  it('rejects a tab without the header row', () => {
    expect(() => parseIncomeStatement([['nothing here']])).toThrow(/TTM total/)
  })
})

describe('loadIncomeStatement', () => {
  afterEach(() => clearIncomeStatementCache())

  it('reports when the sheet is not configured', async () => {
    expect(await loadIncomeStatement({})).toEqual({ configured: false })
  })

  it('reads the P&L tab and caches it', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ values: sheet }), { status: 200 }))
    const env = { GOOGLE_SERVICE_ACCOUNT_JSON: '{"client_email":"sa@x.iam.gserviceaccount.com"}', REPORTS_SHEET_ID: '1zWOzuD6ya6cKEKLwqBDwKL3HMo8igvoC-4XencQEJ7k' }
    const first = await loadIncomeStatement(env, fetchImpl as unknown as typeof fetch, 1000)
    await loadIncomeStatement(env, fetchImpl as unknown as typeof fetch, 2000)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(String(fetchImpl.mock.calls[0][0])).toContain(encodeURIComponent("'P&L'!A1:Z120"))
    if (!first.configured) throw new Error('expected configured')
    expect(first.sheetUrl).toBe('https://docs.google.com/spreadsheets/d/1zWOzuD6ya6cKEKLwqBDwKL3HMo8igvoC-4XencQEJ7k/edit')
    expect(first.statement.rows).toHaveLength(6)
  })

  it('explains a permission error', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'denied' } }), { status: 403 }))
    const env = { GOOGLE_SERVICE_ACCOUNT_JSON: '{"client_email":"sa@x.iam.gserviceaccount.com"}', REPORTS_SHEET_ID: '1zWOzuD6ya6cKEKLwqBDwKL3HMo8igvoC-4XencQEJ7k' }
    await expect(loadIncomeStatement(env, fetchImpl as unknown as typeof fetch)).rejects.toThrow(/share the reports sheet with sa@x/)
  })
})

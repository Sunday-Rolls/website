/**
 * Reads the profit and loss the team keeps in the Sunday Rolls Reports sheet (its "P&L" tab) so the
 * dashboard's Income Statement page shows exactly what the sheet shows. The sheet is the record of
 * truth: revenue comes from the Data tabs Railway writes, costs from its Bank transactions and
 * Manual transactions tabs. Uses the same service account and REPORTS_SHEET_ID as reports-sheet.ts.
 */
import { loadReportsSheetCredentialsFromEnv, sheetsToken, type ReportsSheetCredentials } from './reports-sheet.js'

export const INCOME_STATEMENT_TAB = 'P&L'

export type StatementCell = { text: string; value: number | null }
export type StatementRowKind = 'section' | 'line' | 'total' | 'percent'
export type StatementRow = { label: string; kind: StatementRowKind; source: string; cells: StatementCell[] }
export type IncomeStatement = {
  title: string
  periodLabel: string
  note: string
  columns: string[]
  monthColumns: number[]
  ttmColumn: number | null
  shareColumn: number | null
  ytdColumn: number | null
  rows: StatementRow[]
}

/** "$1,234" → 1234, "($445)" → -445, "62.4%" → 62.4, "3.4x" → 3.4, "-" or "" → null. */
export function parseStatementNumber(text: string): number | null {
  const t = String(text ?? '').trim()
  if (!t || t === '-' || t === '—') return null
  const negative = /^\(.*\)$/.test(t) || t.startsWith('-')
  const n = Number(t.replace(/[()$,%x\s-]/g, ''))
  if (!Number.isFinite(n)) return null
  return negative ? -n : n
}

/** Turn the P&L tab's formatted values into rows the page can render. */
export function parseIncomeStatement(values: unknown[][]): IncomeStatement {
  const grid = values.map((row) => (row ?? []).map((c) => (c == null ? '' : String(c))))
  const headerIndex = grid.findIndex((row) => row.some((c) => c.trim().toLowerCase() === 'ttm total'))
  if (headerIndex < 0) throw new Error('The Reports sheet P&L tab has no "TTM total" header row')
  const header = grid[headerIndex]
  const columns = header.slice(2).map((c) => c.trim())
  const find = (pred: (c: string) => boolean) => {
    const i = columns.findIndex((c) => pred(c.toLowerCase()))
    return i < 0 ? null : i
  }
  const ttmColumn = find((c) => c === 'ttm total')
  const shareColumn = find((c) => c.startsWith('% of'))
  const ytdColumn = find((c) => c.startsWith('ytd'))
  const special = new Set([ttmColumn, shareColumn, ytdColumn].filter((i): i is number => i != null))
  const monthColumns = columns.map((_, i) => i).filter((i) => !special.has(i) && columns[i] !== '')

  const rows: StatementRow[] = []
  for (const raw of grid.slice(headerIndex + 1)) {
    const rawLabel = raw[0] ?? ''
    const label = rawLabel.trim()
    if (!label) continue
    const cellsText = columns.map((_, i) => (raw[i + 2] ?? '').trim())
    const hasValues = cellsText.some((c) => c !== '')
    const indented = /^\s/.test(rawLabel)
    let kind: StatementRowKind
    if (!hasValues && !(raw[1] ?? '').trim()) kind = 'section'
    else if (label.includes('%')) kind = 'percent'
    else if (indented) kind = 'line'
    else kind = 'total'
    rows.push({
      label: kind === 'total' && label === label.toUpperCase() ? sentenceCase(label) : label,
      kind,
      source: (raw[1] ?? '').trim(),
      cells: cellsText.map((text) => ({ text, value: parseStatementNumber(text) })),
    })
  }

  return {
    title: (grid[0]?.[0] ?? '').trim(),
    periodLabel: [grid[1]?.[0], grid[1]?.[1]].filter(Boolean).join(' ').trim(),
    note: (grid[2]?.[0] ?? '').trim(),
    columns,
    monthColumns,
    ttmColumn,
    shareColumn,
    ytdColumn,
    rows,
  }
}

function sentenceCase(s: string): string {
  const lower = s.toLowerCase()
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

export async function fetchIncomeStatement(
  creds: ReportsSheetCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<IncomeStatement> {
  const { token, clientEmail } = await sheetsToken(creds.serviceAccountJson)
  const range = encodeURIComponent(`'${INCOME_STATEMENT_TAB}'!A1:Z120`)
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(creds.spreadsheetId)}/values/${range}?valueRenderOption=FORMATTED_VALUE`
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } })
  const data = (await res.json().catch(() => ({}))) as { values?: unknown[][]; error?: { message?: string } }
  if (!res.ok) {
    const hint =
      res.status === 403 || res.status === 404
        ? ` — share the reports sheet with ${clientEmail} and check REPORTS_SHEET_ID`
        : ''
    throw new Error(`Google Sheets ${res.status}: ${data.error?.message ?? 'request failed'}${hint}`)
  }
  return parseIncomeStatement(data.values ?? [])
}

const CACHE_MS = 60_000
let cache: { at: number; key: string; data: IncomeStatement } | null = null

/** The statement plus the sheet link; cached for a minute so page refreshes don't hammer Sheets. */
export async function loadIncomeStatement(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
): Promise<{ configured: false } | { configured: true; sheetUrl: string; fetchedAt: string; statement: IncomeStatement }> {
  const creds = loadReportsSheetCredentialsFromEnv(env)
  if (!creds) return { configured: false }
  if (!cache || cache.key !== creds.spreadsheetId || now - cache.at > CACHE_MS) {
    cache = { at: now, key: creds.spreadsheetId, data: await fetchIncomeStatement(creds, fetchImpl) }
  }
  return {
    configured: true,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${creds.spreadsheetId}/edit`,
    fetchedAt: new Date(cache.at).toISOString(),
    statement: cache.data,
  }
}

export function clearIncomeStatementCache() {
  cache = null
}

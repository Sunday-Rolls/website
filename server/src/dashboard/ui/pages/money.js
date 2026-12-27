// Income Statement (route #/money): the profit and loss from the Sunday Rolls Reports sheet's
// "P&L" tab, shown exactly as the sheet has it, with summary cards and charts drawn from its rows.
// Data: GET /api/income-statement. The month window is chosen in the sheet (cell B2), so this page
// ignores the global date range.
import { barChart, comboChart } from '../lib/charts.js'
import { card, emptyState, escapeHtml, icon, money, notConnected } from '../lib/ui.js'

const isNum = (n) => typeof n === 'number' && Number.isFinite(n)
const norm = (s) => String(s ?? '').trim().toLowerCase()

function injectStyles() {
  if (document.getElementById('style-income')) return
  const style = document.createElement('style')
  style.id = 'style-income'
  style.textContent = `
.is-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.is-head p { font-size: 14px; line-height: 22px; color: var(--muted); }
.is-head strong { color: var(--ink); font-weight: 600; }
.is-open { display: inline-flex; align-items: center; gap: 6px; height: 44px; padding: 0 16px; border-radius: 8px;
  border: 1px solid var(--border); background: var(--card); color: var(--ink); font-size: 14px; font-weight: 500; box-shadow: var(--shadow-xs); }
.is-open:hover { border-color: var(--brand-300); }
.is-tip { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; border-radius: 10px; background: var(--warn-bg); color: var(--warn); font-size: 14px; line-height: 21px; }
.is-tip .icon { margin-top: 1px; }
.is-kpi { display: flex; flex-direction: column; gap: 6px; padding: 20px; }
.is-kpi .k-label { font-size: 14px; color: var(--muted); }
.is-kpi .k-value { font-size: 28px; font-weight: 600; color: var(--ink); line-height: 1.2; }
.is-kpi .k-sub { font-size: 13px; color: var(--muted); }
.is-spark { display: flex; align-items: flex-end; gap: 3px; height: 36px; margin-top: 8px; }
.is-spark span { flex: 1; border-radius: 2px; background: var(--chart-3); min-height: 3px; }
.is-spark span.neg { background: var(--down); }
.is-statement { font-variant-numeric: tabular-nums; }
.is-statement th, .is-statement td { white-space: nowrap; text-align: right; }
.is-statement th:first-child, .is-statement td:first-child { text-align: left; }
.is-statement td:first-child { padding-left: 20px; color: var(--ink); }
.is-statement tr.is-section td { padding-top: 20px; font-size: 12px; font-weight: 600; letter-spacing: 0.05em; color: var(--faint); padding-left: 8px; }
.is-statement tr.is-total td { background: var(--surface-2); color: var(--ink); font-weight: 600; }
.is-statement tr.is-total td:first-child { padding-left: 12px; }
.is-statement tr.is-percent td { font-size: 12px; font-style: italic; color: var(--muted); }
.is-statement td.neg { color: var(--down); }
.is-statement .c-ttm { font-weight: 600; }
.is-statement .c-cur { box-shadow: inset 2px 0 0 var(--accent); }
.is-foot { margin-top: 14px; font-size: 12px; color: var(--muted); }
`
  document.head.appendChild(style)
}

function rowFinder(rows) {
  return (...labels) => {
    const want = labels.map(norm)
    return rows.find((r) => r.kind !== 'section' && want.includes(norm(r.label)))
  }
}

const valueAt = (row, i) => (row && i != null ? row.cells[i]?.value ?? null : null)
const textAt = (row, i) => (row && i != null ? row.cells[i]?.text || '—' : '—')

function spark(values) {
  const nums = values.map((v) => (isNum(v) ? v : 0))
  const max = Math.max(...nums.map(Math.abs), 0)
  if (!max) return ''
  return `<div class="is-spark" aria-hidden="true">${nums
    .map((v) => `<span class="${v < 0 ? 'neg' : ''}" style="height:${Math.max(3, Math.round((Math.abs(v) / max) * 36))}px"></span>`)
    .join('')}</div>`
}

function kpi({ label, value, sub, series }) {
  return `<article class="card is-kpi col-4">
  <span class="k-label">${escapeHtml(label)}</span>
  <span class="k-value">${escapeHtml(value)}</span>
  ${sub ? `<span class="k-sub">${escapeHtml(sub)}</span>` : ''}
  ${series ? spark(series) : ''}
</article>`
}

function statementTable(st) {
  const cur = st.monthColumns[st.monthColumns.length - 1]
  const cls = (i) => [i === st.ttmColumn ? 'c-ttm' : '', i === cur ? 'c-cur' : ''].filter(Boolean).join(' ')
  const head = `<tr><th scope="col">Line</th>${st.columns
    .map((c, i) => `<th scope="col" class="${cls(i)}">${escapeHtml(c)}</th>`)
    .join('')}</tr>`
  const body = st.rows
    .map((r) => {
      if (r.kind === 'section') return `<tr class="is-section"><td colspan="${st.columns.length + 1}">${escapeHtml(r.label)}</td></tr>`
      const cells = r.cells
        .map((c, i) => {
          const neg = isNum(c.value) && c.value < 0 ? 'neg' : ''
          return `<td class="${[neg, cls(i)].filter(Boolean).join(' ')}">${escapeHtml(c.text)}</td>`
        })
        .join('')
      const title = r.source ? ` title="Source: ${escapeHtml(r.source)}"` : ''
      return `<tr class="is-${r.kind}"><td${title}>${escapeHtml(r.label)}</td>${cells}</tr>`
    })
    .join('')
  return `<div class="table-wrap"><table class="table is-statement"><thead>${head}</thead><tbody>${body}</tbody></table></div>`
}

export async function render(root, ctx) {
  injectStyles()
  const res = await ctx.api('/income-statement')
  const data = res.data ?? {}

  if (!data.configured) {
    root.innerHTML = notConnected({
      className: 'col-12',
      title: 'Reports sheet not connected',
      detail:
        'Set REPORTS_SHEET_ID and GOOGLE_SERVICE_ACCOUNT_JSON on Railway (see docs/REPORTS_SHEET.md) to show the Sunday Rolls Reports P&L here.',
    })
    return
  }

  const st = data.statement
  if (!st?.rows?.length) {
    root.innerHTML = card({ className: 'col-12', title: 'Income statement', body: emptyState('The P&L tab in the Reports sheet is empty.') })
    return
  }

  const find = rowFinder(st.rows)
  const months = st.monthColumns.map((i) => st.columns[i])
  const cur = st.monthColumns[st.monthColumns.length - 1]
  const curLabel = st.columns[cur] ?? 'latest month'
  const series = (row) => st.monthColumns.map((i) => valueAt(row, i))

  const revenue = find('Net revenue')
  const orders = find('Orders')
  const units = find('Units sold')
  const aov = find('Average order value')
  const gross = find('Gross profit')
  const gm = find('Gross margin %')
  const afterMkt = find('Contribution after marketing')
  const mktPct = find('Marketing % of revenue')
  const opInc = find('Operating income')
  const opMargin = find('Operating margin %')

  const aovVals = series(aov).filter(isNum)
  const aovRange = aovVals.length ? `range ${money(Math.min(...aovVals))}–${money(Math.max(...aovVals))}` : ''

  const kpis = [
    revenue && kpi({ label: 'Net revenue, last 12 months', value: textAt(revenue, st.ttmColumn), sub: `${curLabel}: ${textAt(revenue, cur)} · YTD ${textAt(revenue, st.ytdColumn)}`, series: series(revenue) }),
    orders && kpi({ label: 'Orders, last 12 months', value: textAt(orders, st.ttmColumn), sub: `${curLabel}: ${textAt(orders, cur)}${units ? ` · ${textAt(units, st.ttmColumn)} units sold` : ''}`, series: series(orders) }),
    aov && kpi({ label: 'Average order value', value: textAt(aov, st.ttmColumn), sub: [`${curLabel}: ${textAt(aov, cur)}`, aovRange].filter(Boolean).join(' · '), series: series(aov).map((v) => (isNum(v) && aovVals.length ? v - Math.min(...aovVals) * 0.9 : 0)) }),
    gm && kpi({ label: 'Gross margin, last 12 months', value: textAt(gm, st.ttmColumn), sub: `${gross ? `Gross profit ${textAt(gross, st.ttmColumn)} · ` : ''}${curLabel} ${textAt(gm, cur)}`, series: series(gm) }),
    afterMkt && kpi({ label: 'Contribution after marketing', value: textAt(afterMkt, st.ttmColumn), sub: `${textAt(afterMkt, st.shareColumn)} of revenue${mktPct ? ` · marketing ${textAt(mktPct, st.ttmColumn)}` : ''}`, series: series(afterMkt) }),
    opInc && kpi({ label: 'Operating income, last 12 months', value: textAt(opInc, st.ttmColumn), sub: `${opMargin ? `${textAt(opMargin, st.ttmColumn)} margin · ` : ''}${curLabel} ${textAt(opInc, cur)}`, series: series(opInc) }),
  ].filter(Boolean)

  // Revenue lines: the rows between the first section and "Net revenue".
  const revStart = st.rows.findIndex((r) => r.kind === 'section')
  const revEnd = revenue ? st.rows.indexOf(revenue) : -1
  const channelRows = revStart >= 0 && revEnd > revStart ? st.rows.slice(revStart + 1, revEnd).filter((r) => r.kind === 'line') : []

  const synced = data.fetchedAt
    ? new Date(data.fetchedAt).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })
    : null

  root.innerHTML = [
    card({
      className: 'col-12',
      body: `<div class="is-head">
  <p>Profit and loss from the <strong>Sunday Rolls Reports</strong> sheet · ${escapeHtml(st.periodLabel || 'trailing 12 months')}${synced ? ` · read ${escapeHtml(synced)}` : ''}</p>
  <a class="is-open" href="${escapeHtml(data.sheetUrl)}" target="_blank" rel="noopener">${icon('arrow-right', { size: 16 })}Open the sheet</a>
</div>
<div class="is-tip" style="margin-top:14px">${icon('alert', { size: 18 })}<span>To see a different 12 months, change the month in cell B2 of the sheet’s P&amp;L tab. Costs come from its Bank transactions and Manual transactions tabs.</span></div>`,
    }),
    ...kpis,
    channelRows.length
      ? card({
          className: 'col-12',
          title: 'Monthly revenue by channel',
          subtitle: 'Each month’s net revenue, split by where it sold',
          body: '<div id="is-channels"></div>',
        })
      : '',
    revenue && opInc
      ? card({
          className: 'col-6',
          title: 'Revenue and operating income',
          subtitle: 'Net revenue next to what was left after every cost',
          body: '<div id="is-revop"></div>',
        })
      : '',
    orders && aov
      ? card({
          className: 'col-6',
          title: 'Orders and average order value',
          subtitle: 'Orders each month (bars) and the average order (line)',
          body: '<div id="is-orders"></div>',
        })
      : '',
    card({
      className: 'col-12',
      title: 'Income statement',
      subtitle: 'Exactly as the sheet’s P&L tab shows it. Hover a line to see where its numbers come from.',
      body: `${statementTable(st)}${st.note ? `<p class="is-foot">${escapeHtml(st.note)}</p>` : ''}`,
    }),
  ].join('')

  const el = (id) => root.querySelector(`#${id}`)
  if (el('is-channels')) {
    barChart(el('is-channels'), {
      stacked: true,
      format: 'money',
      height: 320,
      categories: months,
      series: channelRows.map((r) => ({ name: r.label, data: series(r).map((v) => (isNum(v) ? v : 0)) })),
    })
  }
  if (el('is-revop')) {
    barChart(el('is-revop'), {
      format: 'money',
      height: 300,
      categories: months,
      series: [
        { name: 'Net revenue', data: series(revenue).map((v) => v ?? 0) },
        { name: 'Operating income', data: series(opInc).map((v) => v ?? 0) },
      ],
    })
  }
  if (el('is-orders')) {
    comboChart(el('is-orders'), {
      height: 300,
      categories: months,
      bar: { name: 'Orders', data: series(orders).map((v) => v ?? 0), format: 'num' },
      line: { name: 'Avg order value', data: series(aov).map((v) => v ?? 0), format: 'moneyExact' },
    })
  }
}

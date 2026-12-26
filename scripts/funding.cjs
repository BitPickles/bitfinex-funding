#!/usr/bin/env node
'use strict'

const {args, numeric, readJSON, load, requireThat} = require('./common.cjs')
const {presets, options, preset, mix, replay, rank} = require('./engine.cjs')

const help = [
  'Bitfinex margin funding research | paper simulations only',
  'node scripts/funding.cjs compare [--days 7] [--drop-extremes] [--json]',
  'node scripts/funding.cjs replay [--plan enhanced | --weights 80,10,10 | --plan-file examples/custom.json] [--daily] [--json]',
  'node scripts/funding.cjs rank [--capital 500000] [--max-long-pct 20] [--fixed-days 120] [--json]',
  'node scripts/funding.cjs quote --amount 50000 --hours 24 (--daily-pct 0.0389 | --apr-pct 14.1985) [--fee-pct 15] [--manual-return]',
  'Plans: ' + Object.keys(presets).join(', '),
  'Market: --data file.json.gz, --capital, --fee-pct, --share-pct, --hours, --high-hours, --lag-seconds',
  'Stress: --narrow, --same-term, --float-share-pct, --fixed-share-pct',
  'Replay/compare: --days, --skip-days, --carry, --drop-extremes. Terms in all simulations: --fixed-days, --float-days',
  'Custom mix: --weights f,r,h --regular-apr 14.1985 --high-apr 182.5 (gross annual %)',
  'Read references/runbook.md for units, dates and assumptions. No credentials required.'
].join('\n')

function quote(t) {
  const a = args(t, ['amount','hours','daily-pct','apr-pct','fee-pct'], ['manual-return','json'])
  requireThat(('daily-pct' in a) !== ('apr-pct' in a), 'Specify one rate unit: --daily-pct or --apr-pct')
  const principal = numeric(a.amount, 'amount', 1e-10, 1e12)
  const hours = numeric(a.hours, 'hours', 1e-8, 2880)
  const chargedHours = a['manual-return'] ? Math.max(hours, 1) : hours
  const feePct = numeric(a['fee-pct'] ?? 15, 'fee-pct', 0, 99.99)
  const dailyPct = 'daily-pct' in a ? numeric(a['daily-pct'], 'daily percent', 0, 10000)
    : numeric(a['apr-pct'], 'gross APR', 0, 3650000) / 365
  const aprPct = dailyPct * 365
  const gross = principal * dailyPct / 100 * chargedHours / 24
  const fee = gross * feePct / 100
  return {calculation: 'constant rate on lent principal', principal, hours, chargedHours, dailyPct,
    dailyDecimal: dailyPct / 100, aprPct, feePct, gross, fee, net: gross - fee,
    inUseNetAprPct: aprPct * (1 - feePct / 100), grossAprFor10NetPct: 10 / (1 - feePct / 100)}
}

const numMap = {capital: 'capital', 'share-pct': 'sharePct', 'float-share-pct': 'floatSharePct',
  'fixed-share-pct': 'fixedSharePct', hours: 'hours', 'high-hours': 'highHours', 'fee-pct': 'feePct',
  'lag-seconds': 'lag', days: 'days', 'skip-days': 'skip'}
function execute(action, tokens) {
  const isRank = action === 'rank'
  requireThat(['rank', 'compare', 'replay'].includes(action), 'Expected compare, replay, rank or quote. Use --help.')
  const common = ['data', ...Object.keys(numMap).filter(k => !isRank || !['days','skip-days'].includes(k))]
  common.push('fixed-days','float-days')
  if (isRank) common.push('max-long-pct')
  if (action === 'replay') common.push('plan', 'weights', 'plan-file', 'regular-apr', 'high-apr')
  const flags = ['same-term','narrow','json']
  if (!isRank) flags.push('drop-extremes', 'carry')
  if (action === 'replay') flags.push('daily')
  const a = args(tokens, common, flags)
  const m = load(a.data)
  const p = {narrow: a.narrow, exactTerm: a['same-term'], dropExtremes: a['drop-extremes'], carry: a.carry}
  for (const [flag, key] of Object.entries(numMap)) if (flag in a) p[key] = a[flag]
  const params = options(m, p)
  const overrides = {
    fixedDays: numeric(a['fixed-days'] ?? 120, 'fixed-days', 2, 120, true),
    floatDays: numeric(a['float-days'] ?? 30, 'float-days', 2, 30, true)
  }
  if (isRank) {
    overrides.maxLongPct = numeric(a['max-long-pct'] ?? 100, 'max-long-pct', 0, 100)
    const r = rank(m, params, overrides)
    if (a.json) return r
    console.log('SIMULATION | ' + m.symbol + ' | last 7 and 30 days ending before ' + m.endExclusive + ' UTC+08')
    console.log(JSON.stringify(params))
    console.log('Benchmark FRR: ' + JSON.stringify(r.benchmark))
    console.log('Passed: ' + r.passed + '/' + r.rows.length + '. Below minimum: ' + r.excludedBelowMinimum.length)
    console.log('Long-term cap exclusions: ' + r.excludedByLongCap.length)
    console.log('Weights: floating / ordinary / high. Terms and prices: ' + JSON.stringify(r.terms))
    console.table(r.rows.filter(x => x.passes).map(x => ({...x, weights: x.weights.join('/')})))
    if (!r.winner) console.log('No qualifying mix. Do not force a selection.')
    return
  }
  if (action === 'replay') {
    requireThat(['plan','weights','plan-file'].filter(k => k in a).length <= 1, 'Choose one plan input')
    requireThat(a.weights || (!a['regular-apr'] && !a['high-apr']), 'Use --weights to override quotes')
    requireThat(!a['plan-file'] || (!a['fixed-days'] && !a['float-days']), 'Set custom terms in the plan file')
    let plan
    if (a['plan-file']) plan = readJSON(a['plan-file'])
    else if (a.weights) {
      const ordinary = numeric(a['regular-apr'] ?? 14.1985, 'regular-apr', 0.00001, 100000)
      const high = numeric(a['high-apr'] ?? 182.5, 'high-apr', 0.00001, 100000)
      requireThat(ordinary <= high, 'Keep high APR at least as high as regular APR')
      plan = mix(a.weights.split(','), ordinary, high, overrides.fixedDays, overrides.floatDays)
    } else plan = preset(a.plan || 'enhanced', overrides)
    return replay(m, plan, params, a.daily)
  }
  const results = Object.keys(presets).map(plan => ({plan, ...replay(m, preset(plan, overrides), params)}))
  const bench = results.find(x => x.plan === 'frr').net
  for (const r of results) r.deltaNetVsFrr = r.net - bench
  if (a.json) return results
  console.log('SIMULATION | ' + m.symbol + ' | [' + results[0].start + ', ' + results[0].endExclusive + ') UTC+08')
  console.log(JSON.stringify(params))
  console.log('Terms: floating ' + overrides.floatDays + 'd, fixed ' + overrides.fixedDays + 'd. APR uses the entire portfolio.')
  const show = v => v.toFixed(2)
  console.table(results.map(r => ({plan: r.plan, net: show(r.net), deltaVsFrr: show(r.deltaNetVsFrr),
    netAprPct: show(r.netAprPct), utilizationPct: show(r.utilizationPct), potentialLong: r.longCapital})))
}

function main(argv) {
  const [action, ...tokens] = argv
  if (!action || action === '--help' || tokens.includes('--help')) {
    console.log(help)
    return
  }
  const data = action === 'quote' ? quote(tokens) : execute(action, tokens)
  if (data !== undefined) console.log(JSON.stringify(data, null, 2))
}

if (require.main === module) {
  try { main(process.argv.slice(2)) }
  catch (e) { console.error('Error: ' + e.message); process.exitCode = 1 }
}
module.exports = {quote, execute}

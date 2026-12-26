'use strict'

const {HOUR, DAY, YEAR, dateString, midnight, numeric, requireThat} = require('./common.cjs')
const MIN = 150
const NEAR_ZERO = 1e-7
const presets = {
  enhanced: [80, 10, 10],
  balanced: [80, 15, 5],
  aggressive: [60, 25, 15],
  previous: [60, 30, 10],
  ordinary: [80, 20, 0],
  frr: [100, 0, 0],
  fixed14: [0, 100, 0],
  peak70: [0, 0, 100]
}

function mix(weights, regular = 14.1985, high = 182.5, fixedDays = 120, floatDays = 30) {
  requireThat(Array.isArray(weights) && weights.length === 3, 'Give three percentages in floating,ordinary,high order')
  const [a, b, c] = weights.map(v => numeric(v, 'weight', 0, 100))
  requireThat(Math.abs(a + b + c - 100) < 1e-9, 'Three weights must sum to 100')
  return [
    {name: 'floating', kind: 'frr', days: floatDays, weightPct: a},
    {name: 'ordinary', kind: 'fixed', days: fixedDays, aprPct: regular, weightPct: b},
    {name: 'high', kind: 'fixed', days: fixedDays, aprPct: high, weightPct: c, high: true}
  ].filter(o => o.weightPct > 0)
}

function preset(name, opt = {}) {
  requireThat(Object.hasOwn(presets, name), 'Unknown plan ' + name)
  return mix(presets[name], name === 'fixed14' ? 14 : opt.regular,
    name === 'peak70' ? 255.5 : opt.high, opt.fixedDays, opt.floatDays)
}

function options(m, x = {}) {
  const num = (key, fallback, min, max, int = false) => numeric(x[key] ?? fallback, key, min, max, int)
  const days = num('days', Math.min(7, m.days), 1, m.days, true)
  const skip = num('skip', 0, 0, m.days - days, true)
  const hours = num('hours', 72, 1, 2880)
  const sharePct = num('sharePct', 2, 0, 100)
  return {
    capital: num('capital', 500000, MIN, 1e12),
    feePct: num('feePct', 15, 0, 99.99),
    sharePct, floatSharePct: num('floatSharePct', sharePct, 0, 100),
    fixedSharePct: num('fixedSharePct', sharePct, 0, 100),
    days, skip, hours, highHours: num('highHours', hours, 1, 2880),
    lag: num('lag', 1, 0, DAY, true),
    carry: !!x.carry, exactTerm: !!x.exactTerm, narrow: !!x.narrow,
    dropExtremes: !!x.dropExtremes
  }
}

function setup(plan, o, levels) {
  requireThat(Array.isArray(plan) && plan.length > 0, 'The plan must be a nonempty array')
  const names = new Set()
  let sum = 0
  const legs = plan.map(x => {
    const keys = ['kind','name','weightPct','aprPct','days','high','renew']
    requireThat(x && Object.keys(x).every(k => keys.includes(k)), 'Unknown plan field')
    requireThat(typeof x.name === 'string' && x.name.trim() && !names.has(x.name), 'Use unique, nonempty leg names')
    names.add(x.name)
    const floating = x.kind === 'frr'
    requireThat(floating || x.kind === 'fixed', 'Simulator supports frr and fixed only')
    const days = numeric(x.days, 'term days', 2, floating ? 30 : 120, true)
    const w = numeric(x.weightPct, 'weightPct', 0, 100)
    const cap = o.capital * w / 100
    requireThat(cap >= MIN - 1e-8, 'Every funded leg needs at least 150 equivalent. Omit zero legs.')
    requireThat((x.renew === undefined || typeof x.renew === 'boolean') &&
      (x.high === undefined || typeof x.high === 'boolean'), 'renew and high must be boolean')
    requireThat(!floating || (x.aprPct === undefined && !x.high), 'Use zero-offset frr without aprPct or high')
    const apr = floating ? 0 : numeric(x.aprPct, 'fixed APR', 0.00001, 100000)
    requireThat(days <= 30 || apr * (1 - o.feePct / 100) > 10 + 1e-10,
      'Study rule: over 30 days requires fixed net APR strictly above 10%')
    requireThat(floating || levels.includes(apr),
      'Missing APR ' + apr + ' in this tape. Rebuild with market.cjs --extra-apr. Supported APRs: ' + levels.join(', '))
    sum += w
    return {name: x.name, floating, days, cap, live: cap, wait: 0, busy: 0, gross: 0, exposure: 0, lent: 0,
      apr, renew: x.renew !== false, high: !!x.high, active: [], head: 0,
      duration: Math.min(days * DAY, (x.high ? o.highHours : o.hours) * HOUR)}
  })
  requireThat(sum <= 100 + 1e-9, 'Total allocation exceeds 100%')
  return legs
}

// A loan in one leg always has the same simulated duration. FIFO order is enough.
function release(b, t) {
  while (b.head < b.active.length && b.active[b.head][0] <= t) {
    const [due, q] = b.active[b.head++]
    b.busy -= q
    b.wait += q
    if (b.renew && b.wait >= MIN - 1e-8 && b.active[b.head]?.[0] !== due) {
      b.live += b.wait
      b.wait = 0
    }
  }
}

const curves = new WeakMap()
function integral(m) {
  if (curves.has(m)) return curves.get(m)
  const rows = m.hours
  const cumulative = [0]
  for (let i = 1; i < rows.length; ++i) {
    cumulative.push(cumulative[i - 1] + (rows[i][0] - rows[i - 1][0]) * rows[i - 1][1])
  }
  function at(t) {
    let l = 0, r = rows.length
    while (l + 1 < r) {
      const mid = (l + r) >> 1
      if (rows[mid][0] <= t) l = mid
      else r = mid
    }
    return cumulative[l] + (t - rows[l][0]) * rows[l][1]
  }
  const area = (a, b) => at(b) - at(a)
  curves.set(m, area)
  return area
}

function replay(m, plan, params = {}, detail = false) {
  const o = options(m, params)
  const legs = setup(plan, o, m.levels)
  const floating = legs.filter(b => b.floating)
  const fixed = legs.filter(b => !b.floating).sort((a, b) => a.apr - b.apr)
  const end = (m.days - o.skip) * DAY
  const begin = end - o.days * DAY
  const start = o.carry ? 0 : begin
  const factor = 1 - o.feePct / 100
  const frr = integral(m)
  const base = midnight(m.start)
  const dayRows = detail ? Array.from({length: o.days}, (_, j) => ({
    date: dateString(base + begin + j * DAY), net: 0, utilizationPct: 0
  })) : null
  let gross = 0, exposure = 0, extremeNet = 0
  for (const [s, term, tag, band, unit] of m.events) {
    if (s < start) continue
    const at = s + o.lag
    if (s >= end) break
    if ((o.dropExtremes && band >= 100) || (o.narrow && tag === 'V')) continue
    const isFloat = tag !== 'F'
    let left = unit * (isFloat ? o.floatSharePct : o.fixedSharePct)
    for (const leg of isFloat ? floating : fixed) {
      if (left <= NEAR_ZERO) break
      if (term > leg.days || (o.exactTerm && term !== leg.days)) continue
      if (!isFloat && band < leg.apr) break
      // Capital returned during the latency cannot be used by this earlier print.
      release(leg, s)
      const q = Math.min(leg.live, left)
      if (q <= 1e-8) continue
      left -= q
      leg.live -= q
      leg.busy += q
      requireThat(leg.busy <= leg.cap + 1e-5 && left >= -NEAR_ZERO, 'Capacity invariant failed')
      const due = at + leg.duration
      leg.active.push([due, q])
      const a = Math.max(begin, at), b = Math.min(end, due)
      if (a >= b) continue
      const interest = (u, v) => q * (isFloat ? frr(u, v) : leg.apr * (v - u)) / (100 * YEAR)
      const value = interest(a, b)
      gross += value
      exposure += q * (b - a)
      leg.gross += value
      leg.exposure += q * (b - a)
      leg.lent += q
      if (band >= 100) extremeNet += value * factor
      if (detail) {
        for (let p = a; p < b;) {
          const j = Math.floor((p - begin) / DAY)
          const next = Math.min(b, begin + (j + 1) * DAY)
          dayRows[j].net += interest(p, next) * factor
          dayRows[j].utilizationPct += q * (next - p) * 100 / (DAY * o.capital)
          p = next
        }
      }
    }
  }
  const net = gross * factor
  const totals = legs.map(leg => {
    release(leg, end)
    requireThat(Math.abs(leg.live + leg.wait + leg.busy - leg.cap) < Math.max(0.00001, leg.cap * 1e-10),
      'Balance invariant failed')
    return {name: leg.name, kind: leg.floating ? 'frr' : 'fixed', days: leg.days, renew: leg.renew,
      aprPct: leg.floating ? null : leg.apr, high: leg.high, capital: leg.cap, lentTouchingWindow: leg.lent,
      endingInUse: Math.max(0, leg.busy), endingOffered: leg.live, endingCash: leg.wait,
      net: leg.gross * factor, utilizationPct: leg.exposure * 100 / (end - begin) / leg.cap}
  })
  const utilizationPct = exposure / o.capital / (end - begin) * 100
  requireThat(utilizationPct <= 100 + 1e-8 && net >= -1e-7, 'Inconsistent results')
  const sum = a => a.reduce((n, b) => n + b.capital, 0)
  return {
    simulation: true, symbol: m.symbol, start: dateString(base + begin), endExclusive: dateString(base + end),
    assumptions: o, gross, fee: gross - net, net, utilizationPct, returnPct: net / o.capital * 100,
    netAprPct: net * YEAR / ((end - begin) * o.capital) * 100,
    inUseNetAprPct: exposure ? net * YEAR / exposure * 100 : null,
    extremeNet, longCapital: sum(totals.filter(b => b.days > 30)), reserve: Math.max(0, o.capital - sum(totals)),
    legs: totals, ...(detail ? {daily: dayRows} : {})
  }
}

function rank(m, params = {}, overrides = {}) {
  requireThat(m.days >= 30, 'Ranking needs 30 complete days')
  const opts = [{...params, days: 7}, {...params, days: 7, dropExtremes: true},
    {...params, days: 30}, {...params, days: 30, dropExtremes: true}]
  function measure(plan) {
    const [w, d, month, stress] = opts.map(o => replay(m, plan, o))
    return {weeklyNet: w.net, weeklyAprPct: w.netAprPct, weeklyWithoutExtremePct: d.netAprPct,
      monthAprPct: month.netAprPct, monthWithoutExtremePct: stress.netAprPct, longCapital: w.longCapital}
  }
  const benchmark = measure(preset('frr', overrides))
  const rows = []
  const excluded = []
  const excludedByLongCap = []
  const terms = {floatDays: overrides.floatDays ?? 30, fixedDays: overrides.fixedDays ?? 120,
    regularAprPct: overrides.regular ?? 14.1985, highAprPct: overrides.high ?? 182.5,
    maxLongPct: numeric(overrides.maxLongPct ?? 100, 'maxLongPct', 0, 100)}
  for (let f = 30; f <= 90; f += 10) {
    for (let h = 0; h <= Math.min(30, 100 - f); h += 5) {
      const weights = [f, 100 - f - h, h]
      if (weights.some(x => x && x * (params.capital ?? 500000) / 100 < MIN)) {
        excluded.push(weights)
        continue
      }
      if (terms.fixedDays > 30 && 100 - f > terms.maxLongPct) {
        excludedByLongCap.push(weights)
        continue
      }
      const result = measure(mix(weights, overrides.regular, overrides.high, overrides.fixedDays, overrides.floatDays))
      const passes = ['weeklyAprPct', 'weeklyWithoutExtremePct', 'monthAprPct']
        .every(k => result[k] > benchmark[k] + 1e-9)
      rows.push({weights, ...result, passes})
    }
  }
  rows.sort((a, b) => b.weeklyNet - a.weeklyNet || a.longCapital - b.longCapital)
  const filtered = rows.filter(x => x.passes)
  return {simulation: true, symbol: m.symbol, start: m.start, endExclusive: m.endExclusive,
    terms, assumptions: options(m, {...params, days: 7}), benchmark, passed: filtered.length,
    winner: filtered[0] ?? null, excludedBelowMinimum: excluded, excludedByLongCap, rows}
}

module.exports = {mix, presets, preset, options, replay, rank, integral}

'use strict'

// Public reads only. Values used for the backtest are capacity estimates, not live orders.
const fs = require('node:fs')
const zlib = require('node:zlib')
const {DAY, HOUR, LEVELS, args, requireThat, midnight, dateString, numeric, validate, readJSON} = require('./common.cjs')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

function makeWindow(symbol, days, lastDay) {
  requireThat(['fUSD', 'fUST'].includes(symbol), 'Use fUST (USDT) or fUSD (USD)')
  numeric(days, 'days', 1, 30, true)
  const end = midnight(lastDay) + DAY
  return {symbol, days, start: end - days * DAY, end}
}

function compile({trades, bars, frr}, window, extra = []) {
  const {symbol, days, start, end} = window
  const levels = [...new Set([...LEVELS, ...extra])].sort((a, b) => a - b)
  requireThat([trades, bars, frr].every(Array.isArray), 'Need trades, bars and frr arrays')
  const hourly = frr.map(x => [numeric(x.timestamp, 'FRR timestamp', 0, Number.MAX_SAFE_INTEGER, true),
    numeric(x.rate, 'FRR rate', 0, Number.MAX_SAFE_INTEGER)])
    .filter(([t]) => t >= start - HOUR && t < end).sort((a, b) => a[0] - b[0])
  requireThat(hourly.length && hourly[0][0] <= start && hourly.at(-1)[0] >= end - HOUR,
    'Missing FRR history at a window boundary. Supply a complete local snapshot.')
  for (let i = 0; i < hourly.length; i++) {
    const [t, r] = hourly[i]
    requireThat(Number.isInteger(t) && Number.isFinite(r) && r >= 0 &&
      (!i || t - hourly[i - 1][0] === HOUR), 'Missing or invalid hourly FRR near ' + t)
  }
  const hours = hourly.filter(([t], i) => t > start || !hourly[i + 1] || hourly[i + 1][0] > start)
    .map(([t, r]) => [Math.max(0, t - start), r])
  const n = days * 24
  const observed = new Float64Array(n)
  const expected = new Map()
  for (const bar of bars) {
    requireThat(Array.isArray(bar) && Number.isSafeInteger(bar[0]), 'Missing candle timestamp')
    const pos = (bar[0] / 1000 - start) / HOUR
    if (pos < 0 || pos >= n) continue
    requireThat(Number.isInteger(pos) && !expected.has(pos) && Number.isFinite(bar[5]) && bar[5] >= 0, 'Invalid 1h candle')
    expected.set(pos, bar[5])
  }
  requireThat(expected.size === n, 'Missing hourly volume bars. Do not assume gaps are zero.')
  const events = []
  const count = Array.from({length: days}, () => [0, 0])
  const seen = new Set()
  let j = 0
  requireThat(trades.every(x => Array.isArray(x) && Number.isSafeInteger(x[1])), 'Missing trade timestamp')
  const rows = trades.filter(x => x[1] >= start * 1000 && x[1] < end * 1000)
  rows.sort((a, b) => a[1] - b[1] || a[0] - b[0])
  for (const [id, ms, amount, rate, period] of rows) {
    requireThat(Number.isSafeInteger(id) && !seen.has(id) && Number.isInteger(ms) &&
      Number.isFinite(amount) && amount !== 0 && Number.isFinite(rate) && rate >= 0 &&
      Number.isInteger(period) && period >= 2 && period <= 120, 'Duplicate or invalid trade ' + id)
    seen.add(id)
    const s = (ms - start * 1000) / 1000
    const day = Math.floor(s / DAY)
    count[day][0]++
    observed[Math.floor(s / HOUR)] += Math.abs(amount)
    if (amount > 0) continue
    count[day][1]++
    while (j + 1 < hours.length && hours[j + 1][0] <= s) ++j
    const apr = rate * 36500
    const gap = Math.abs(apr - hours[j][1])
    let tag, level
    if (gap <= 0.050000001 && period <= 30) {
      tag = gap <= 0.005000001 ? 'N' : 'V'
      level = apr >= 100 - 1e-9 ? 100 : 0
    } else if (gap > 0.100000001 && apr >= levels[0] - 1e-9) {
      tag = 'F'
      level = levels.findLast(x => x <= apr + 1e-9)
    } else continue
    const prev = events.at(-1)
    // Keep order between different classes within a second. No execution IDs are exported.
    if (prev && prev[0] === s && prev[1] === period && prev[2] === tag && prev[3] === level) {
      prev[4] += -amount * 0.01
    } else events.push([s, period, tag, level, -amount * 0.01])
  }
  let maxError = 0
  for (let h = 0; h < n; h++) {
    const err = Math.abs(observed[h] - expected.get(h))
    maxError = Math.max(err, maxError)
    requireThat(err <= Math.max(0.00001, expected.get(h) * 1e-11), 'Volume mismatch in hour ' + h + ' by ' + err)
  }
  for (const e of events) e[4] = Number(e[4].toFixed(10))
  return validate({schema: 'bitfinex-funding/capacity-v1', symbol, days, start: dateString(start),
    endExclusive: dateString(end), levels, countsByDay: count, hoursChecked: n,
    maxVolumeError: Number(maxError.toPrecision(6)), hours, events})
}

let previous = 0
async function get(url) {
  for (let attempt = 1; attempt <= 3; ++attempt) {
    await pause(Math.max(0, previous + 4400 - Date.now()))
    previous = Date.now()
    try {
      const res = await fetch(url, {signal: AbortSignal.timeout(30000), redirect: 'error'})
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const data = await res.json()
      requireThat(Array.isArray(data) && data[0] !== 'error', 'Unexpected API response')
      return data
    } catch (e) {
      if (attempt === 3) throw e
      console.error('Read failed. Retrying public request', attempt, e.message)
      await pause(e.message.includes('429') ? 90000 : attempt * 5000)
    }
  }
}

async function pages(startMs, endMs, request, limit = 10000) {
  const output = []
  let right = endMs
  while (right > startMs) {
    const part = await request(startMs, right - 1)
    requireThat(part.length <= limit && part.every((x, i) => Number.isSafeInteger(x[1]) &&
      x[1] >= startMs && x[1] < right && (!i || x[1] <= part[i - 1][1])), 'Invalid trade page')
    if (part.length < limit) {
      output.push(...part)
      break
    }
    const last = part.at(-1)[1]
    requireThat(last < part[0][1], 'Too many trades in one millisecond. Cannot safely paginate.')
    output.push(...part.filter(x => x[1] > last))
    right = last + 1
  }
  return output
}

async function download(w) {
  const {symbol, start, end, days} = w
  requireThat(end <= Date.now() / 1000, 'Request complete Beijing days only')
  const base = 'https://api-pub.bitfinex.com/v2/'
  const n = Math.ceil((Date.now() / 1000 - start) / HOUR) + 4
  const frr = await get('https://api.bitfinex.com/v1/lends/' + symbol.slice(1) + '?limit_lends=' + n)
  requireThat(frr.some(x => +x.timestamp <= start), 'Public FRR history too short. Use --source with a complete archive.')
  const range = '?start=' + start * 1000 + '&end=' + (end * 1000 - 1)
  const bars = await get(base + 'candles/trade:1h:' + symbol + ':a120:p2:p120/hist' +
    range + '&sort=1&limit=' + (days * 24))
  let page = 0
  const trades = await pages(start * 1000, end * 1000, (lo, hi) => {
    console.error('Reading public trade page', ++page, symbol)
    return get(base + 'trades/' + symbol + '/hist?start=' + lo + '&end=' + hi + '&limit=10000&sort=-1')
  })
  return {trades, bars, frr}
}

async function main() {
  const o = args(process.argv.slice(2), ['symbol', 'days', 'through', 'source', 'out', 'extra-apr'], ['help'])
  if (o.help) {
    console.log('node scripts/market.cjs --symbol fUST --through YYYY-MM-DD --days 30 --out example.json.gz [--source archive.json.gz] [--extra-apr 12.34,16.8]')
    return
  }
  requireThat(o.out && o.out.endsWith('.json.gz') && !fs.existsSync(o.out), 'Specify a new --out path ending in .json.gz')
  const w = makeWindow(o.symbol || 'fUST', numeric(o.days ?? 7, 'days', 1, 30, true), o.through)
  const extra = o['extra-apr'] ? o['extra-apr'].split(',').map(x => numeric(x, 'extra APR', 0.00001, 100000)) : []
  const raw = o.source ? readJSON(o.source) : await download(w)
  if (o.source) requireThat(raw.symbol === w.symbol, 'Local snapshot symbol does not match')
  const tape = compile(raw, w, extra)
  const out = zlib.gzipSync(JSON.stringify(tape), {level: 9})
  fs.writeFileSync(o.out, out, {flag: 'wx'})
  const {hours, events, countsByDay, ...summary} = tape
  console.log(JSON.stringify({...summary, trades: countsByDay.reduce((n, x) => n + x[0], 0), groups: events.length}))
}

if (require.main === module) main().catch(e => {console.error(e.message); process.exitCode = 1})
module.exports = {makeWindow, compile, pages}

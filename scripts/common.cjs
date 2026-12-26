'use strict'

const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const DAY = 86400
const HOUR = 3600
const YEAR = 365 * DAY
const DEFAULT_DATA = path.join(__dirname, '..', 'data', 'fust-2026-12-26.json.gz')
const LEVELS = [11.77, 11.8, 12, 12.045, 12.5, 12.775, 13, 13.5, 14, 14.1985, 14.2,
  14.235, 14.5635, 14.6, 15, 16, 18, 18.2135, 20, 25, 36.5, 73, 100, 109.5, 146,
  182.5, 219, 255.5]

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

function args(tokens, valued, flags = []) {
  const out = Object.create(null)
  for (let i = 0; i < tokens.length; i++) {
    const key = tokens[i].slice(2)
    requireThat(tokens[i].startsWith('--') && (valued.includes(key) || flags.includes(key)),
      'Unknown argument: ' + tokens[i])
    requireThat(!(key in out), 'Duplicate flag: --' + key)
    if (flags.includes(key)) out[key] = true
    else {
      const x = tokens[++i]
      requireThat(x && x.trim() && !x.startsWith('--'), 'Missing value for --' + key)
      out[key] = x
    }
  }
  return out
}

function numeric(value, name, min, max, int = false) {
  const n = Number(value)
  requireThat((typeof value === 'number' || (typeof value === 'string' &&
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()))) &&
    Number.isFinite(n) && n >= min && n <= max && (!int || Number.isInteger(n)),
    name + ' must be ' + (int ? 'an integer ' : '') + 'in [' + min + ', ' + max + ']')
  return n
}

function dateString(t) {
  return new Date((t + 8 * HOUR) * 1000).toISOString().slice(0, 10)
}

function midnight(date) {
  const t = Date.parse(date + 'T00:00:00+08:00') / 1000
  requireThat(Number.isFinite(t) && dateString(t) === date, 'Expected a valid YYYY-MM-DD date in UTC+08')
  return t
}

function readJSON(filename) {
  const bytes = fs.readFileSync(filename)
  const body = filename.endsWith('.gz') ? zlib.gunzipSync(bytes, {maxOutputLength: 256 * 1024 * 1024}) : bytes
  return JSON.parse(body.toString('utf8').replace(/^\uFEFF/, ''))
}

function validate(m) {
  requireThat(m.schema === 'bitfinex-funding/capacity-v1' && ['fUST', 'fUSD'].includes(m.symbol), 'Bad input schema or symbol')
  numeric(m.days, 'days', 1, 30, true)
  const start = midnight(m.start)
  requireThat(m.endExclusive === dateString(start + DAY * m.days), 'Date range does not match days')
  requireThat(Array.isArray(m.levels) && m.levels.includes(100) && m.levels.every((x, i, a) =>
    Number.isFinite(x) && x > 0 && (!i || x > a[i - 1])), 'Invalid APR levels')
  const end = m.days * DAY
  requireThat(m.hours[0][0] === 0 && end - m.hours.at(-1)[0] <= HOUR &&
    m.hours.every(([t, r], i, a) => Number.isInteger(t) && t >= 0 && t < end && Number.isFinite(r) &&
      r >= 0 && (i === 0 || (t > a[i - 1][0] && t - a[i - 1][0] <= HOUR))), 'FRR not continuous')
  const cuts = new Set(m.levels)
  requireThat(Array.isArray(m.events) && m.events.every(([s, p, tag, rate, q], i, a) =>
    Number.isFinite(s) && s >= 0 && s < end && (!i || s >= a[i - 1][0]) &&
    Number.isInteger(p) && p >= 2 && p <= 120 && ['F', 'V', 'N'].includes(tag) &&
    (tag === 'F' ? cuts.has(rate) : p <= 30 && (rate === 0 || rate === 100)) &&
    Number.isFinite(q) && q > 0), 'Invalid or unsorted capacity event')
  return m
}

function load(filename = DEFAULT_DATA) {
  return validate(readJSON(filename))
}

module.exports = {DAY, HOUR, YEAR, DEFAULT_DATA, LEVELS, requireThat, numeric, args, dateString,
  midnight, readJSON, validate, load}

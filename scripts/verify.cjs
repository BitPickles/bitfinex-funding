'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {load, DEFAULT_DATA} = require('./common.cjs')
const {preset, mix, replay, rank} = require('./engine.cjs')
const data = path.resolve(__dirname, '../data')

function hash(p) {
  return createHash('sha256').update(fs.readFileSync(p)).digest('hex')
}

// The regression tables below contain no quoted delimiters. Do not use this for arbitrary CSVs.
function rows(file) {
  const lines = fs.readFileSync(path.join(data, file + '.csv'), 'utf8').trimEnd().split(/\r?\n/)
  const fields = lines.shift().split(',')
  return lines.map(line => {
    const v = line.split(',')
    assert.equal(v.length, fields.length)
    return Object.fromEntries(fields.map((f, i) => [f, v[i]]))
  })
}

function plan(code) {
  if (code === 'FRR') return preset('frr')
  if (code === '14%') return preset('fixed14')
  if (code === '0.70%日息') return preset('peak70')
  return mix(code.split('比'))
}

let fields = 0
function near(a, b, tol = 1e-6, label = '') {
  assert(Number.isFinite(a) && Number.isFinite(+b) && Math.abs(a - +b) < tol, label + ' ' + a + ' != ' + b)
  fields++
}

function verify() {
  const index = require('../data/catalog.json')
  assert.equal(index.length, new Set(index.map(r => r.file)).size)
  for (const r of index) {
    assert(!path.isAbsolute(r.file) && !r.file.includes('..'))
    assert.equal(hash(path.join(data, r.file)), r.sha256, r.file)
  }
  assert.equal(hash(DEFAULT_DATA), '3e15ed8264ef7eba13317b5b14f73ceecb098d02df50b0c35ea599960a78db86')
  const m = load()
  assert.equal(m.hoursChecked, 720)
  assert.equal(m.countsByDay.reduce((s, x) => s + x[0], 0), 446931)
  assert.deepEqual(m.countsByDay.slice(-7).reduce((s, x) => [s[0] + x[0], s[1] + x[1]], [0, 0]), [80036, 77340])
  let runs = 0
  const periods = {'本周': {}, '前23天': {days: 23, skip: 7}, '整月': {days: 30}, '去掉市场年化100及以上': {dropExtremes: true}}
  for (const file of ['weights','quotes']) {
    for (const r of rows('term-study/' + file)) {
      const p = file === 'weights' ? mix([r.浮动仓/5000, r.普通固定仓/5000, r.高价仓/5000])
        : mix([0,100,0], +r.毛年化百分比, 182.5, +r.挂单期限)
      assert(Object.hasOwn(periods, r.情景))
      const q = replay(m, p, {...periods[r.情景], sharePct: +r.假设获配百分比})
      near(q.net, r.净息USDT, 0.000006, file + ' interest')
      near(q.netAprPct, r.全本金净年化百分比, 0.000006, file + ' APR')
      near(q.utilizationPct, r.资金利用率百分比, 0.000006, file + ' utilization')
      runs++
    }
  }

  const scenarios = {
    七日:{}, 去极端七日:{dropExtremes:true}, 三十日:{days:30}, 去极端三十日:{days:30,dropExtremes:true},
    前23日:{days:23,skip:7}, 已有仓位七日:{carry:true}, 高价只借1h:{highHours:1}, 高价只借24h:{highHours:24},
    全借24h:{hours:24}, 全借7天:{hours:168}, '获配1%':{sharePct:1}, '获配5%':{sharePct:5}, '获配10%':{sharePct:10},
    '去极端获配1%':{dropExtremes:true,sharePct:1}, '去极端获配5%':{dropExtremes:true,sharePct:5},
    'FRR只获配0.5%':{floatSharePct:0.5}, 'FRR获配0%':{floatSharePct:0}, 长单获配减半:{fixedSharePct:1},
    期限标签严格:{exactTerm:true}, FRR识别收窄:{narrow:true}
  }
  const rolling = rows('results/rolling')
  const daily = rows('results/daily')
  const cases = rows('results/comparison')
  assert.equal(cases.length, 46)
  assert.equal(rolling.length, 24)
  for (const r of cases) {
    const key = r.浮动普通高价占比
    const p = plan(key)
    for (const [tag, x] of Object.entries(scenarios)) {
      const result = replay(m, p, x, tag === '七日')
      near(result.netAprPct, r[tag], 1e-6, key + ' ' + tag)
      if (tag === '七日') {
        near(result.net, r.七天净息USDT)
        near(result.utilizationPct, r.利用率百分比)
        for (const line of daily.filter(a => a.策略 === key)) {
          const day = result.daily.find(d => d.date === line.日期)
          near(day.net, line.净息)
          near(day.utilizationPct, line.利用率)
        }
        near(result.daily.reduce((a,b) => a + b.net, 0), result.net)
        near(result.legs.reduce((a,b) => a + b.net, 0), result.net)
      }
      runs++
    }
    let wins = 0, losses = 0, over = 0
    for (const [i, record] of rolling.entries()) {
      const w = replay(m, p, {skip: 23 - i})
      assert.equal(w.start, record.起始日期)
      near(w.netAprPct, record[key], 1e-6, key + ' rolling')
      if (w.netAprPct - record.FRR > 1e-8) wins++
      if (w.netAprPct - record.FRR < -1e-8) losses++
      if (w.netAprPct > 10) over++
      runs++
    }
    near(wins, r.滚动周胜出次数)
    near(losses, r.滚动周落后次数)
    near(over, r.滚动周过10次数)
  }
  for (const row of rows('results/price-sensitivity')) {
    const p = mix([80,10,10],14.1985,Math.round(3650 * row.高价档日利率百分比) / 10)
    for (const [key, cfg] of Object.entries({前23天:{days:23,skip:7},最近七天:{},三十天:{days:30},七天不含极端成交:{dropExtremes:true}})) {
      for (const sharePct of [1,2]) {
        const q = replay(m,p,{...cfg,sharePct})
        near(q.netAprPct, row[key + '获配' + sharePct + '%'], 0.000006)
        near(q.legs.find(b => b.high).net, row[key + '高价净息' + sharePct + '%'], 0.005001)
        runs++
      }
    }
  }
  const outcome = rank(m)
  assert.equal(outcome.rows.length, 43)
  assert.equal(outcome.passed, 5)
  assert.deepEqual(outcome.winner.weights, [80,10,10])
  console.log('PASS | ' + index.length + ' CSV hashes | ' + runs + ' replays | ' + fields + ' numeric checks | 5 of 43 pass')
}

if (require.main === module) verify()

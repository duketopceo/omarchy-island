'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Stats = require('../SystemStats.js')

test('parsePowerProfilesctl detects placeholder drivers and keeps current string', () => {
  const list = [
    '  balanced:',
    '    PlatformDriver:\tplaceholder',
    '',
    '* power-saver:',
    '    PlatformDriver:\tplaceholder'
  ].join('\n')
  const p = Stats.parsePowerProfilesctl(list, 'power-saver\n')
  assert.equal(p.listAvailable, true)
  assert.equal(p.placeholder, true)
  assert.deepEqual(p.profiles, ['balanced', 'power-saver'])
  assert.equal(p.current, 'power-saver')
  assert.equal(p.currentFromList, 'power-saver')

  const real = Stats.parsePowerProfilesctl([
    '* balanced:',
    '    CpuDriver: intel_pstate',
    '    PlatformDriver: platform_profile',
    '',
    '  power-saver:',
    '    CpuDriver: intel_pstate',
    '    PlatformDriver: platform_profile'
  ].join('\n'), 'balanced\n')
  assert.equal(real.placeholder, false)
  assert.equal(real.current, 'balanced')
})

test('parsePowerProfilesctl rejects an error-shaped get line and falls back to list star', () => {
  const list = '  balanced:\n    CpuDriver: intel_pstate\n\n* power-saver:\n    CpuDriver: intel_pstate\n'
  const p = Stats.parsePowerProfilesctl(list, 'Failed to communicate with daemon\n')
  assert.equal(p.current, 'power-saver')
  const empty = Stats.parsePowerProfilesctl('', 'power-saver')
  assert.equal(empty.listAvailable, false)
  assert.equal(empty.placeholder, null)
  assert.equal(empty.current, 'power-saver')
})

test('powerProfileModel hides switches for placeholder but shows reported current', () => {
  const placeholder = Stats.powerProfileModel({
    available: true,
    state: 'placeholder',
    placeholder: true,
    switchable: false,
    current: { available: true, value: 'power-saver' },
    profiles: { available: true, values: ['balanced', 'power-saver'] }
  })
  assert.equal(placeholder.available, true)
  assert.equal(placeholder.showSwitches, false)
  assert.equal(placeholder.currentText, 'power-saver')

  const real = Stats.powerProfileModel({
    available: true,
    state: 'ready',
    placeholder: false,
    switchable: true,
    current: { available: true, value: 'balanced' },
    profiles: { available: true, values: ['balanced', 'power-saver'] }
  })
  assert.equal(real.showSwitches, true)
  assert.deepEqual(real.profiles, ['balanced', 'power-saver'])

  const unavailable = Stats.powerProfileModel({
    available: false,
    state: 'unavailable',
    placeholder: null,
    switchable: false,
    current: { available: false, value: null },
    profiles: { available: false, values: [] }
  })
  assert.equal(unavailable.available, false)
  assert.equal(unavailable.showSwitches, false)
  assert.equal(unavailable.currentText, '')
})

test('batteryRows shows valid facts with units and hides missing ones', () => {
  const battery = {
    available: true,
    fields: {
      percent: { available: true, value: 36 },
      status: { available: true, value: 'Discharging' },
      chargePower: { available: true, value: -19.181 },
      timeRemaining: { available: true, value: 5400, direction: 'toEmpty' },
      health: { available: true, value: 82.1486 },
      cycles: { available: true, value: 316 }
    }
  }
  const rows = Stats.batteryRows(battery)
  assert.deepEqual(rows.map(r => r.key),
    ['percent', 'status', 'chargePower', 'timeRemaining', 'health', 'cycles'])
  const byKey = Object.fromEntries(rows.map(r => [r.key, r]))
  assert.equal(byKey.percent.text, '36%')
  assert.equal(byKey.status.text, 'Discharging')
  assert.equal(byKey.chargePower.text, '-19.2 W')
  assert.equal(byKey.timeRemaining.label, 'Time remaining')
  assert.equal(byKey.timeRemaining.text, '1h 30m')
  assert.equal(byKey.health.text, '82.1%')
  assert.equal(byKey.cycles.text, '316')

  const partial = Stats.batteryRows({
    available: true,
    fields: {
      percent: { available: true, value: 80 },
      status: { available: true, value: 'Charging' },
      chargePower: { available: true, value: 12.5 },
      timeRemaining: { available: true, value: 1800, direction: 'toFull' },
      health: { available: false, value: null, reason: 'missing' },
      cycles: { available: false, value: null, reason: 'malformed' }
    }
  })
  assert.deepEqual(partial.map(r => r.key), ['percent', 'status', 'chargePower', 'timeRemaining'])
  const pByKey = Object.fromEntries(partial.map(r => [r.key, r]))
  assert.equal(pByKey.chargePower.text, '12.5 W')
  assert.equal(pByKey.timeRemaining.label, 'Time to full')
  assert.equal(pByKey.timeRemaining.text, '30m')

  assert.deepEqual(Stats.batteryRows({ available: false, fields: {} }), [])
  assert.deepEqual(Stats.batteryRows(null), [])
})

test('format helpers use real units, signs, and bounded labels', () => {
  assert.equal(Stats.formatPercent(82.1486), '82.1%')
  assert.equal(Stats.formatPercent(36), '36%')
  assert.equal(Stats.formatPercent(NaN), '')
  assert.equal(Stats.formatPower(-19.181), '-19.2 W')
  assert.equal(Stats.formatPower(12.5), '12.5 W')
  assert.equal(Stats.formatPower(0), '0.0 W')
  assert.equal(Stats.formatDuration(5400), '1h 30m')
  assert.equal(Stats.formatDuration(3600), '1h')
  assert.equal(Stats.formatDuration(30), '30s')
  assert.equal(Stats.formatDuration(0), '')
  assert.equal(Stats.formatBytes(1024), '1 KiB')
  assert.equal(Stats.formatBytes(1536), '1.5 KiB')
})

test('visible series is bounded, keeps unavailable gaps, and resets on page exit', () => {
  let series = Stats.initialSeries(3)
  assert.deepEqual(series, { limit: 3, cpu: [], memory: [] })
  const snap = (t, cpu, mem) => ({
    timestamp: t,
    cpu: { usage: { available: cpu !== null, value: cpu } },
    memory: { fields: { percent: { available: mem !== null, value: mem } } }
  })
  series = Stats.appendSample(series, snap(1, 25, 50))
  series = Stats.appendSample(series, snap(2, null, 60))
  series = Stats.appendSample(series, snap(3, 10, null))
  series = Stats.appendSample(series, snap(4, 30, 70))
  assert.equal(series.cpu.length, 3)
  assert.deepEqual(series.cpu.map(p => p.t), [2, 3, 4])
  assert.deepEqual(series.cpu.map(p => p.value), [null, 10, 30])
  assert.deepEqual(series.memory.map(p => p.value), [60, null, 70])

  const reset = Stats.resetSeries(series)
  assert.deepEqual(reset, { limit: 3, cpu: [], memory: [] })
})

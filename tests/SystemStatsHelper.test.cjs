'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const helper = path.join(__dirname, '..', 'bin', 'island-system-stats')

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'island-stats-'))
  fs.mkdirSync(path.join(root, 'proc'), { recursive: true })
  fs.mkdirSync(path.join(root, 'sys', 'class', 'power_supply'), { recursive: true })
  return root
}

function writeFile(root, rel, text) {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

function writeBattery(root, name, values) {
  const base = path.join(root, 'sys', 'class', 'power_supply', name)
  fs.mkdirSync(base, { recursive: true })
  writeFile(root, path.join('sys', 'class', 'power_supply', name, 'type'), 'Battery\n')
  for (const [key, value] of Object.entries(values)) {
    writeFile(root, path.join('sys', 'class', 'power_supply', name, key), String(value) + '\n')
  }
}

function writeScript(root, name, body) {
  const file = path.join(root, 'bin', name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '#!/bin/sh\n' + body + '\n', { mode: 0o755 })
  fs.chmodSync(file, 0o755)
}

function run(root, state, now = 1000, extra = []) {
  const args = [helper, '--root', root, '--state', state, '--now', String(now), ...extra]
  return JSON.parse(execFileSync('python3', args, { encoding: 'utf8' }))
}

function runEnv(root, state, now = 1000, extra = []) {
  const env = { ...process.env, ISLAND_SYSTEM_STATS_ROOT: root, ISLAND_SYSTEM_STATS_STATE: state }
  const args = [helper, '--now', String(now), ...extra]
  return JSON.parse(execFileSync('python3', args, { encoding: 'utf8', env }))
}

test('CPU first sample warms and the next computes a wrapped delta', () => {
  const root = fixture()
  const state = path.join(root, 'state.json')
  try {
    writeFile(root, 'proc/stat', [
      'cpu  4294967290 0 0 4294967290 0 0 0 0 0 0',
      'cpu0 4294967290 0 0 4294967290 0 0 0 0 0 0',
      'cpu1 200 0 0 200 0 0 0 0 0 0'
    ].join('\n'))
    const first = run(root, state, 1000)
    assert.equal(first.cpu.state, 'warming')
    assert.equal(first.cpu.available, false)
    assert.equal(first.cpu.usage.available, false)
    assert.equal(first.cpu.usage.value, null)
    assert.equal(first.cpu.usage.reason, 'baseline')
    assert.equal(first.cpu.cores[0].available, false)

    writeFile(root, 'proc/stat', [
      'cpu  5 0 0 5 0 0 0 0 0 0',
      'cpu0 5 0 0 5 0 0 0 0 0 0',
      'cpu1 300 0 0 300 0 0 0 0 0 0'
    ].join('\n'))
    const second = run(root, state, 2000)
    assert.equal(second.cpu.state, 'ready')
    assert.equal(second.cpu.available, true)
    assert.equal(second.cpu.usage.available, true)
    assert.equal(second.cpu.usage.value, 50)
    assert.deepEqual(second.cpu.cores.map(c => c.value), [50, 50])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('malformed /proc/stat line affects only that CPU metric', () => {
  const root = fixture()
  const state = path.join(root, 'state.json')
  try {
    writeFile(root, 'proc/stat', [
      'cpu  100 0 0 100 0 0 0 0',
      'cpu0 100 0 0 100 0 0 0 0',
      'cpu1 100 0 0 100 0 0 0 0'
    ].join('\n'))
    run(root, state, 1000)

    writeFile(root, 'proc/stat', [
      'cpu  garbage 0 0 100 0 0 0 0',
      'cpu0 150 0 0 150 0 0 0 0',
      'cpu1 100 0 0 100 0 0 0 0'
    ].join('\n'))
    const out = run(root, state, 2000)
    assert.equal(out.cpu.available, true)
    assert.equal(out.cpu.state, 'ready')
    assert.equal(out.cpu.usage.available, false)
    assert.equal(out.cpu.usage.value, null)
    assert.equal(out.cpu.usage.reason, 'malformed')
    const cpu0 = out.cpu.cores.find(c => c.id === 'cpu0')
    const cpu1 = out.cpu.cores.find(c => c.id === 'cpu1')
    assert.equal(cpu0.available, true)
    assert.equal(cpu0.value, 50)
    assert.equal(cpu1.available, false)
    assert.equal(cpu1.reason, 'no_ticks')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('malformed meminfo line affects only its metric and dependent values', () => {
  const root = fixture()
  const state = path.join(root, 'state.json')
  try {
    writeFile(root, 'proc/meminfo', [
      'MemTotal:       1000 kB',
      'MemAvailable:   notanumber kB',
      'MemFree:         500 kB'
    ].join('\n'))
    const bad = run(root, state, 1000)
    assert.equal(bad.memory.available, true)
    assert.equal(bad.memory.fields.total.available, true)
    assert.equal(bad.memory.fields.total.value, 1024000)
    assert.equal(bad.memory.fields.available.available, false)
    assert.equal(bad.memory.fields.available.reason, 'malformed')
    assert.equal(bad.memory.fields.used.available, false)
    assert.equal(bad.memory.fields.percent.available, false)
    assert.equal(bad.memory.fields.percent.value, null)

    writeFile(root, 'proc/meminfo', [
      'MemTotal:       1000 kB',
      'MemAvailable:   250 kB',
      'MemFree:        100 kB'
    ].join('\n'))
    const good = run(root, state, 2000)
    assert.equal(good.memory.available, true)
    assert.equal(good.memory.fields.total.value, 1024000)
    assert.equal(good.memory.fields.available.value, 256000)
    assert.equal(good.memory.fields.used.value, 768000)
    assert.equal(good.memory.fields.percent.value, 75)

    writeFile(root, 'proc/meminfo', [
      'MemTotal:       nope kB',
      'MemAvailable:   250 kB'
    ].join('\n'))
    const badTotal = run(root, state, 3000)
    assert.equal(badTotal.memory.fields.total.available, false)
    assert.equal(badTotal.memory.fields.total.reason, 'malformed')
    assert.equal(badTotal.memory.fields.available.available, true)
    assert.equal(badTotal.memory.fields.available.value, 256000)
    assert.equal(badTotal.memory.fields.used.available, false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('battery merge keeps one fact per key and fills cycles from UPower', () => {
  const root = fixture()
  const state = path.join(root, 'state.json')
  try {
    writeBattery(root, 'macsmc-battery', {
      capacity: 50,
      status: 'Discharging',
      power_now: -15000000,
      time_to_empty_now: 3600,
      energy_full: 80000000,
      energy_full_design: 100000000
    })
    writeScript(root, 'upower', `
if [ "$1" = "-e" ]; then
  printf '%s\\n' /org/freedesktop/UPower/devices/battery_macsmc_battery
elif [ "$1" = "-i" ]; then
  printf '%s\\n' \\
    '  native-path:          macsmc-battery' \\
    '  battery' \\
    '    present:             yes' \\
    '    state:               discharging' \\
    '    energy-rate:         15 W' \\
    '    time to empty:       1.0 hours' \\
    '    percentage:          50.0%' \\
    '    charge-cycles:       120' \\
    '    capacity:            80.0%'
fi`)
    const out = run(root, state, 1000)
    const b = out.battery
    assert.equal(b.available, true)
    assert.equal(b.name, 'macsmc-battery')
    assert.deepEqual(Object.keys(b.fields).sort(),
      ['chargePower', 'cycles', 'health', 'percent', 'status', 'timeRemaining'])
    assert.equal(b.fields.percent.value, 50)
    assert.equal(b.fields.percent.source, 'sysfs')
    assert.equal(b.fields.status.value, 'Discharging')
    assert.equal(b.fields.chargePower.value, -15)
    assert.equal(b.fields.chargePower.unit, 'W')
    assert.equal(b.fields.timeRemaining.value, 3600)
    assert.equal(b.fields.timeRemaining.direction, 'toEmpty')
    assert.equal(b.fields.health.value, 80)
    assert.equal(b.fields.cycles.value, 120)
    assert.equal(b.fields.cycles.source, 'upower')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('UPower alone supplies valid battery facts with units and signs', () => {
  const root = fixture()
  const state = path.join(root, 'state.json')
  try {
    writeScript(root, 'upower', `
if [ "$1" = "-e" ]; then
  printf '%s\\n' /org/freedesktop/UPower/devices/battery_macsmc_battery
elif [ "$1" = "-i" ]; then
  printf '%s\\n' \\
    '  native-path:          macsmc-battery' \\
    '  battery' \\
    '    present:             yes' \\
    '    state:               charging' \\
    '    energy-rate:         35.0 W' \\
    '    time to full:        30.0 minutes' \\
    '    percentage:          62.5%' \\
    '    charge-cycles:       42' \\
    '    capacity:            90%'
fi`)
    const out = run(root, state, 1000)
    const b = out.battery
    assert.equal(b.available, true)
    assert.equal(b.fields.percent.value, 62.5)
    assert.equal(b.fields.status.value, 'Charging')
    assert.equal(b.fields.chargePower.value, 35)
    assert.equal(b.fields.chargePower.unit, 'W')
    assert.equal(b.fields.timeRemaining.value, 1800)
    assert.equal(b.fields.timeRemaining.direction, 'toFull')
    assert.equal(b.fields.health.value, 90)
    assert.equal(b.fields.cycles.value, 42)
    for (const key of Object.keys(b.fields)) assert.equal(b.fields[key].source, 'upower')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('charging sign, malformed optional facts, and absent battery never fake values', () => {
  const root = fixture()
  const state = path.join(root, 'state.json')
  try {
    writeBattery(root, 'BAT0', {
      capacity: 101,
      status: 'Charging',
      power_now: 12500000,
      cycle_count: 'abc',
      time_to_full_now: ''
    })
    const out = run(root, state, 1000)
    const b = out.battery
    assert.equal(b.available, true)
    assert.equal(b.fields.percent.available, false)
    assert.equal(b.fields.percent.value, null)
    assert.equal(b.fields.status.value, 'Charging')
    assert.equal(b.fields.chargePower.value, 12.5)
    assert.equal(b.fields.chargePower.unit, 'W')
    assert.equal(b.fields.timeRemaining.available, false)
    assert.equal(b.fields.timeRemaining.value, null)
    assert.equal(b.fields.health.available, false)
    assert.equal(b.fields.health.value, null)
    assert.equal(b.fields.cycles.available, false)
    assert.equal(b.fields.cycles.reason, 'malformed')

    fs.rmSync(path.join(root, 'sys'), { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'sys', 'class', 'power_supply'), { recursive: true })
    const absent = run(root, state, 2000)
    assert.equal(absent.battery.available, false)
    assert.equal(absent.battery.state, 'absent')
    assert.equal(absent.battery.reason, 'no_battery')
    for (const field of Object.values(absent.battery.fields)) {
      assert.equal(field.available, false)
      assert.equal(field.value, null)
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('placeholder power profiles hide switches but keep the current string', () => {
  const root = fixture()
  const state = path.join(root, 'state.json')
  try {
    writeScript(root, 'powerprofilesctl', `
case "$1" in
  list)
    printf '%s\\n' \\
      '  balanced:' \\
      '    PlatformDriver: placeholder' \\
      '' \\
      '* power-saver:' \\
      '    PlatformDriver: placeholder'
    ;;
  get) printf '%s\\n' power-saver ;;
esac`)
    const p = run(root, state, 1000).powerProfiles
    assert.equal(p.available, true)
    assert.equal(p.state, 'placeholder')
    assert.equal(p.placeholder, true)
    assert.equal(p.switchable, false)
    assert.equal(p.current.available, true)
    assert.equal(p.current.value, 'power-saver')
    assert.equal(p.profiles.available, true)
    assert.deepEqual(p.profiles.values, ['balanced', 'power-saver'])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('real power profile backend is switchable and absent command is unavailable', () => {
  const root = fixture()
  const state = path.join(root, 'state.json')
  try {
    writeScript(root, 'powerprofilesctl', `
case "$1" in
  list)
    printf '%s\\n' \\
      '* balanced:' \\
      '    CpuDriver: intel_pstate' \\
      '    PlatformDriver: platform_profile' \\
      '' \\
      '  power-saver:' \\
      '    CpuDriver: intel_pstate' \\
      '    PlatformDriver: platform_profile'
    ;;
  get) printf '%s\\n' balanced ;;
esac`)
    const real = run(root, state, 1000).powerProfiles
    assert.equal(real.available, true)
    assert.equal(real.state, 'ready')
    assert.equal(real.placeholder, false)
    assert.equal(real.switchable, true)
    assert.equal(real.current.value, 'balanced')
    assert.deepEqual(real.profiles.values, ['balanced', 'power-saver'])

    fs.rmSync(path.join(root, 'bin'), { recursive: true, force: true })
    const missing = run(root, state, 2000).powerProfiles
    assert.equal(missing.available, false)
    assert.equal(missing.state, 'unavailable')
    assert.equal(missing.reason, 'missing')
    assert.equal(missing.placeholder, null)
    assert.equal(missing.switchable, false)
    assert.equal(missing.current.available, false)
    assert.equal(missing.profiles.available, false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('reset and env overrides restart CPU sampling from a fresh baseline', () => {
  const root = fixture()
  const state = path.join(root, 'env-state.json')
  try {
    writeFile(root, 'proc/stat', 'cpu  100 0 0 100 0 0 0 0\ncpu0 100 0 0 100 0 0 0 0\n')
    const first = runEnv(root, state, 1000)
    assert.equal(first.cpu.state, 'warming')
    writeFile(root, 'proc/stat', 'cpu  200 0 0 200 0 0 0 0\ncpu0 200 0 0 200 0 0 0 0\n')
    const second = runEnv(root, state, 2000)
    assert.equal(second.cpu.state, 'ready')
    assert.equal(second.cpu.usage.value, 50)

    const reset = runEnv(root, state, 3000, ['--reset'])
    assert.equal(reset.cpu.state, 'warming')
    assert.equal(reset.cpu.usage.available, false)
    assert.equal(reset.cpu.usage.value, null)

    writeFile(root, 'proc/stat', 'cpu  300 0 0 300 0 0 0 0\ncpu0 300 0 0 300 0 0 0 0\n')
    const after = runEnv(root, state, 4000)
    assert.equal(after.cpu.state, 'ready')
    assert.equal(after.cpu.usage.value, 50)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('fixture root never falls back to host proc, upower, or powerprofilesctl', () => {
  const root = fixture()
  const state = path.join(root, 'state.json')
  try {
    const out = run(root, state, 1000)
    assert.equal(out.cpu.available, false)
    assert.equal(out.cpu.reason, 'missing')
    assert.equal(out.memory.available, false)
    assert.equal(out.memory.reason, 'missing')
    assert.equal(out.battery.available, false)
    assert.equal(out.powerProfiles.available, false)
    assert.equal(out.powerProfiles.reason, 'missing')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

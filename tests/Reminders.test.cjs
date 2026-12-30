'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const Reminders = require('../Reminders.js')
const Reminder = require('../Reminder.js')

const NOW = Date.UTC(2026, 11, 29, 12, 0, 0)
const sec = ms => Math.floor(ms / 1000)

function showDoc(items, extra) {
  return JSON.stringify(Object.assign({
    count: items.length,
    active: items.length > 0,
    tooltip: items.length + ' reminders',
    reminders: items
  }, extra || {}))
}

function item(over) {
  return Object.assign({
    unit: 'omarchy-reminder-5m-1',
    timer: 'omarchy-reminder-5m-1.timer',
    minutes: 5,
    message: '',
    label: '5 min',
    remaining: '5 minutes',
    remainingSeconds: 300,
    at: sec(NOW) + 300,
    atTime: '12:05'
  }, over || {})
}

test('parse normalizes IDs, titles, status, dedupes, and keeps nearest pending first', () => {
  const doc = showDoc([
    item({ unit: 'omarchy-reminder-5m-1', message: 'Check oven', label: 'Check oven', at: sec(NOW) + 300 }),
    item({ unit: '', timer: 'omarchy-reminder-2m-2.timer', minutes: 2, label: '', message: '', at: sec(NOW) + 60, atTime: '12:01' }),
    item({ unit: 'omarchy-reminder-9m-3', minutes: 9, message: 'Fired', label: 'Fired', at: sec(NOW) - 10 }),
    item({ unit: 'omarchy-reminder-5m-1', message: 'Duplicate', at: sec(NOW) + 300 }),
    { unit: 'missing-at', minutes: 3 }
  ])
  const out = Reminders.parse(doc, NOW)
  assert.equal(out.ok, true)
  assert.equal(out.error, '')
  assert.equal(out.count, 2)
  assert.deepEqual(out.rows.map(r => r.id), ['omarchy-reminder-2m-2.timer', 'omarchy-reminder-5m-1'])
  assert.deepEqual(out.rows.map(r => r.title), ['2 min', 'Check oven'])
  assert.equal(out.rows[0].status, 'pending')
  assert.equal(out.rows[0].message, '')
  assert.equal(out.rows[1].remainingSeconds, 300)
  assert.equal(out.nearest.id, 'omarchy-reminder-2m-2.timer')
  assert.equal(out.items.length, 3)
  assert.equal(out.items[0].status, 'past')
  assert.equal(out.items[0].remainingSeconds, 0)
  assert.equal(out.data.reminders.length, 5)
  assert.deepEqual(Reminders.entry(out), {
    active: true, count: 2, label: '2 reminders', nearest: out.nearest
  })
  assert.equal(Reminders.entry(Reminders.parse(showDoc([]), NOW)).label, '0 reminders')
})

test('parse rejects malformed JSON and non-list documents', () => {
  const badJson = Reminders.parse('not json', NOW)
  assert.equal(badJson.ok, false)
  assert.equal(badJson.count, 0)
  assert.ok(badJson.error.length > 0)
  const badShape = Reminders.parse('{"count":1}', NOW)
  assert.equal(badShape.ok, false)
  assert.ok(badShape.error.length > 0)
  const empty = Reminders.parse(showDoc([]), NOW)
  assert.equal(empty.ok, true)
  assert.equal(empty.count, 0)
  assert.equal(empty.nearest, null)
})

test('validateMinutes accepts positive whole minutes and rejects zero, negative, fractional, and non-numeric', () => {
  for (const bad of [0, -1, 1.5, '0', '00', '-5', '5.5', '5.0', 'abc', '1e2', '', '  ', null, undefined, true, [], {}]) {
    const v = Reminders.validateMinutes(bad)
    assert.equal(v.ok, false, JSON.stringify(bad))
    assert.ok(v.error.length > 0)
  }
  assert.equal(Reminders.validateMinutes(5).value, '5')
  assert.equal(Reminders.validateMinutes('5').value, '5')
  assert.equal(Reminders.validateMinutes(' 07 ').value, '7')
  assert.equal(Reminders.validateMinutes(30).ok, true)
})

test('validateMessage bounds single-line text and allows empty', () => {
  assert.deepEqual(Reminders.validateMessage(null), { ok: true, value: '', error: '' })
  assert.deepEqual(Reminders.validateMessage('  Check oven  '), { ok: true, value: 'Check oven', error: '' })
  assert.equal(Reminders.validateMessage('line one\nline two').ok, false)
  assert.equal(Reminders.validateMessage('tab\there').ok, false)
  assert.equal(Reminders.validateMessage('x'.repeat(Reminders.MAX_MESSAGE)).ok, true)
  assert.equal(Reminders.validateMessage('x'.repeat(Reminders.MAX_MESSAGE + 1)).ok, false)
  assert.equal(Reminders.validateMessage(42).ok, false)
})

test('valid create commands use separate argv values and keep the message as one argument', () => {
  const made = Reminders.request(Reminders.initial(), {
    type: 'create', minutes: '05', message: 'Check oven; echo pwned'
  })
  assert.deepEqual(made.request.command, ['omarchy-reminder', '5', 'Check oven; echo pwned'])
  assert.equal(made.state.pending, made.request)
  assert.equal(made.state.generation, 1)
  assert.equal(made.state.error, '')
  assert.deepEqual(Reminders.createArgs(10, ''), ['10'])
  assert.deepEqual(Reminders.createCommand(10, '').command, ['omarchy-reminder', '10'])

  const bad = Reminders.request(Reminders.initial(), {
    type: 'create', minutes: '5.5', message: 'Tea'
  })
  assert.equal(bad.request, null)
  assert.equal(bad.state.pending, null)
  assert.equal(bad.state.generation, 0)
  assert.ok(bad.state.error.length > 0)
})

test('clear is all-or-nothing because the CLI exposes no per-item clear', () => {
  assert.equal(Reminders.SUPPORTS_PER_ITEM_CLEAR, false)
  const made = Reminders.request(Reminders.initial(), { type: 'clear' })
  assert.deepEqual(made.request.command, ['omarchy-reminder', 'clear'])
  assert.deepEqual(Reminders.clearCommand().command, ['omarchy-reminder', 'clear'])

  const byId = Reminders.request(Reminders.initial(), { type: 'clear', id: 'omarchy-reminder-5m-1' })
  assert.equal(byId.request, null)
  assert.match(byId.state.error, /all at once/)
  assert.equal(byId.state.generation, 0)
})

test('overlay emits the documented command and leaves state unchanged on success', () => {
  const first = Reminders.request(Reminders.initial(), 'refresh')
  const state = Reminders.response(first.state, first.request,
    { ok: true, stdout: showDoc([item()]) }, NOW).state
  assert.equal(state.count, 1)
  const made = Reminders.request(state, 'overlay')
  assert.deepEqual(made.request.command, ['omarchy-reminder', '-i'])
  assert.deepEqual(made.state, state)
  const after = Reminders.response(made.state, made.request, { ok: true }, NOW)
  assert.deepEqual(after.state, state)
  assert.equal(after.request, null)
  const failed = Reminders.response(made.state, made.request, { ok: false, code: 1, stderr: 'no overlay' }, NOW)
  assert.equal(failed.state.error, 'no overlay')
  assert.deepEqual(failed.state.rows, state.rows)
})

test('refreshing after a fire updates the nearest countdown without duplicate rows', () => {
  const first = showDoc([item(), item({ unit: 'omarchy-reminder-2m-2', minutes: 2, label: '2 min', at: sec(NOW) + 60 })])
  const second = showDoc([item({ unit: 'omarchy-reminder-2m-2', minutes: 2, label: '2 min', at: sec(NOW) + 60 })])
  const calls = []
  const results = [{ ok: true, stdout: first }, { ok: true, stdout: second }]

  let loaded
  Reminders.perform(Reminders.initial(), 'refresh', (argv, cb) => {
    calls.push(argv)
    cb(results.shift())
  }, res => { loaded = res.state }, NOW)
  assert.deepEqual(calls[0], ['omarchy-reminder', 'show', '--json'])
  assert.deepEqual(loaded.rows.map(r => r.id), ['omarchy-reminder-2m-2', 'omarchy-reminder-5m-1'])

  let after
  const later = NOW + 30 * 1000
  Reminders.perform(loaded, 'refresh', (argv, cb) => {
    calls.push(argv)
    cb({ ok: true, stdout: showDoc([item({ unit: 'omarchy-reminder-2m-2', minutes: 2, label: '2 min', at: sec(NOW) + 60 })]) })
  }, res => { after = res.state }, later)
  assert.deepEqual(after.rows.map(r => r.id), ['omarchy-reminder-2m-2'])
  assert.equal(after.count, 1)
  assert.equal(after.nearest.remainingSeconds, 30)
  assert.equal(new Set(after.rows.map(r => r.id)).size, after.rows.length)
  assert.equal(Reminder.activity(after.data, later).active, true)
})

test('create failure surfaces the real error and never adds a row optimistically', () => {
  const base = Reminders.parse(showDoc([item()]), NOW)
  let loaded
  Reminders.perform(Reminders.initial(), 'refresh', (argv, cb) => cb({ ok: true, stdout: showDoc([item()]) }), r => { loaded = r.state }, NOW)
  const calls = []
  let failed
  Reminders.perform(loaded, { type: 'create', minutes: 5, message: 'Tea' }, (argv, cb) => {
    calls.push(argv)
    cb({ ok: false, code: 1, stderr: 'systemd-run failed: unit exists' })
  }, r => { failed = r.state }, NOW)
  assert.deepEqual(calls, [['omarchy-reminder', '5', 'Tea']])
  assert.equal(failed.error, 'systemd-run failed: unit exists')
  assert.deepEqual(failed.rows, loaded.rows)
  assert.deepEqual(failed.rows, base.rows)
  assert.equal(failed.count, 1)
  assert.equal(failed.pending, null)
  assert.equal(failed.generation, loaded.generation + 1)
})

test('create success waits for the re-read instead of inserting a row optimistically', () => {
  const first = Reminders.request(Reminders.initial(), 'refresh')
  const loaded = Reminders.response(first.state, first.request,
    { ok: true, stdout: showDoc([]) }, NOW).state
  assert.equal(loaded.count, 0)

  const step = Reminders.request(loaded, { type: 'create', minutes: 5, message: 'Tea' })
  const done = Reminders.response(step.state, step.request, { ok: true, code: 0 }, NOW)
  assert.equal(done.request.type, 'refresh')
  assert.deepEqual(done.request.command, ['omarchy-reminder', 'show', '--json'])
  assert.deepEqual(done.state.rows, [])
  assert.equal(done.state.pending.type, 'refresh')

  const refreshed = Reminders.response(done.state, done.request,
    { ok: true, stdout: showDoc([item({ message: 'Tea', label: 'Tea' })]) }, NOW)
  assert.equal(refreshed.state.count, 1)
  assert.equal(refreshed.state.rows[0].title, 'Tea')
  assert.equal(refreshed.state.pending, null)
})

test('successful clear re-reads an empty list, shows empty state, and removes activity', () => {
  let loaded
  Reminders.perform(Reminders.initial(), 'refresh',
    (argv, cb) => cb({ ok: true, stdout: showDoc([item()]) }), r => { loaded = r.state }, NOW)
  assert.equal(loaded.count, 1)
  assert.equal(Reminder.activity(loaded.data, NOW).active, true)

  const calls = []
  let cleared
  Reminders.perform(loaded, 'clear', (argv, cb) => {
    calls.push(argv)
    if (argv[0] === 'clear') cb({ ok: true, code: 0 })
    else cb({ ok: true, stdout: showDoc([]) })
  }, r => { cleared = r.state }, NOW)
  assert.deepEqual(calls, [['omarchy-reminder', 'clear'], ['omarchy-reminder', 'show', '--json']])
  assert.equal(cleared.count, 0)
  assert.deepEqual(cleared.rows, [])
  assert.equal(cleared.nearest, null)
  assert.equal(cleared.error, '')
  assert.equal(Reminders.entry(cleared).active, false)
  assert.equal(Reminder.activity(cleared.data, NOW).active, false)
})

test('clear failure keeps rows, surfaces error, and skips the refresh', () => {
  let loaded
  Reminders.perform(Reminders.initial(), 'refresh',
    (argv, cb) => cb({ ok: true, stdout: showDoc([item()]) }), r => { loaded = r.state }, NOW)
  const calls = []
  let after
  Reminders.perform(loaded, 'clear', (argv, cb) => {
    calls.push(argv)
    cb({ ok: false, code: 1, stderr: 'systemctl --user failed' })
  }, r => { after = r.state }, NOW)
  assert.deepEqual(calls, [['omarchy-reminder', 'clear']])
  assert.equal(after.error, 'systemctl --user failed')
  assert.deepEqual(after.rows, loaded.rows)
  assert.equal(after.pending, null)
})

test('busy state refuses a second command and stale responses are ignored', () => {
  const first = Reminders.request(Reminders.initial(), 'refresh')
  const second = Reminders.request(first.state, { type: 'create', minutes: 5 })
  assert.equal(second.request, null)
  assert.match(second.state.error, /still running/)
  assert.equal(second.state.pending, first.request)
  assert.equal(second.state.generation, first.state.generation)

  const stale = Reminders.response(
    Object.assign({}, first.state, { generation: first.state.generation + 1 }),
    first.request, { ok: true, stdout: showDoc([item()]) }, NOW)
  assert.equal(stale.request, null)
  assert.deepEqual(stale.state.rows, [])
})

test('failed refresh preserves prior rows and reports the error', () => {
  let loaded
  Reminders.perform(Reminders.initial(), 'refresh',
    (argv, cb) => cb({ ok: true, stdout: showDoc([item()]) }), r => { loaded = r.state }, NOW)
  let failed
  Reminders.perform(loaded, 'refresh',
    (argv, cb) => cb({ ok: false, code: 1, stderr: 'omarchy-reminder: not found' }),
    r => { failed = r.state }, NOW)
  assert.equal(failed.ok, false)
  assert.equal(failed.error, 'omarchy-reminder: not found')
  assert.deepEqual(failed.rows, loaded.rows)
  assert.equal(failed.count, 1)
  assert.equal(failed.pending, null)
})

test('injected runner over a fake omarchy-reminder executable logs separate argv values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-reminders-'))
  const exe = path.join(dir, 'omarchy-reminder')
  const log = path.join(dir, 'argv.log')
  const fixture = path.join(dir, 'fixture.json')
  fs.writeFileSync(fixture, showDoc([]))
  fs.writeFileSync(exe, [
    '#!/usr/bin/env node',
    "const fs = require('fs')",
    'const args = process.argv.slice(2)',
    "fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(args) + '\\n')",
    "if (args[0] === 'show') { process.stdout.write(fs.readFileSync(process.env.FAKE_FIXTURE, 'utf8')); process.exit(0) }",
    'process.exit(0)'
  ].join('\n'))
  fs.chmodSync(exe, 0o755)

  const runner = (argv, cb) => {
    assert.equal(argv[0], 'omarchy-reminder')
    const r = spawnSync(exe, argv.slice(1), {
      env: Object.assign({}, process.env, { FAKE_LOG: log, FAKE_FIXTURE: fixture }),
      encoding: 'utf8'
    })
    cb({ ok: r.status === 0, code: r.status, stdout: r.stdout, stderr: r.stderr })
  }
  try {
    let after
    Reminders.perform(Reminders.initial(), {
      type: 'create', minutes: 5, message: 'Check oven; echo pwned'
    }, runner, r => { after = r.state }, NOW)
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse)
    assert.deepEqual(calls, [
      ['5', 'Check oven; echo pwned'],
      ['show', '--json']
    ])
    assert.equal(after.count, 0)
    assert.equal(after.pending, null)
    assert.equal(after.error, '')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const helper = path.join(__dirname, '..', 'bin', 'island-calendar')
const pad = n => (n < 10 ? '0' + n : String(n))
const local = (ms, withZone = false) => {
  const d = new Date(ms)
  const s = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`
  return withZone ? s : s
}
const day = ms => `${new Date(ms).getFullYear()}-${pad(new Date(ms).getMonth() + 1)}-${pad(new Date(ms).getDate())}`

test('helper returns 8-day timed and all-day events from the omarchy source', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-cal-'))
  const dir = path.join(tmp, 'omarchy')
  fs.mkdirSync(dir)
  const now = new Date(2026, 11, 28, 12, 0).getTime()
  const state = {
    events: [
      { title: 'Holiday', dateKey: day(now), allDay: true },
      { title: 'Standup', start: local(now + 3600000), end: local(now + 2 * 3600000) },
      { title: 'Too far', start: local(now + 9 * 24 * 3600 * 1000), end: local(now + 9 * 24 * 3600 * 1000 + 3600000) },
      { title: 'Past', start: local(now - 3 * 3600000), end: local(now - 2 * 3600000) },
      { title: 'Call', start: local(now + 2 * 3600000), end: local(now + 3 * 3600000),
        location: 'https://meet.google.com/abc-defg-hij' }
    ]
  }
  fs.writeFileSync(path.join(dir, 'calendar-events.json'), JSON.stringify(state))
  try {
    const out = JSON.parse(execFileSync('python3', [helper, '--now', String(now)], {
      env: { ...process.env, XDG_STATE_HOME: tmp }, encoding: 'utf8'
    }))
    assert.equal(out.source, 'omarchy')
    assert.deepEqual(out.events.map(e => e.title), ['Holiday', 'Standup', 'Call'])
    assert.equal(out.events[0].allDay, true)
    assert.equal(out.events[0].start, new Date(2026, 11, 28).getTime())
    assert.equal(out.events[0].end, new Date(2026, 11, 29).getTime())
    assert.equal(out.events[1].allDay, false)
    assert.equal(out.events[1].start, now + 3600000)
    assert.equal(out.events[2].url, 'https://meet.google.com/abc-defg-hij')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

const makeState = (state) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-cal-'))
  const dir = path.join(tmp, 'omarchy')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'calendar-events.json'), JSON.stringify({ events: state }))
  return tmp
}
const runHelper = (tmp, args, env = {}) => JSON.parse(execFileSync('python3', [helper, ...args], {
  env: { ...process.env, XDG_STATE_HOME: tmp, ISLAND_CALENDAR_NO_EDS: '1', ...env },
  encoding: 'utf8'
}))

test('explicit range returns events touching the half-open window, past or far future', () => {
  const start = new Date(2026, 11, 28, 0, 0).getTime()
  const end = new Date(2027, 0, 25, 0, 0).getTime()
  const hour = 3600000
  const state = [
    { title: 'Before', start: local(start - 2 * hour), end: local(start - hour) },
    { title: 'Starts at boundary', start: local(start), end: local(start + hour) },
    { title: 'Spanning', start: local(start - hour), end: local(start + hour) },
    { title: 'Ends at end boundary', start: local(end - hour), end: local(end) },
    { title: 'Starts at end boundary', start: local(end), end: local(end + hour) },
    { title: 'Far future', start: local(end - 2 * hour), end: local(end - hour) }
  ]
  const tmp = makeState(state)
  try {
    // now far after the window: explicit range must not filter by now
    const out = runHelper(tmp, ['--now', String(end + 30 * 24 * hour),
      '--start', String(start), '--end', String(end)])
    assert.equal(out.source, 'omarchy')
    assert.deepEqual(out.events.map(e => e.title),
      ['Spanning', 'Starts at boundary', 'Far future', 'Ends at end boundary'])
    for (const e of out.events) {
      assert.equal(typeof e.id, 'string')
      assert.ok(e.id.startsWith('ev-'))
    }
    assert.equal(new Set(out.events.map(e => e.id)).size, out.events.length)
    // same poll twice gives the same ids
    const again = runHelper(tmp, ['--start', String(start), '--end', String(end)])
    assert.deepEqual(again.events.map(e => e.id), out.events.map(e => e.id))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('helper normalizes all-day flags, duplicate ids, and plain metadata', () => {
  const start = new Date(2026, 11, 28, 9, 0).getTime()
  const state = [
    { title: 'Holiday', dateKey: day(start), allDay: true, description: '<b>Closed</b>' },
    { title: 'Dup', start: local(start), end: local(start + 3600000), location: '  Room 1  ' },
    { title: 'Dup', start: local(start), end: local(start + 3600000), location: '  Room 1  ' },
    { title: 'Later', start: local(start + 2 * 3600000), end: local(start + 3 * 3600000),
      location: 'https://acme.webex.com/meet/room', description: 'Agenda' }
  ]
  const tmp = makeState(state)
  try {
    const out = runHelper(tmp, ['--start', String(new Date(2026, 11, 28).getTime()),
      '--end', String(new Date(2026, 11, 29).getTime())])
    assert.equal(out.events.length, 4)
    const holiday = out.events.find(e => e.title === 'Holiday')
    assert.equal(holiday.allDay, true)
    assert.equal(holiday.start, new Date(2026, 11, 28).getTime())
    assert.equal(holiday.end, new Date(2026, 11, 29).getTime())
    assert.equal(holiday.description, '<b>Closed</b>')
    assert.equal(holiday.location, '')
    const dups = out.events.filter(e => e.title === 'Dup')
    assert.equal(dups.length, 2)
    assert.notEqual(dups[0].id, dups[1].id)
    assert.equal(dups[0].location, 'Room 1')
    const later = out.events.find(e => e.title === 'Later')
    assert.equal(later.url, 'https://acme.webex.com/meet/room')
    assert.equal(later.description, 'Agenda')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('helper extracts only allowlisted provider links and rejects attacks', () => {
  const base = new Date(2026, 11, 28, 0, 0).getTime()
  const allowed = [
    'https://meet.google.com/abc-defg-hij',
    'https://teams.microsoft.com/l/meetup-join/1',
    'https://teams.live.com/meet/1',
    'https://zoom.us/j/1',
    'https://us02web.zoom.us/j/1',
    'https://acme.webex.com/meet/room',
    'https://whereby.com/room',
    'https://meet.jit.si/RoomName'
  ]
  const rejected = [
    'http://zoom.us/j/1',
    'https://user@zoom.us/j/1',
    'https://user:pass@zoom.us/j/1',
    'https://zoom.us.evil.com/j/1',
    'https://notzoom.us/j/1',
    'https://acme.webex.com.evil.com/x',
    'https://evil.whereby.com/room',
    'https://meet.jit.si.evil.com/Room',
    'https://custom.jit.si/Room',
    'https://evil.meet.jit.si/Room',
    'javascript:https://meet.google.com/abc',
    'https://evil.example/x'
  ]
  const state = []
  allowed.forEach((url, i) => {
    state.push({ title: 'A' + i, start: local(base + i * 3600000),
      end: local(base + i * 3600000 + 1800000), location: 'Join ' + url + '.' })
  })
  rejected.forEach((url, i) => {
    state.push({ title: 'R' + i, start: local(base + (8 + i) * 3600000),
      end: local(base + (8 + i) * 3600000 + 1800000), url: url })
  })
  const tmp = makeState(state)
  try {
    const out = runHelper(tmp, ['--start', String(new Date(2026, 11, 28).getTime()),
      '--end', String(new Date(2026, 11, 29).getTime())])
    for (let i = 0; i < allowed.length; i++) {
      const e = out.events.find(x => x.title === 'A' + i)
      assert.equal(e.url, allowed[i], allowed[i])
    }
    for (let i = 0; i < rejected.length; i++) {
      const e = out.events.find(x => x.title === 'R' + i)
      assert.equal(e.url, '', rejected[i])
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('malformed or half-specified ranges fail explicitly without crashing', () => {
  const tmp = makeState([])
  try {
    const start = new Date(2026, 11, 28).getTime()
    for (const args of [
      ['--start', String(start)],
      ['--end', String(start)],
      ['--start', String(start), '--end', String(start)],
      ['--start', String(start), '--end', String(start - 1000)],
      ['--start', 'not-a-date', '--end', String(start)]
    ]) {
      const out = runHelper(tmp, args)
      assert.equal(out.source, 'none')
      assert.deepEqual(out.events, [])
      assert.equal(out.error, 'invalid range')
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('source precedence wins and khal receives the requested range', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-cal-'))
  const stateHome = path.join(tmp, 'state')
  const binDir = path.join(tmp, 'bin')
  const argsFile = path.join(tmp, 'khal-args.txt')
  fs.mkdirSync(stateHome)
  fs.mkdirSync(binDir)
  const khal = path.join(binDir, 'khal')
  fs.writeFileSync(khal, `#!/bin/sh\nprintf '%s\\n' "$@" > "$KHAL_ARGS_FILE"\nprintf '%s\\n' '[{"title":"Khal Event","start":"2026-12-29 10:00","end":"2026-12-29 11:00","location":"https://zoom.us/j/1","description":"","url":"","all-day":false}]'\n`)
  fs.chmodSync(khal, 0o755)
  const env = { ...process.env, XDG_STATE_HOME: stateHome, PATH: binDir + ':' + process.env.PATH,
    KHAL_ARGS_FILE: argsFile, ISLAND_CALENDAR_NO_EDS: '1' }
  const start = new Date(2026, 11, 29).getTime()
  const end = new Date(2026, 11, 31).getTime()
  try {
    let out = JSON.parse(execFileSync('python3', [helper, '--start', String(start), '--end', String(end)], {
      env, encoding: 'utf8'
    }))
    assert.equal(out.source, 'khal')
    assert.equal(out.events.length, 1)
    assert.equal(out.events[0].title, 'Khal Event')
    assert.equal(out.events[0].url, 'https://zoom.us/j/1')
    const argv = fs.readFileSync(argsFile, 'utf8').trim().split('\n')
    assert.equal(argv.includes('2026-12-29'), true)
    assert.equal(argv.includes('2026-12-30'), true)

    const omDir = path.join(stateHome, 'omarchy')
    fs.mkdirSync(omDir)
    fs.writeFileSync(path.join(omDir, 'calendar-events.json'), JSON.stringify({ events: [] }))
    out = JSON.parse(execFileSync('python3', [helper, '--start', String(start), '--end', String(end)], {
      env, encoding: 'utf8'
    }))
    assert.equal(out.source, 'omarchy')
    assert.deepEqual(out.events, [])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

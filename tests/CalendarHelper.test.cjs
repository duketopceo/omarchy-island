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

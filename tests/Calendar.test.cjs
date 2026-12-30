'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Calendar = require('../Calendar.js')

const at = (y, m, d, h = 0, min = 0) => new Date(y, m, d, h, min).getTime()

test('week is Sunday through Saturday and marks today', () => {
  const now = at(2026, 11, 28, 12)
  const days = Calendar.week(now)
  assert.equal(days.length, 7)
  assert.deepEqual(days.map(d => d.weekday), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
  assert.deepEqual(days.map(d => d.day), [27, 28, 29, 30, 31, 1, 2])
  assert.deepEqual(days.map(d => d.today), [false, true, false, false, false, false, false])
  assert.equal(days[1].start, Calendar.startOfDay(now))
  assert.equal(Calendar.monthShort(now), 'Dec')
  assert.equal(Calendar.year(now), '2026')
  assert.equal(Calendar.monthLabel(now), 'Dec 2026')
})

test('week arithmetic uses local dates across DST', () => {
  const days = Calendar.week(at(2026, 2, 9, 12))
  assert.deepEqual(days.map(d => d.day), [8, 9, 10, 11, 12, 13, 14])
  assert.equal(days[0].start, Calendar.startOfDay(at(2026, 2, 8, 12)))
  assert.equal(days[6].start, Calendar.startOfDay(at(2026, 2, 14, 12)))
})

test('eventsForDay includes all-day and multi-day overlap, all-day first', () => {
  const day = Calendar.startOfDay(at(2026, 11, 28, 12))
  const prev = Calendar.addDays(day, -1)
  const next = Calendar.addDays(day, 1)
  const events = [
    { title: 'Late', start: day + 15 * 3600e3, end: day + 16 * 3600e3, allDay: false },
    { title: 'Morning', start: day + 9 * 3600e3, end: day + 10 * 3600e3, allDay: false },
    { title: 'All day', start: day, end: next, allDay: true },
    { title: 'Multi', start: prev, end: Calendar.addDays(day, 2), allDay: true },
    { title: 'Yesterday', start: prev, end: day, allDay: false },
    { title: 'Tomorrow', start: next, end: next + 3600e3, allDay: false }
  ]
  const list = Calendar.eventsForDay(events, day)
  assert.deepEqual(list.map(e => e.title), ['Multi', 'All day', 'Morning', 'Late'])
  assert.equal(Calendar.eventWhen(list[0]), 'All-day')
  assert.equal(Calendar.eventWhen(list[2]), '09:00 – 10:00')
})

test('all-day events never drive the compact countdown', () => {
  const now = at(2026, 11, 28, 12)
  const day = Calendar.startOfDay(now)
  const all = [{ title: 'Holiday', start: day, end: Calendar.addDays(day, 1), allDay: true }]
  assert.equal(Calendar.next(all, now), null)
  assert.equal(Calendar.activity(all, now).active, false)

  const timed = { title: 'Standup', start: now + 5 * 60000, end: now + 35 * 60000, allDay: false }
  const a = Calendar.activity(all.concat([timed]), now)
  assert.equal(a.active, true)
  assert.equal(a.text, 'in 5m')
  assert.equal(a.card, 'Standup · 12:05')
})

test('meeting links remain allowlisted and next picks fresh then running', () => {
  const now = at(2026, 11, 28, 12)
  const events = [
    { title: 'Running', start: now - 60 * 60000, end: now + 60 * 60000, url: 'https://meet.google.com/abc' },
    { title: 'Soon', start: now + 2 * 60000, end: now + 30 * 60000, url: 'https://evil.example/x' }
  ]
  assert.equal(Calendar.next(events, now).title, 'Soon')
  assert.equal(Calendar.activity(events, now).url, '')
  assert.equal(Calendar.activity([events[0]], now).url, 'https://meet.google.com/abc')
  assert.equal(Calendar.meetingUrl('https://user@zoom.us/j/1'), '')
  assert.equal(Calendar.meetingUrl('http://zoom.us/j/1'), '')
})

test('Monday and Sunday week starts group the same days with unchanged timestamps', () => {
  const now = at(2026, 11, 28, 12)
  const sunday = Calendar.week(now, 0)
  const monday = Calendar.week(now, 1)
  assert.deepEqual(sunday.map(d => d.weekday), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
  assert.deepEqual(monday.map(d => d.weekday), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  assert.equal(sunday[0].start, Calendar.startOfDay(at(2026, 11, 27, 1)))
  assert.equal(monday[0].start, Calendar.startOfDay(at(2026, 11, 28, 1)))
  assert.equal(sunday[1].start, monday[0].start)
  assert.equal(monday[0].today, true)
  assert.equal(sunday[0].today, false)
  for (const d of monday) assert.equal(d.start, Calendar.startOfDay(d.start))
})

test('four-week window and explicit range cover whole inclusive weeks', () => {
  const now = at(2026, 11, 28, 12)
  const mondayWeeks = Calendar.weeks(now, 1, 4)
  assert.equal(mondayWeeks.length, 4)
  assert.equal(mondayWeeks[0][0].start, at(2026, 11, 28))
  assert.equal(mondayWeeks[3][6].start, at(2027, 0, 24))
  assert.equal(mondayWeeks[1][0].today, false)
  assert.deepEqual(Calendar.range(now, 1, 4), {
    start: at(2026, 11, 28), end: at(2027, 0, 25)
  })
  assert.deepEqual(Calendar.range(now, 0, 1), {
    start: at(2026, 11, 27), end: at(2027, 0, 3)
  })
})

test('normalizeEvents assigns unique stable ids and keeps all-day flags and plain text', () => {
  const day = at(2026, 11, 28)
  const raw = [
    { title: '  Standup  ', start: day + 9 * 3600e3, end: day + 10 * 3600e3,
      allDay: false, url: 'https://zoom.us/j/123', location: '  Room <b>A</b>  ',
      description: '<b>agenda</b>\n\n\n\nline 2 ' },
    { title: '  Standup  ', start: day + 9 * 3600e3, end: day + 10 * 3600e3,
      allDay: false, url: 'https://zoom.us/j/123', location: '  Room <b>A</b>  ',
      description: '<b>agenda</b>\n\n\n\nline 2 ' },
    { title: 'Holiday', start: day, end: day + 86400e3, allDay: true,
      url: 'https://evil.example/x' },
    { title: 'Broken', start: day, end: day }
  ]
  const list = Calendar.normalizeEvents(raw)
  assert.equal(list.length, 3)
  assert.equal(list[0].id !== list[1].id, true)
  assert.ok(list[0].id && list[1].id && list[2].id)
  assert.equal(new Set(list.map(e => e.id)).size, 3)
  assert.equal(list[0].url, 'https://zoom.us/j/123')
  assert.equal(list[2].url, '')
  assert.equal(list[2].allDay, true)
  assert.equal(list[0].location, 'Room <b>A</b>')
  assert.equal(list[0].description, '<b>agenda</b>\n\nline 2')
  // Normalizing the helper's output again keeps the same ids.
  const again = Calendar.normalizeEvents(list)
  assert.deepEqual(again.map(e => e.id), list.map(e => e.id))
  const colliding = Calendar.normalizeEvents([
    { id: 'ev-x', title: 'A', start: day, end: day + 60e3, allDay: false },
    { id: 'ev-x#2', title: 'B', start: day, end: day + 60e3, allDay: false },
    { id: 'ev-x', title: 'C', start: day, end: day + 60e3, allDay: false }
  ])
  assert.equal(new Set(colliding.map(e => e.id)).size, 3)
})

test('meeting links allow the expanded HTTPS providers and reject lookalikes', () => {
  const allowed = [
    'https://meet.google.com/abc-defg-hij',
    'https://teams.microsoft.com/l/meetup-join/123',
    'https://teams.live.com/meet/123',
    'https://zoom.us/j/123',
    'https://us02web.zoom.us/j/123?pwd=x',
    'https://acme.webex.com/meet/room',
    'https://whereby.com/team-room',
    'https://meet.jit.si/RoomName'
  ]
  for (const url of allowed) assert.equal(Calendar.meetingUrl(url), url, url)
  const rejected = [
    'http://meet.google.com/abc',
    'https://user@zoom.us/j/1',
    'https://user:pass@zoom.us/j/1',
    'https://zoom.us.evil.com/j/1',
    'https://notzoom.us/j/1',
    'https://evilzoom.us/j/1',
    'https://zoom.us@evil.com/j/1',
    'https://zoom.us\\@evil.com/j/1',
    'https://zoom..us/j/1',
    'https://zoom.us./j/1',
    'https://zoom.us:99999/j/1',
    'https://acme.webex.com.evil.com/x',
    'https://whereby.com.evil.com/x',
    'https://evil.whereby.com/room',
    'https://meet.jit.si.evil.com/Room',
    'https://evil.meet.jit.si/Room',
    'https://jit.si/Room',
    'https://custom.jit.si/Room',
    'javascript:alert(1)',
    'javascript:https://meet.google.com/abc',
    'data:text/html,https://zoom.us/j/1',
    'https://evil.example/x'
  ]
  for (const url of rejected) assert.equal(Calendar.meetingUrl(url), '', url)
  assert.equal(Calendar.meetingUrl('https://zoom.us:443/j/1'), 'https://zoom.us:443/j/1')
})

test('event detail keeps metadata plain text and missing fields clean', () => {
  const start = at(2026, 11, 28, 9)
  const e = {
    id: 'ev-1', title: ' Planning ', start, end: start + 3600e3,
    allDay: false, url: 'https://evil.example/x', location: '  Room  <b>1</b> ',
    description: '<script>alert(1)</script>\n\n\n\nAgenda'
  }
  const d = Calendar.eventDetail(e)
  assert.equal(d.key, 'ev-1')
  assert.equal(d.title, 'Planning')
  assert.equal(d.when, '09:00 – 10:00')
  assert.equal(d.start, start)
  assert.equal(d.end, start + 3600e3)
  assert.equal(d.location, 'Room <b>1</b>')
  assert.equal(d.description, '<script>alert(1)</script>\n\nAgenda')
  assert.equal(d.url, '')
  assert.deepEqual(d.actions, [{ action: 'dismiss', key: 'ev-1' }])

  const empty = Calendar.eventDetail({ title: '', start, end: start + 60e3, allDay: false })
  assert.equal(empty.title, 'Event')
  assert.equal(empty.location, '')
  assert.equal(empty.description, '')
  assert.deepEqual(Calendar.eventDetail(null), {
    key: '', title: '', when: '', allDay: false, start: null, end: null,
    location: '', description: '', url: '', actions: []
  })
})

test('join and dismiss actions share the event key and only join allowlisted links', () => {
  const start = at(2026, 11, 28, 9)
  const good = { id: 'ev-abc', title: 'Call', start, end: start + 1800e3,
    allDay: false, url: 'https://teams.microsoft.com/l/meetup-join/1' }
  const acts = Calendar.eventActions(good)
  assert.deepEqual(acts, [
    { action: 'join', key: 'ev-abc', url: 'https://teams.microsoft.com/l/meetup-join/1',
      argv: ['xdg-open', 'https://teams.microsoft.com/l/meetup-join/1'] },
    { action: 'dismiss', key: 'ev-abc' }
  ])
  assert.deepEqual(Calendar.joinArgv(good), ['xdg-open', good.url])
  assert.equal(Calendar.eventKey(good), 'ev-abc')

  const bad = { id: 'ev-bad', title: 'Call', start, end: start + 1800e3,
    allDay: false, url: 'https://custom.jit.si/Room' }
  assert.deepEqual(Calendar.eventActions(bad), [{ action: 'dismiss', key: 'ev-bad' }])
  assert.equal(Calendar.joinArgv(bad), null)
  assert.equal(Calendar.joinArgv('javascript:alert(1)'), null)
})

test('hiding all-day rows affects Home only and activity carries the event key', () => {
  const now = at(2026, 11, 28, 12)
  const day = Calendar.startOfDay(now)
  const events = [
    { id: 'ev-all', title: 'Holiday', start: day, end: Calendar.addDays(day, 1), allDay: true },
    { id: 'ev-call', title: 'Standup', start: now + 5 * 60000, end: now + 35 * 60000,
      allDay: false, url: 'https://meet.google.com/abc' }
  ]
  assert.deepEqual(Calendar.eventsForDay(events, day).map(e => e.id), ['ev-all', 'ev-call'])
  assert.deepEqual(Calendar.eventsForDay(events, day, true).map(e => e.id), ['ev-call'])
  assert.equal(Calendar.next(events, now).id, 'ev-call')
  const a = Calendar.activity(events, now)
  assert.equal(a.key, 'ev-call')
  assert.equal(a.url, 'https://meet.google.com/abc')
  assert.deepEqual(Calendar.eventActions(Calendar.next(events, now)), [
    { action: 'join', key: 'ev-call', url: 'https://meet.google.com/abc',
      argv: ['xdg-open', 'https://meet.google.com/abc'] },
    { action: 'dismiss', key: 'ev-call' }
  ])
})

test('calendar alert builder carries validated join only and dismiss keyed by raw event key', () => {
  const now = at(2026, 11, 29, 10, 0)
  const start = now + 5 * 60000
  const good = { id: 'ev-raw-key', title: ' Standup ', start, end: start + 30 * 60000,
    allDay: false, url: 'https://meet.google.com/abc-defg-hij' }
  const built = Calendar.eventAlert(good)
  assert.equal(built.kind, 'calendar')
  assert.equal(built.key, Calendar.eventKey(good))
  assert.equal(built.key, 'ev-raw-key')
  assert.equal(built.title, 'Standup')
  assert.equal(built.detail, Calendar.eventWhen(good))
  assert.equal(built.glyph, Calendar.GLYPHS.calendar)
  assert.deepEqual(built.actions, [
    { action: 'join', key: 'ev-raw-key', url: 'https://meet.google.com/abc-defg-hij',
      argv: ['xdg-open', 'https://meet.google.com/abc-defg-hij'] },
    { action: 'dismiss', key: 'ev-raw-key' }
  ])
  assert.equal(built.actions[0].key, built.actions[1].key)

  const bad = { id: 'ev-bad', title: 'Call', start, end: start + 30 * 60000,
    allDay: false, url: 'https://evil.example/hook' }
  const builtBad = Calendar.eventAlert(bad)
  assert.deepEqual(builtBad.actions, [{ action: 'dismiss', key: 'ev-bad' }])
  assert.equal(builtBad.actions.some(a => a.action === 'join'), false)

  // An event without an explicit id keeps its stable derived key.
  const derived = { title: 'Derived', start, end: start + 30 * 60000, allDay: false, url: '' }
  const builtDerived = Calendar.eventAlert(derived)
  assert.equal(builtDerived.key, Calendar.eventKey(derived))
  assert.deepEqual(builtDerived.actions, [{ action: 'dismiss', key: Calendar.eventKey(derived) }])

  // All-day and invalid events never produce a calendar alert.
  assert.equal(Calendar.eventAlert({ id: 'ev-all', title: 'Holiday', start, end: Calendar.addDays(start, 1), allDay: true }), null)
  assert.equal(Calendar.eventAlert(null), null)
  assert.equal(Calendar.eventAlert({ id: 'ev-x', start: 10, end: 5 }), null)
})

test('alert lead boundary uses SOON_MS, includes underway, and excludes all-day events', () => {
  const now = at(2026, 11, 29, 10, 0)
  const lead = Calendar.SOON_MS
  assert.equal(lead, 10 * 60000)
  const mk = (id, start, end, allDay) => ({ id, title: id, start, end, allDay: !!allDay })

  // Far future waits; exactly 10 minutes away is due.
  const far = [mk('far', now + lead + 1, now + lead + 3600000)]
  assert.equal(Calendar.alertDue(far, now), null)
  const edge = [mk('edge', now + lead, now + lead + 1800000)]
  assert.equal(Calendar.alertDue(edge, now).id, 'edge')
  // Inside the window, the earliest upcoming event is the one that alerts.
  const soon = [
    mk('later', now + 8 * 60000, now + 60 * 60000),
    mk('next', now + 4 * 60000, now + 34 * 60000)
  ]
  assert.equal(Calendar.alertDue(soon, now).id, 'next')

  // Already under way and not ended is included, even after more than 10m.
  const underway = [mk('run', now - 25 * 60000, now + 15 * 60000)]
  assert.equal(Calendar.alertDue(underway, now).id, 'run')
  // Ended events never alert.
  const ended = [mk('done', now - 30 * 60000, now - 1)]
  assert.equal(Calendar.alertDue(ended, now), null)
  // All-day events are ignored even when they cover now.
  const allDay = [mk('day', now - 3600000, now + 3600000, true)]
  assert.equal(Calendar.alertDue(allDay, now), null)
  const mixed = [
    mk('day', now - 3600000, now + 3600000, true),
    mk('call', now + 3 * 60000, now + 20 * 60000)
  ]
  assert.equal(Calendar.alertDue(mixed, now).id, 'call')
})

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

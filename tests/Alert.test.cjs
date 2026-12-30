'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Alert = require('../Alert.js')

// Characterization of the alert behavior the Island relies on before U2
// replaces immediate replacement with an event-keyed queue and DND policy.

const NOW = 10000
const sample = (kind, extra) => Object.assign({
  kind: kind || 'mic', title: 'Microphone', detail: 'Muted', glyph: 'x'
}, extra || {})

test('initial has no current alert', () => {
  assert.equal(Alert.current(Alert.initial(), NOW), null)
})

test('builders produce the plain alert content the card draws', () => {
  const charging = Alert.charging(62, 4320)
  assert.deepEqual(charging, {
    kind: 'charging', title: 'Charging', detail: '62% · 1h 12m to full',
    glyph: Alert.GLYPHS.charging, level: 0.62
  })
  assert.equal(Alert.bluetooth('Headphones', 0.8).detail, 'Connected · 80%')
  assert.equal(Alert.mic(true).detail, 'Muted')
  assert.equal(Alert.mic(false).detail, 'On')
  assert.equal(Alert.shelfAdded().kind, 'shelf')
  assert.equal(Alert.filesOnly().title, 'Files only')
})

test('a pushed alert is current until its three-second window expires', () => {
  const model = Alert.push(Alert.initial(), sample(), NOW)
  const a = Alert.current(model, NOW)
  assert.ok(a)
  assert.equal(a.kind, 'mic')
  assert.equal(a.at, NOW)
  assert.equal(a.until, NOW + Alert.ALERT_MS)
  assert.equal(Alert.current(model, NOW + Alert.ALERT_MS), null)
})

test('gate hides when blocked and remembers the alert so it never shows later', () => {
  const model = Alert.push(Alert.initial(), sample(), NOW)
  const blocked = Alert.gate(model, 0, true, NOW)
  assert.equal(blocked.show, false)
  assert.ok(blocked.blockedId > 0)
  const later = Alert.gate(model, blocked.blockedId, false, NOW + 100)
  assert.equal(later.show, false)
})

test('gate shows an unblocked alert until it expires', () => {
  const model = Alert.push(Alert.initial(), sample(), NOW)
  assert.deepEqual(Alert.gate(model, 0, false, NOW), { show: true, blockedId: 0 })
  assert.equal(Alert.gate(model, 0, false, NOW + Alert.ALERT_MS).show, false)
})

// ---- U2: event-keyed queue, dismissal keys, and DND reconciliation ----

const akey = (kind, key, extra) => Object.assign(sample(kind, extra), { key })

test('simultaneous alerts queue sequentially by event identity without dropping either', () => {
  let model = Alert.push(Alert.initial(), akey('mic', 'mic:on:1'), NOW)
  model = Alert.push(model, akey('charging', 'charging:1'), NOW + 400)
  assert.equal(model.items.length, 2)
  assert.equal(Alert.current(model, NOW).key, 'mic:on:1')
  assert.equal(Alert.current(model, NOW + 400).key, 'mic:on:1')
  assert.equal(Alert.current(model, NOW + 2000).key, 'mic:on:1')
  assert.equal(Alert.current(model, NOW + Alert.ALERT_MS).key, 'charging:1')
  assert.equal(Alert.current(model, NOW + Alert.ALERT_MS + 2999).key, 'charging:1')
  assert.equal(Alert.current(model, NOW + Alert.ALERT_MS * 2), null)
  // A third arrival waits after both existing windows.
  const three = Alert.push(model, akey('shelf', 'shelf:1'), NOW + 500)
  const c = Alert.current(three, NOW + Alert.ALERT_MS * 2)
  assert.equal(c.key, 'shelf:1')
  assert.equal(c.at, NOW + Alert.ALERT_MS * 2)
  assert.equal(c.until, NOW + Alert.ALERT_MS * 3)
})

test('duplicate event keys are ignored and dismissal blocks any later re-read', () => {
  let model = Alert.push(Alert.initial(), akey('mic', 'mic:on:42'), NOW)
  const duplicate = Alert.push(model, akey('mic', 'mic:on:42'), NOW + 10)
  assert.equal(duplicate.items.length, 1)
  let dismissed = Alert.dismiss(model, 'mic:on:42', NOW)
  assert.equal(Alert.isDismissed(dismissed, 'mic:on:42'), true)
  assert.equal(Alert.current(dismissed, NOW), null)
  // Re-reading the same event after dismissal cannot reopen it or enqueue it.
  const reread = Alert.push(dismissed, akey('mic', 'mic:on:42'), NOW + 100)
  assert.equal(reread.items.length, 0)
  assert.equal(Alert.current(reread, NOW + 100), null)
  assert.equal(Alert.isDismissed(reread, 'mic:on:42'), true)
  // A different event still shows.
  const fresh = Alert.push(reread, akey('charging', 'charge:43'), NOW + 200)
  assert.equal(Alert.current(fresh, NOW + 200).key, 'charge:43')
})

test('dismissing the visible alert advances the queued one; dismissing a queued one keeps timing', () => {
  let model = Alert.push(Alert.initial(), akey('mic', 'k1'), NOW)
  model = Alert.push(model, akey('charging', 'k2'), NOW + 100)
  model = Alert.push(model, akey('shelf', 'k3'), NOW + 100)
  // Dismiss the queued middle alert: the visible k1 keeps its window, k3 follows it.
  const mid = Alert.dismiss(model, 'k2', NOW + 500)
  assert.equal(Alert.current(mid, NOW + 500).key, 'k1')
  assert.equal(Alert.current(mid, NOW + Alert.ALERT_MS).key, 'k3')
  assert.equal(Alert.isDismissed(mid, 'k2'), true)
  // Dismiss the visible first: k3 starts immediately.
  const first = Alert.dismiss(mid, 'k1', NOW + 800)
  assert.equal(Alert.current(first, NOW + 800).key, 'k3')
  assert.equal(Alert.current(first, NOW + 800 + Alert.ALERT_MS), null)
  // Empty key is a no-op.
  assert.equal(Alert.dismiss(first, '', NOW), first)
})

test('DND suppresses automatic transient alerts and consumes their event key without replay', () => {
  const quiet = Alert.push(Alert.initial(), akey('calendar', 'cal:event:9'), NOW, { dnd: true, automatic: true })
  assert.equal(quiet.items.length, 0)
  assert.equal(Alert.current(quiet, NOW), null)
  assert.equal(Alert.isDismissed(quiet, 'cal:event:9'), true)
  // Clearing DND never replays the expired/suppressed event.
  const after = Alert.push(quiet, akey('charging', 'charge:9'), NOW + 200, { dnd: false, automatic: true })
  assert.equal(Alert.current(after, NOW + 200).key, 'charge:9')
  assert.equal(after.items.some(i => i.key === 'cal:event:9'), false)
  const reread = Alert.push(after, akey('calendar', 'cal:event:9'), NOW + 300, { dnd: false, automatic: true })
  assert.equal(reread.items.some(i => i.key === 'cal:event:9'), false)
  // Explicit non-automatic alerts (preview/test) are still shown under DND.
  const explicit = Alert.push(quiet, akey('mic', 'preview:mic:1'), NOW + 50, { dnd: true, automatic: false })
  assert.equal(Alert.current(explicit, NOW + 50).key, 'preview:mic:1')
  // Automatic alerts without an event key cannot be recorded and simply do not queue.
  const keyless = Alert.push(Alert.initial(), sample('mic'), NOW, { dnd: true, automatic: true })
  assert.equal(keyless.items.length, 0)
  assert.equal(keyless.seq, 0)
  // An alert carrying automatic:false opts out on its own.
  const fromAlert = Alert.push(quiet, Object.assign(akey('mic', 'manual:1'), { automatic: false }), NOW, { dnd: true })
  assert.equal(Alert.current(fromAlert, NOW).key, 'manual:1')
})

test('DND parsing is strict and keeps unknown output unknown', () => {
  assert.equal(Alert.parseDnd('on'), true)
  assert.equal(Alert.parseDnd('  ON\n'), true)
  assert.equal(Alert.parseDnd('off'), false)
  assert.equal(Alert.parseDnd('Off '), false)
  assert.equal(Alert.parseDnd('yes'), null)
  assert.equal(Alert.parseDnd(''), null)
  assert.equal(Alert.parseDnd(undefined), null)
  assert.equal(Alert.parseDnd(null), null)
})

test('gate watermark blocks queued alerts that arrived while the window was blocked', () => {
  let model = Alert.push(Alert.initial(), akey('mic', 'g1'), NOW)
  model = Alert.push(model, akey('charging', 'g2'), NOW)
  const blocked = Alert.gate(model, 0, true, NOW)
  assert.equal(blocked.show, false)
  assert.equal(blocked.blockedId, 2)
  // Even when the second alert becomes current, it was marked blocked.
  assert.equal(Alert.gate(model, blocked.blockedId, false, NOW + Alert.ALERT_MS).show, false)
  // A genuinely new alert after the window unblocks still shows.
  const newer = Alert.push(model, akey('shelf', 'g3'), NOW + Alert.ALERT_MS * 2)
  const gated = Alert.gate(newer, blocked.blockedId, false, NOW + Alert.ALERT_MS * 2)
  assert.equal(gated.show, true)
})

test('queued alerts retain validated join/dismiss actions through expiry and dismissal', () => {
  const calendar = {
    kind: 'calendar', title: 'Standup', detail: '10:05 – 10:35', glyph: 'g', key: 'cal:ev-1',
    actions: [
      { action: 'join', key: 'cal:ev-1', url: 'https://meet.google.com/abc', argv: ['xdg-open', 'https://meet.google.com/abc'] },
      { action: 'dismiss', key: 'cal:ev-1' }
    ]
  }
  const pushed = Alert.push(Alert.initial(), calendar, NOW)
  const item = Alert.current(pushed, NOW)
  assert.deepEqual(item.actions, calendar.actions)
  // A different alert queues behind it without losing the calendar actions.
  const queued = Alert.push(pushed, akey('mic', 'mic:1'), NOW + 100)
  const still = Alert.current(queued, NOW + 100)
  assert.deepEqual(still.actions, calendar.actions)
  // Dismissal keeps the remaining alert's actions while removing the dismissed key.
  const dismissed = Alert.dismiss(queued, 'cal:ev-1', NOW + 500)
  assert.equal(Alert.isDismissed(dismissed, 'cal:ev-1'), true)
  assert.equal(Alert.current(dismissed, NOW + 500).key, 'mic:1')
  assert.equal(Alert.current(dismissed, NOW + 500).actions, undefined)
  // Non-calendar alerts keep their existing payload shape.
  assert.equal('actions' in Alert.push(Alert.initial(), sample(), NOW).items[0], false)
  // Malformed actions are dropped rather than rendered later.
  const bad = {
    kind: 'calendar', title: 'Call', detail: '', glyph: 'g', key: 'cal:bad',
    actions: [
      { action: 'join', key: 'cal:bad', url: '' },
      { action: 'join', key: '', url: 'https://meet.google.com/abc' },
      { action: 'other', key: 'cal:bad', url: 'https://meet.google.com/abc' },
      { action: 'dismiss', key: '' },
      { action: 'dismiss', key: 'cal:bad' }
    ]
  }
  const cleaned = Alert.push(Alert.initial(), bad, NOW)
  assert.deepEqual(Alert.current(cleaned, NOW).actions, [{ action: 'dismiss', key: 'cal:bad' }])
})

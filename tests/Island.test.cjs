'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const Activity = require('../Activity.js')
const Alert = require('../Alert.js')
const Gesture = require('../Gesture.js')
const Motion = require('../Motion.js')
const Geom = require('../Geom.js')
const Notch = require('../Notch.js')

// Cross-module scenarios from the U2 plan. These exercise the same pure
// modules the QML consumes, including a simulated pointer lifecycle.

const NOW = 50000
const act = (id, priority, extra) => Object.assign({ id, active: true, priority, text: id, glyph: '', card: id }, extra || {})
const overlap = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

test('two concurrent activities render primary plus a detached secondary that promotes on activation', () => {
  const list = [act('media', 60, { text: 'Track' }), act('timer', 30, { text: '04:59' }), act('cal', 99, { cardOnly: true })]
  const a = Activity.layout(list, [], false, NOW)
  assert.equal(a.top.id, 'media'); assert.equal(a.second.id, 'timer')
  const body = { x: 205, y: 0, width: 334, height: 32 }
  const b = Activity.bubbleRect(a, { stageWidth: 744, stageHeight: 420, bodyWidth: body.width, bodyHeight: body.height })
  assert.equal(b.show, true); assert.equal(b.activity.id, 'timer')
  assert.equal(overlap(b.rect, body), false)
  // Tapping the bubble promotes timer and sends media to the secondary slot.
  const promoted = Activity.layout(list, a.held, false, NOW, b.activity.id)
  assert.equal(promoted.top.id, 'timer'); assert.equal(promoted.second.id, 'media')
  // The cardOnly activity only appears as a row when the card opens.
  const open = Activity.layout(list, promoted.held, true, NOW, b.activity.id)
  assert.equal(open.top.id, 'timer')
  assert.equal(open.rows.some(x => x.id === 'cal' && x.cardOnly === true), true)
  assert.equal(Activity.bubbleRect(open, { stageWidth: 744, stageHeight: 420, bodyWidth: body.width, bodyHeight: 260, cardShown: true }).show, false)
})

test('secondary bubble disappears on expiry, close, or card ownership while the held primary stays', () => {
  const list = [act('media', 60, { until: NOW + 100 }), act('timer', 30), act('cal', 99, { cardOnly: true })]
  const held = ['media']
  const open = Activity.layout(list, held, true, NOW)
  assert.equal(open.top.id, 'media')
  assert.equal(Activity.bubbleRect(open, { stageWidth: 744, stageHeight: 420, bodyWidth: 334, bodyHeight: 260, cardShown: true }).show, false)
  const closed = Activity.layout(list, open.held, false, NOW)
  assert.equal(closed.top.id, 'media'); assert.equal(closed.second.id, 'timer')
  assert.equal(Activity.bubbleRect(closed, { stageWidth: 744, stageHeight: 420, bodyWidth: 334, bodyHeight: 32 }).show, true)
  // Primary expires: timer becomes primary, cardOnly has no bubble descriptor.
  const after = Activity.layout(list, closed.held, false, NOW + 150)
  assert.equal(after.top.id, 'timer'); assert.equal(after.second, null)
  assert.equal(Activity.bubbleRect(after, { stageWidth: 744, stageHeight: 420, bodyWidth: 334, bodyHeight: 32 }).show, false)
  // Closing the primary keeps the held primary slot instead of jumping to a higher-priority cardOnly.
  const kept = Activity.layout(list, ['media', 'timer', 'cal'], false, NOW)
  assert.equal(kept.top.id, 'media')
})

test('animation scale changes emitted motion parameters, never boundary geometry', () => {
  const probe = { model: 'j316', cutouts: [{ connector: 'eDP-1', width: 3456, height: 2234, top: 74 }] }
  const screen = { name: 'eDP-1', width: 1728, height: 1117, physicalWidth: 3456, physicalHeight: 2234 }
  const geom = Geom.compute(probe, screen, 0)
  const base = Motion.preset('open')
  const baseMs = Motion.SNAP_MS
  for (const scale of [0, 25, 50, 100, 150, 200]) {
    // Geometry modules take no animation-scale input: outputs are identical.
    assert.deepEqual(Geom.compute(probe, screen, 0), geom)
    assert.equal(Notch.expanded(geom, 'home', { screenWidth: screen.width }).width >= Notch.compact(geom).width, true)
    assert.equal(Activity.bubbleRect(Activity.layout([act('a', 1), act('b', 2)], [], false, NOW), {
      stageWidth: 744, stageHeight: 420, bodyWidth: geom.compactWidth, bodyHeight: geom.compactHeight
    }).rect.width > 0, true)
    const motion = Motion.scaledPreset('open', scale)
    if (scale === 0) {
      assert.equal(motion.duration, 0); assert.equal(motion.stiffness, 0); assert.equal(motion.damping, 0)
      assert.equal(Motion.scaledMs(baseMs, 0), 0)
    } else {
      assert.ok(Math.abs(motion.duration - base.duration * scale / 100) < 1e-12)
      assert.ok(Math.abs(motion.stiffness - base.stiffness / Math.pow(scale / 100, 2)) < 1e-9)
      assert.ok(Math.abs(motion.damping - base.damping / (scale / 100)) < 1e-12)
      assert.equal(motion.ratio, base.ratio)
      assert.ok(Math.abs(Motion.scaledMs(baseMs, scale) - baseMs * scale / 100) < 1e-9)
    }
  }
  assert.equal(Motion.clampScale(undefined), 100)
  assert.equal(Motion.clampScale(999), 200)
  assert.equal(Motion.clampScale(-3), 0)
})

test('HUD drop animates through intermediate heights and settles without overshoot', () => {
  const start = 32
  const end = start + Notch.HUD_DROP_H
  const preset = Motion.preset('resize')
  let state = { x: start, v: 0, target: end }
  const heights = []
  for (let i = 0; i < 120; i++) {
    state = Motion.step(state, 1 / 120, preset)
    heights.push(state.x)
  }
  assert.ok(heights[0] > start && heights[0] < end)
  assert.equal(heights.every(h => h >= start - 1e-6 && h <= end + 1e-6), true)
  assert.equal(Motion.settled(state), true)
  assert.ok(Math.abs(state.x - end) < 0.25)
  // Closing mid-drop retargets from the current height instead of jumping.
  const mid = Motion.step({ x: start, v: 0, target: end }, 1 / 120, preset)
  const closing = Motion.retarget(mid, start)
  assert.ok(closing.x > start && closing.x < end)
  assert.equal(closing.target, start)
})

test('two alerts present sequentially and dismissing one blocks re-reads', () => {
  let model = Alert.initial()
  model = Alert.push(model, Object.assign(Alert.mic(true), { key: 'mic:on:1' }), NOW)
  model = Alert.push(model, Object.assign(Alert.charging(50, 60), { key: 'charging:1' }), NOW + 250)
  assert.equal(Alert.current(model, NOW).key, 'mic:on:1')
  assert.equal(Alert.current(model, NOW + 250).key, 'mic:on:1')
  assert.equal(Alert.current(model, NOW + Alert.ALERT_MS).key, 'charging:1')
  model = Alert.dismiss(model, 'mic:on:1', NOW + 500)
  assert.equal(Alert.current(model, NOW + 500).key, 'charging:1')
  // Re-reading the dismissed microphone event later does not reopen it.
  model = Alert.push(model, Object.assign(Alert.mic(true), { key: 'mic:on:1' }), NOW + 600)
  assert.equal(model.items.some(i => i.key === 'mic:on:1'), false)
  assert.equal(Alert.isDismissed(model, 'mic:on:1'), true)
  model = Alert.dismiss(model, 'charging:1', NOW + 700)
  assert.equal(Alert.current(model, NOW + 700), null)
  assert.equal(Alert.isDismissed(model, 'charging:1'), true)
})

test('DND suppresses a calendar alert, keeps the calendar activity, and clearing DND never replays it', () => {
  // Reconcile Omarchy notification state from the authoritative query output.
  const dndOn = Alert.parseDnd('on\n')
  assert.equal(dndOn, true)
  const calendar = act('calendar', 50, { text: 'Standup', until: NOW + 90000 })
  const alertsAtT0 = Alert.push(Alert.initial(),
    Object.assign({ key: 'calendar:event:7' }, Alert.mic(true)), NOW, { dnd: dndOn, automatic: true })
  assert.equal(Alert.current(alertsAtT0, NOW), null)
  assert.equal(Alert.isDismissed(alertsAtT0, 'calendar:event:7'), true)
  // The persistent calendar activity is separate and stays live.
  const layout = Activity.layout([calendar], [], false, NOW)
  assert.equal(layout.top.id, 'calendar')
  assert.equal(Activity.isLive(calendar, NOW + 1000), true)
  // DND turns off after the transient window would have elapsed. A service
  // re-read of the same alert cannot show it, and a later alert only shows itself.
  const dndOff = Alert.parseDnd('off')
  assert.equal(dndOff, false)
  const later = NOW + Alert.ALERT_MS * 3
  let alerts = Alert.push(alertsAtT0, Object.assign({ key: 'calendar:event:7' }, Alert.mic(true)), later, { dnd: dndOff, automatic: true })
  assert.equal(Alert.current(alerts, later), null)
  alerts = Alert.push(alerts, Object.assign({ key: 'charging:2' }, Alert.charging(80, 120)), later, { dnd: dndOff, automatic: true })
  assert.equal(Alert.current(alerts, later).key, 'charging:2')
  assert.equal(Alert.current(alerts, later + Alert.ALERT_MS), null)
  // A malformed DND answer is unknown, never treated as off or on.
  assert.equal(Alert.parseDnd('garbage'), null)
})

// Simulate the card's release handler so a completed gesture can never also
// pass through as a tap/click or fire twice.
function release(gesture, x, y, opts) {
  const r = Gesture.finish(gesture, x, y, opts)
  const effects = { media: null, dismiss: 0, click: 0 }
  if (r.action === 'dismiss') effects.dismiss++
  else if (r.action === 'next' || r.action === 'previous') effects.media = r.action
  else if (r.state.axis === '' && r.reason === 'below-threshold') effects.click++
  return { state: r.state, action: r.action, reason: r.reason, effects }
}

const mediaOpts = extra => Object.assign({ cardShown: true, mediaSurface: true, canGoPrevious: false, canGoNext: true }, extra || {})

test('simulated pointer: horizontal below threshold cancels without skipping', () => {
  let g = Gesture.start(300, 100)
  g = Gesture.move(g, 270, 101)
  const out = release(g, 275, 101, mediaOpts())
  assert.equal(out.action, 'none'); assert.equal(out.reason, 'below-threshold')
  assert.equal(out.effects.media, null); assert.equal(out.effects.dismiss, 0); assert.equal(out.effects.click, 0)
})

test('simulated pointer: media swipe skips only when the media surface advertises that direction', () => {
  let g = Gesture.start(300, 100)
  g = Gesture.move(g, 240, 100)
  const next = release(g, 230, 100, mediaOpts({ canGoNext: true }))
  assert.equal(next.action, 'next'); assert.equal(next.effects.media, 'next')

  let g2 = Gesture.start(300, 100)
  g2 = Gesture.move(g2, 240, 100)
  const unsupported = release(g2, 230, 100, mediaOpts({ canGoNext: false }))
  assert.equal(unsupported.action, 'none'); assert.equal(unsupported.reason, 'unsupported'); assert.equal(unsupported.effects.media, null)

  let g3 = Gesture.start(100, 100)
  g3 = Gesture.move(g3, 150, 100)
  const prev = release(g3, 170, 100, mediaOpts({ canGoPrevious: true }))
  assert.equal(prev.action, 'previous'); assert.equal(prev.effects.media, 'previous')
})

test('simulated pointer: a gesture starting in a seek slider is claimed and never skips', () => {
  // Slider press claims the gesture (card layer only receives unclaimed drags).
  let g = Gesture.start(180, 80, { claimed: true })
  g = Gesture.move(g, 100, 80)
  const out = release(g, 90, 80, mediaOpts())
  assert.equal(out.action, 'none'); assert.equal(out.reason, 'claimed'); assert.equal(out.effects.media, null)
  // A control that claims mid-drag also cancels the card gesture.
  let g2 = Gesture.start(180, 80)
  g2 = Gesture.move(g2, 150, 80, { claim: true })
  const out2 = release(g2, 90, 80, mediaOpts())
  assert.equal(out2.action, 'none'); assert.equal(out2.effects.media, null)
  // The slider's own horizontal drag is not treated as media skip.
  assert.equal(Gesture.decide(g2, mediaOpts()).action, 'none')
})

test('simulated pointer: downward drag dismisses once and release does not pass through', () => {
  let g = Gesture.start(200, 60)
  g = Gesture.move(g, 201, 110)
  const down = release(g, 201, 130, mediaOpts())
  assert.equal(down.action, 'dismiss'); assert.equal(down.effects.dismiss, 1); assert.equal(down.effects.click, 0)
  // Releasing the same terminal gesture again (duplicate event) does nothing.
  const again = release(down.state, 201, 130, mediaOpts())
  assert.equal(again.action, 'none'); assert.equal(again.effects.dismiss, 0); assert.equal(again.effects.click, 0)
})

test('simulated pointer: cancel after crossing threshold fires nothing', () => {
  let g = Gesture.start(200, 60)
  g = Gesture.move(g, 200, 140)
  // Pointer grabbed outside / window hidden before release.
  g = Gesture.cancel(g)
  assert.equal(g.active, false); assert.equal(g.cancelled, true); assert.equal(g.fired, false)
  assert.equal(Gesture.finish(g, 200, 160, mediaOpts()).action, 'none')
  assert.equal(Gesture.decide(g, mediaOpts()).action, 'none')
  assert.equal(Gesture.feedback(g, 100).y, 0)
})

test('probe reports omarchy-shell availability from a fixture root without touching the host', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'island-probe-'))
  try {
    fs.mkdirSync(path.join(root, 'bin'), { recursive: true })
    const tool = path.join(root, 'bin', 'omarchy-shell')
    fs.writeFileSync(tool, '#!/bin/sh\nexit 0\n')
    fs.chmodSync(tool, 0o755)
    const probe = path.resolve(__dirname, '..', 'bin', 'island-probe')
    let r = spawnSync('python3', [probe, '--root', root], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    let out = JSON.parse(r.stdout)
    assert.equal(out.tools['omarchy-shell'], true)
    assert.equal(out.tools.wordink, false)
    // Non-executable files do not advertise a capability.
    fs.chmodSync(tool, 0o644)
    r = spawnSync('python3', [probe, '--root', root], { encoding: 'utf8' })
    out = JSON.parse(r.stdout)
    assert.equal(out.tools['omarchy-shell'], false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

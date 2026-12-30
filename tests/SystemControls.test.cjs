'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const C = require('../SystemControls.js')

test('DND parsing accepts exact on/off, invalid text never fakes state', () => {
  assert.deepEqual(C.parseDnd('on'), { ok: true, active: true, error: '', raw: 'on' })
  assert.deepEqual(C.parseDnd(' Off \n'), { ok: true, active: false, error: '', raw: 'off' })
  for (const bad of ['', '1', 'true', 'err', null, undefined]) {
    const r = C.parseDnd(bad)
    assert.equal(r.ok, false)
    assert.equal(r.active, false)
    assert.equal(r.error, 'DND state was not readable')
  }
})

test('DND reconcile uses returned state on success and keeps cached state on failure', () => {
  assert.deepEqual(C.reconcileDnd(true, 'off'), { active: false, error: '', ok: true })
  assert.deepEqual(C.reconcileDnd(false, 'on'), { active: true, error: '', ok: true })
  const failed = C.reconcileDnd(true, 'garbage')
  assert.equal(failed.ok, false)
  assert.equal(failed.active, true)
  assert.equal(failed.error, 'DND state was not readable')
})

test('DND argv and focus activity match Omarchy notifications IPC', () => {
  assert.deepEqual(C.dndArgv(true), ['omarchy-shell', 'notifications', 'setDnd', 'on'])
  assert.deepEqual(C.dndArgv(false), ['omarchy-shell', 'notifications', 'setDnd', 'off'])
  assert.deepEqual(C.dndToggleArgv(), ['omarchy-shell', 'notifications', 'toggleDnd'])
  assert.equal(C.dndTarget(true), false)
  assert.equal(C.dndTarget(false), true)
  const inactive = C.focusActivity(false)
  assert.equal(inactive.active, false)
  assert.equal(inactive.id, 'focus')
  const active = C.focusActivity(true)
  assert.equal(active.active, true)
  assert.equal(active.priority, 35)
  assert.equal(active.text, 'Focus')
  assert.equal(active.action, 'focus')
  assert.equal(active.glyph.length, 2)
})

test('HUD ingest sets baseline and ignores readers while busy', () => {
  let m = C.initialHud()
  assert.equal(C.available(m, 'volume'), false)
  let r = C.ingestReading(m, { kind: 'volume', value: 0.4, muted: false }, 1000)
  assert.equal(r.accepted, true)
  m = r.model
  assert.equal(C.available(m, 'volume'), true)
  assert.equal(C.displayPct(m, 'volume'), 40)
  assert.equal(C.displayMuted(m), false)

  const same = C.ingestReading(m, { kind: 'volume', value: 0.4, muted: false }, 1001)
  assert.equal(same.accepted, false)

  m = C.requestVolume(m, 0.7, 1002)
  const begun = C.beginWrite(m, 'volume', 1002)
  m = begun.model
  assert.deepEqual(begun.write, { kind: 'volume', op: 'volume', pct: 70, fraction: 0.7 })
  assert.equal(C.busy(m, 'volume'), true)
  assert.equal(C.displayPct(m, 'volume'), 70)
  const ignored = C.ingestReading(m, { kind: 'volume', value: 0.4, muted: false }, 1003)
  assert.equal(ignored.accepted, false)
  assert.equal(ignored.model, m)
})

test('HUD rapid requests merge to the latest target and respect the write interval', () => {
  let m = C.ingestReading(C.initialHud(), { kind: 'volume', value: 0.4, muted: false }, 1000).model
  m = C.requestVolume(m, 0.5, 1000)
  m = C.requestVolume(m, 0.6, 1000)
  m = C.requestVolume(m, 0.8, 1000)
  assert.equal(C.displayPct(m, 'volume'), 80)
  assert.equal(C.dueDelay(m, 'volume', 1000), 0)
  let begun = C.beginWrite(m, 'volume', 1000)
  m = begun.model
  assert.equal(begun.write.pct, 80)
  assert.equal(C.dueDelay(m, 'volume', 1001), -1)

  // A newer target queued during the write remains pending after completion.
  m = C.requestVolume(m, 0.3, 1010)
  assert.equal(C.displayPct(m, 'volume'), 30)
  m = C.completeWrite(m, 'volume', true, '', 1020)
  assert.equal(m.volume.phase, 'reading')
  m = C.finishReadback(m, 'volume', { kind: 'volume', value: 0.8, muted: false }, 1030).model
  assert.equal(m.volume.phase, 'idle')
  assert.equal(m.volume.actual.pct, 80)
  assert.equal(m.volume.desired.pct, 30)
  assert.equal(C.dueDelay(m, 'volume', 1030), 70)
  assert.equal(C.dueDelay(m, 'volume', 1100), 0)
})

test('HUD readback updates actual, suppresses stale echo, then accepts external changes', () => {
  let m = C.ingestReading(C.initialHud(), { kind: 'volume', value: 0.4, muted: false }, 1000).model
  m = C.requestVolume(m, 0.6, 1000)
  m = C.beginWrite(m, 'volume', 1000).model
  m = C.completeWrite(m, 'volume', true, '', 1010)
  const done = C.finishReadback(m, 'volume', { kind: 'volume', value: 0.6, muted: false }, 1020)
  assert.equal(done.ok, true)
  assert.equal(done.flash, true)
  m = done.model
  assert.equal(C.displayPct(m, 'volume'), 60)
  assert.equal(m.volume.ignoreUntil, 1020 + C.ECHO_MS)

  // Stale pre-write PipeWire echo within the ignore window is suppressed.
  const stale = C.ingestReading(m, { kind: 'volume', value: 0.4, muted: false }, 1030)
  assert.equal(stale.accepted, false)
  assert.equal(stale.model, m)

  // After the window, an external change is accepted.
  const external = C.ingestReading(m, { kind: 'volume', value: 0.25, muted: true }, 1500)
  assert.equal(external.accepted, true)
  assert.equal(C.displayPct(external.model, 'volume'), 25)
  assert.equal(C.displayMuted(external.model), true)
})

test('HUD failed write drops desired target, keeps actual and preserves the error through readback', () => {
  let m = C.ingestReading(C.initialHud(), { kind: 'brightness', value: 50, max: 100 }, 1000).model
  m = C.requestBrightness(m, 0.9, 1000)
  assert.equal(C.displayPct(m, 'brightness'), 90)
  m = C.beginWrite(m, 'brightness', 1000).model
  m = C.completeWrite(m, 'brightness', false, 'permission denied', 1010)
  assert.equal(m.brightness.error, 'permission denied')
  assert.equal(C.displayPct(m, 'brightness'), 50)
  m = C.failReadback(m, 'brightness', 'readback failed', 1020)
  assert.equal(m.brightness.error, 'permission denied')
  assert.equal(m.brightness.phase, 'idle')
  assert.equal(C.displayPct(m, 'brightness'), 50)
  assert.equal(C.available(m, 'brightness'), true)
})

test('HUD failed readback uses its fallback only when no earlier error exists', () => {
  let m = C.ingestReading(C.initialHud(), { kind: 'volume', value: 0.5, muted: false }, 1000).model
  m = C.requestVolume(m, 0.7, 1000)
  m = C.beginWrite(m, 'volume', 1000).model
  m = C.completeWrite(m, 'volume', true, '', 1010)
  m = C.failReadback(m, 'volume', 'wpctl missing', 1020)
  assert.equal(m.volume.error, 'wpctl missing')
  assert.equal(C.displayPct(m, 'volume'), 50)
  assert.equal(C.displayMuted(m), false)
})

test('HUD cancel drops pending target and preserves the confirmed actual', () => {
  let m = C.ingestReading(C.initialHud(), { kind: 'brightness', value: 40, max: 100 }, 1000).model
  m = C.requestBrightness(m, 0.75, 1000)
  m = C.beginWrite(m, 'brightness', 1000).model
  m = C.requestBrightness(m, 0.85, 1005)
  m = C.cancel(m, 'brightness')
  assert.equal(m.brightness.phase, 'idle')
  assert.equal(m.brightness.desired, null)
  assert.equal(m.brightness.inflight, null)
  assert.equal(C.displayPct(m, 'brightness'), 40)
  assert.equal(m.brightness.actual.pct, 40)
})

test('HUD mute toggle preserves level; mute-only op is scheduled separately', () => {
  let m = C.ingestReading(C.initialHud(), { kind: 'volume', value: 0.45, muted: false }, 1000).model
  m = C.toggleMute(m, 1000)
  assert.equal(C.displayMuted(m), true)
  assert.equal(C.displayPct(m, 'volume'), 45)
  const begun = C.beginWrite(m, 'volume', 1000)
  assert.deepEqual(begun.write, { kind: 'volume', op: 'mute', pct: 45, muted: true })
  assert.deepEqual(C.muteWriteArgv(true), ['wpctl', 'set-mute', '@DEFAULT_AUDIO_SINK@', '1'])
  assert.deepEqual(C.muteWriteArgv(false), ['wpctl', 'set-mute', '@DEFAULT_AUDIO_SINK@', '0'])

  let n = C.ingestReading(C.initialHud(), { kind: 'volume', value: 0.45, muted: true }, 1000).model
  n = C.toggleMute(n, 1000)
  assert.equal(C.displayMuted(n), false)
  assert.equal(C.displayPct(n, 'volume'), 45)
})

test('HUD stepping moves by 5 percent and clamps at bounds', () => {
  let m = C.ingestReading(C.initialHud(), { kind: 'volume', value: 0.96, muted: false }, 1000).model
  m = C.stepVolume(m, 1, 1000)
  assert.equal(C.displayPct(m, 'volume'), 100)
  m = C.stepVolume(m, 1, 1000)
  assert.equal(C.displayPct(m, 'volume'), 100)
  m = C.stepVolume(m, -1, 1000)
  assert.equal(C.displayPct(m, 'volume'), 95)

  let b = C.ingestReading(C.initialHud(), { kind: 'brightness', value: 2, max: 100 }, 1000).model
  b = C.stepBrightness(b, -1, 1000)
  assert.equal(C.displayPct(b, 'brightness'), 0)
  b = C.stepBrightness(b, 1, 1000)
  assert.equal(C.displayPct(b, 'brightness'), 5)
})

test('HUD command builders validate backlight and percentages', () => {
  assert.deepEqual(C.volumeWriteArgv(70), ['wpctl', 'set-volume', '@DEFAULT_AUDIO_SINK@', '0.70'])
  assert.deepEqual(C.volumeWriteArgv(150), ['wpctl', 'set-volume', '@DEFAULT_AUDIO_SINK@', '1.00'])
  assert.deepEqual(C.volumeWriteArgv(-5), ['wpctl', 'set-volume', '@DEFAULT_AUDIO_SINK@', '0.00'])
  assert.deepEqual(C.volumeReadArgv(), ['wpctl', 'get-volume', '@DEFAULT_AUDIO_SINK@'])
  assert.deepEqual(C.brightnessWriteArgv('apple-panel-bl', 42),
    ['brightnessctl', '-d', 'apple-panel-bl', 'set', '42%'])
  assert.deepEqual(C.brightnessWriteArgv('../bad', 42), [])
  assert.deepEqual(C.brightnessWriteArgv('', 42), [])
  assert.deepEqual(C.brightnessWriteArgv('has space', 42), [])
})

test('wpctl volume parser reads value and muted states, rejects malformed output', () => {
  assert.deepEqual(C.parseWpctlVolume('Volume: 0.50\n'), {
    ok: true, value: 0.5, muted: false, pct: 50, error: ''
  })
  assert.deepEqual(C.parseWpctlVolume('Volume: 0.50 [MUTED]\n'), {
    ok: true, value: 0.5, muted: true, pct: 50, error: ''
  })
  assert.deepEqual(C.parseWpctlVolume('Volume: 1.25\n'), {
    ok: true, value: 1.25, muted: false, pct: 100, error: ''
  })
  for (const bad of ['', 'not volume', 'Volume: abc', null]) {
    assert.equal(C.parseWpctlVolume(bad).ok, false)
    assert.equal(C.parseWpctlVolume(bad).error, 'Volume output was not readable')
  }
})

test('errorText strips ANSI, takes first line, truncates, and includes exit fallback', () => {
  assert.equal(C.errorText('\x1b[31mDenied\x1b[0m\nsecond', '', 1, 'Failed'), 'Denied')
  assert.equal(C.errorText('', 'out line\nmore', 0, 'Failed'), 'out line')
  assert.equal(C.errorText('', '', 7, 'Failed'), 'Failed (exit 7)')
  const long = C.errorText('x'.repeat(300), '', 1, 'Failed')
  assert.equal(long.length, 180)
})

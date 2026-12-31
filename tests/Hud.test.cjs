'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Hud = require('../Hud.js')
const Audio = require('../Audio.js')

test('HUD is effective only with the setting on and omarchy.osd disabled', () => {
  assert.equal(Hud.effective({ hud: true }, { disabledPlugins: ['omarchy.osd'] }), true)
  assert.equal(Hud.effective({ hud: true }, JSON.stringify({ disabledPlugins: ['omarchy.osd'] })), true)
  assert.equal(Hud.effective({ hud: false }, { disabledPlugins: ['omarchy.osd'] }), false)
  assert.equal(Hud.effective({ hud: true }, { disabledPlugins: [] }), false)
  assert.equal(Hud.effective({ hud: true }, 'bad json'), false)
})

test('first volume reading is a baseline and later change flashes until expiry', () => {
  let model = Hud.step(Hud.initial(), { kind: 'volume', value: 0.4, muted: false }, 1000)
  assert.equal(Hud.activity(model, 1000).active, false)
  model = Hud.step(model, { kind: 'volume', value: 0.65, muted: false }, 5000)
  const a = Hud.activity(model, 5000)
  assert.equal(a.active, true)
  assert.equal(a.text, '65%')
  assert.equal(a.level, 0.65)
  assert.equal(a.until, 5000 + Hud.FLASH_MS)
  assert.equal(Hud.activity(model, 5000 + Hud.FLASH_MS).active, false)
})

test('rounded-identical volume causes no flash but a mute toggle does', () => {
  let model = Hud.step(Hud.initial(), { kind: 'volume', value: 0.5, muted: false }, 1000)
  const same = Hud.step(model, { kind: 'volume', value: 0.504, muted: false }, 2000)
  assert.equal(same, model)
  const muted = Hud.step(model, { kind: 'volume', value: 0.5, muted: true }, 3000)
  assert.equal(Hud.activity(muted, 3000).text, 'Mute')
  assert.equal(Hud.activity(muted, 3000).level, 0)
})

test('brightness converts to percent and flashes on change', () => {
  let model = Hud.step(Hud.initial(), { kind: 'brightness', value: 300, max: 600 }, 1000)
  assert.equal(Hud.activity(model, 1000).active, false)
  model = Hud.step(model, { kind: 'brightness', value: 450, max: 600 }, 2000)
  const a = Hud.activity(model, 2000)
  assert.equal(a.active, true)
  assert.equal(a.text, '75%')
  assert.equal(a.card, 'Brightness 75%')
})

const Osd = require('../Osd.js')

function nativeVolume(now, duration) {
  return Osd.parse(JSON.stringify({
    icon: 'volume-high', message: '', value: '57', max: '100',
    progressText: '57%', duration: String(duration)
  }), now)
}

test('native OSD takes precedence over local HUD and keeps progress and icon', () => {
  const p = nativeVolume(1000, 1200)
  const model = Hud.showNative(Hud.initial(), p, 1000)
  const a = Hud.activity(model, 1000)
  assert.equal(a.active, true)
  assert.equal(a.id, 'hud')
  assert.equal(a.native, true)
  assert.equal(a.kind, 'volume')
  assert.equal(a.hasProgress, true)
  assert.equal(a.level, 0.57)
  assert.equal(a.text, '57%')
  assert.equal(a.icon, 'volume')
  assert.equal(a.glyph, p.glyph)
  assert.equal(a.until, 2200)
})

test('native OSD suppresses watcher flashes and keeps the latest reading as baseline', () => {
  let model = Hud.showNative(Hud.initial(), nativeVolume(1000, 1200), 1000)
  model = Hud.step(model, { kind: 'volume', value: 0.57, muted: false }, 1200)
  assert.equal(Hud.activity(model, 1200).native, true)
  model = Hud.step(model, { kind: 'volume', value: 0.8, muted: false }, 1500)
  assert.equal(Hud.activity(model, 1500).native, true)
  assert.equal(Hud.activity(model, 1500).text, '57%')
  assert.equal(Hud.activity(model, 2200).active, false)
  const next = Hud.step(model, { kind: 'volume', value: 0.9, muted: false }, 2300)
  const a = Hud.activity(next, 2300)
  assert.equal(a.native, false)
  assert.equal(a.text, '90%')
  assert.equal(a.until, 2300 + Hud.FLASH_MS)
})

test('native close leaves an existing local flash untouched', () => {
  let local = Hud.step(Hud.initial(), { kind: 'volume', value: 0.4, muted: false }, 1000)
  local = Hud.step(local, { kind: 'volume', value: 0.65, muted: false }, 2000)
  assert.equal(Hud.closeNative(local), local)
  assert.equal(Hud.activity(Hud.closeNative(local), 2000).active, true)
  let model = Hud.showNative(local, nativeVolume(2500, 1200), 2500)
  model = Hud.closeNative(model)
  assert.equal(Hud.activity(model, 2500).active, false)
})

test('zero-duration native OSD stays open and message-only payloads are live', () => {
  const p = Osd.parse(JSON.stringify({
    icon: 'media-pause', message: 'Paused · Song', duration: '0'
  }), 3000)
  const model = Hud.showNative(Hud.initial(), p, 3000)
  const a = Hud.activity(model, 1000000)
  assert.equal(a.active, true)
  assert.equal(a.hasProgress, false)
  assert.equal(a.text, 'Paused · Song')
  assert.equal(a.icon, 'pause')
  const blank = Osd.parse(JSON.stringify({ icon: '', message: '', duration: '0' }), 3000)
  const bare = Hud.activity(Hud.showNative(Hud.initial(), blank, 3000), 3000)
  assert.equal(bare.active, true)
  assert.ok(bare.text.length > 0)
})

test('native icon-only native payload remains live via activity text fallback', () => {
  const p = Osd.parse(JSON.stringify({ icon: 'keyboard', message: '', duration: '0' }), 4000)
  const a = Hud.activity(Hud.showNative(Hud.initial(), p, 4000), 4500)
  assert.equal(a.active, true)
  assert.equal(a.hasProgress, false)
  assert.equal(a.message, '')
  assert.equal(a.icon, 'keyboard')
})


test('manual dismissal converts native progress into an interactive local flash', () => {
  let model = Hud.showNative(Hud.initial(), nativeVolume(1000, 1200), 1000)
  model = Hud.dismissNative(model, 1500)
  const a = Hud.activity(model, 1500)
  assert.equal(a.active, true)
  assert.equal(a.native, false)
  assert.equal(a.kind, 'volume')
  assert.equal(a.text, '57%')
  assert.equal(a.until, 1500 + Hud.FLASH_MS)
  assert.equal(model.nativeShowing, false)
  assert.equal(Hud.activity(model, 1500 + Hud.FLASH_MS).active, false)
  const idle = Hud.initial()
  assert.equal(Hud.dismissNative(idle, 1500), idle)
})


test('local volume uses the active output icon and mute keeps volume-off', () => {
  let model = Hud.step(Hud.initial(), { kind: 'volume', value: 0.4, muted: false }, 1000)
  model = Hud.step(model, { kind: 'volume', value: 0.6, muted: false }, 2000)
  const phones = Audio.outputIcon('headphones')
  const a = Hud.activity(model, 2000, phones)
  assert.equal(a.outputKind, 'headphones')
  assert.equal(a.icon, 'headphones')
  assert.equal(a.glyph, phones.glyph)
  const muted = Hud.activity(model, 2000, Audio.outputIcon('headset'))
  assert.notEqual(muted.icon, 'volume-off')
  assert.equal(Hud.activity(Hud.step(model, { kind: 'volume', value: 0.6, muted: true }, 2500), 2500, Audio.outputIcon('headset')).icon, 'volume-off')
})

test('native volume adopts output icon only while unmuted and leaves brightness alone', () => {
  const p = Osd.parse(JSON.stringify({ icon: 'volume-high', value: '57', audioSink: 'headphone-sink' }), 1000)
  const model = Hud.showNative(Hud.initial(), p, 1000)
  const headset = Audio.outputIcon('headset')
  const a = Hud.activity(model, 1100, headset)
  assert.equal(a.outputKind, 'headset')
  assert.equal(a.glyph, headset.glyph)
  assert.equal(a.icon, 'headset')
  const muted = Osd.parse(JSON.stringify({ icon: 'volume-muted', value: '0' }), 1000)
  const ma = Hud.activity(Hud.showNative(Hud.initial(), muted, 1000), 1100, headset)
  assert.equal(ma.icon, 'volume-off')
  const bright = Osd.parse(JSON.stringify({ icon: 'brightness', value: '70' }), 1000)
  const ba = Hud.activity(Hud.showNative(Hud.initial(), bright, 1000), 1100, headset)
  assert.equal(ba.icon, 'brightness')
})

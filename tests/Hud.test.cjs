'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Hud = require('../Hud.js')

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

'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Osd = require('../Osd.js')

test('native volume progress payload matches Omarchy progress semantics', () => {
  const p = Osd.parse(JSON.stringify({
    icon: 'volume-high', message: '', value: '57', max: '100',
    progressText: '57%', duration: ''
  }), 1000)
  assert.ok(p)
  assert.equal(p.kind, 'volume')
  assert.equal(p.hasProgress, true)
  assert.equal(p.value, 57)
  assert.equal(p.maxValue, 100)
  assert.equal(p.level, 0.57)
  assert.equal(p.pct, 57)
  assert.equal(p.message, '57%')
  assert.equal(p.duration, 1200)
  assert.equal(p.until, 2200)
  assert.equal(p.iconName, 'volume')
  assert.equal(p.iconKey, 'volume-high')
  assert.equal(p.audioSink, '')
})

test('native payload clamps progress, defaults max, and accepts explicit duration', () => {
  const p = Osd.parse(JSON.stringify({
    icon: 'brightness', message: '', value: '130', duration: '450'
  }), 2000)
  assert.equal(p.kind, 'brightness')
  assert.equal(p.maxValue, 100)
  assert.equal(p.value, 100)
  assert.equal(p.level, 1)
  assert.equal(p.message, '100%')
  assert.equal(p.duration, 450)
  assert.equal(p.until, 2450)
  assert.equal(p.iconName, 'brightness')
})

test('native message payload has no progress and preserves media icon mapping', () => {
  const p = Osd.parse(JSON.stringify({
    icon: 'media-pause', message: 'Paused · Song', value: '40', duration: 900
  }), 3000)
  assert.equal(p.kind, 'native')
  assert.equal(p.hasProgress, false)
  assert.equal(p.message, 'Paused · Song')
  assert.equal(p.level, 0)
  assert.equal(p.iconName, 'pause')
  assert.ok(p.glyph.length > 0)
  assert.equal(p.until, 3900)
})

test('native volume mute maps to the off icon and muted state', () => {
  const p = Osd.parse(JSON.stringify({
    icon: 'volume-muted', message: '', value: '0', max: '100'
  }), 4000)
  assert.equal(p.kind, 'volume')
  assert.equal(p.muted, true)
  assert.equal(p.iconName, 'volume-off')
  assert.equal(p.hasProgress, true)
  assert.equal(p.message, '0%')
})

test('unknown native glyph passes through, empty icon-only payload stays valid', () => {
  const rocket = Osd.parse(JSON.stringify({ icon: '󱓞', message: 'Launching app' }), 5000)
  assert.equal(rocket.glyph, '󱓞')
  assert.equal(rocket.iconName, '')
  assert.equal(rocket.kind, 'native')
  const custom = Osd.parse(JSON.stringify({ icon: 'RocketCustom', message: 'Launching' }), 5000)
  assert.equal(custom.glyph, 'RocketCustom')
  assert.equal(custom.iconKey, 'rocketcustom')
  const bare = Osd.parse(JSON.stringify({ icon: 'keyboard' }), 5000)
  assert.equal(bare.hasProgress, false)
  assert.equal(bare.message, '')
  assert.equal(bare.kind, 'native')
  assert.equal(bare.iconName, 'keyboard')
})

test('zero duration stays open and invalid payloads are rejected', () => {
  const p = Osd.parse(JSON.stringify({ icon: 'media', message: 'Playing', duration: '0' }), 6000)
  assert.equal(p.duration, 0)
  assert.equal(p.until, Number.MAX_SAFE_INTEGER)
  const zeroMax = Osd.parse(JSON.stringify({ icon: 'volume-high', value: '1', max: '0' }), 6000)
  assert.equal(zeroMax.maxValue, 1)
  assert.equal(zeroMax.value, 1)
  assert.equal(zeroMax.level, 1)
  assert.equal(Osd.parse('not json', 6000), null)
  assert.equal(Osd.parse('[]', 6000), null)
  assert.equal(Osd.parse('null', 6000), null)
})


test('native payload preserves audioSink for output-specific HUD icons', () => {
  const p = Osd.parse(JSON.stringify({
    icon: 'volume-high', value: '57',
    audioSink: 'alsa_output.platform-sound.HiFi__Headphones__sink'
  }), 1000)
  assert.equal(p.audioSink, 'alsa_output.platform-sound.HiFi__Headphones__sink')
})

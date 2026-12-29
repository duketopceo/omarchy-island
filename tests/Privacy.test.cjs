'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Privacy = require('../Privacy.js')

test('micInUse accepts capture streams and rejects sinks, passive and monitor nodes', () => {
  const base = { isStream: true, isSink: false, props: { 'media.class': 'Stream/Input/Audio' } }
  assert.equal(Privacy.micInUse([base]), true)
  assert.equal(Privacy.micInUse([{ ...base, isSink: true }]), false)
  assert.equal(Privacy.micInUse([{ ...base, isStream: false }]), false)
  assert.equal(Privacy.micInUse([{ ...base, props: { ...base.props, 'node.passive': true } }]), false)
  assert.equal(Privacy.micInUse([{ ...base, props: { ...base.props, 'stream.monitor': 'true' } }]), false)
  assert.equal(Privacy.micInUse([{ ...base, props: { ...base.props, 'media.category': 'Monitor' } }]), false)
  assert.equal(Privacy.micInUse([{ ...base, props: { ...base.props, 'stream.capture.sink': true } }]), false)
})

test('dotColor fixes hue by kind and clamps saturation and lightness', () => {
  assert.deepEqual(Privacy.dotColor('camera', { s: 0.1, l: 0.2 }), { h: 130 / 360, s: 0.55, l: 0.45 })
  assert.deepEqual(Privacy.dotColor('mic', { s: 0.9, l: 0.9 }), { h: 30 / 360, s: 0.9, l: 0.65 })
})

test('parseCamera accepts a line and fails closed on malformed input', () => {
  assert.deepEqual(Privacy.parseCamera('{"inUse":true,"apps":["cheese",4]}'),
    { inUse: true, apps: ['cheese', '4'] })
  assert.deepEqual(Privacy.parseCamera('not json'), { inUse: false, apps: [] })
  assert.deepEqual(Privacy.parseCamera('{"inUse":"true","apps":[]}'), { inUse: false, apps: [] })
})

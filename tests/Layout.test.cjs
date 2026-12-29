'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Geom = require('../Geom.js')
const Notch = require('../Notch.js')

test('card geometry fits Boring-width Home and clamps narrow screens', () => {
  assert.deepEqual(Geom.cardSize(1728), { width: 720, height: 420 })
  assert.equal(Geom.cardSize(640).width, 624)
  assert.equal(Geom.cardSize(640).height, 420)
})

test('Home expanded surface is 720 wide with the compact band plus its body', () => {
  const g = { hasCutout: true, cameraWidth: 186, compactHeight: 32 }
  assert.deepEqual(Notch.expanded(g, 'home', { screenWidth: 1728 }), { width: 720, height: 224, top: 24, bottom: 32 })
  assert.equal(Notch.expanded(g, 'home', { screenWidth: 600 }).width, 584)
  const utility = Notch.expanded(g, 'utility', { screenWidth: 1728, height: 500 })
  assert.deepEqual(utility, { width: 640, height: 380, top: 24, bottom: 36 })
})

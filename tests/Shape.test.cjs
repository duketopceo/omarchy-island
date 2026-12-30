'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Shape = require('../Shape.js')

test('compact outline keeps Boring shoulders inset by the top radius', () => {
  const g = Shape.build(186, 32, 6.67, 10.67, 1)
  assert.equal(g.shoulder, 1)
  assert.equal(g.inset, 6.67)
  assert.equal(g.fill[0].x, 0)
  assert.equal(g.fill[1].x, 186)
  assert.equal(g.fill[2].x, 186 - 6.67)
  assert.equal(g.fill[2].y, 6.67)
})

test('expanded outline is a full-width rounded card with no side inset', () => {
  const g = Shape.build(720, 224, 24, 32, 0)
  assert.equal(g.shoulder, 0)
  assert.equal(g.inset, 0)
  assert.equal(g.fill[0].x, 24)
  assert.equal(g.fill[1].x, 696)
  assert.equal(g.fill[2].x, 720)
  assert.equal(g.fill[2].y, 24)
  assert.equal(g.fill[3].x, 720)
})

test('shoulder blends and clamps between compact and expanded', () => {
  const half = Shape.build(720, 224, 24, 32, 0.5)
  assert.equal(half.shoulder, 0.5)
  assert.equal(half.inset, 12)
  assert.equal(half.fill[0].x, 12)
  assert.equal(half.fill[2].x, 708)
  assert.equal(Shape.build(720, 224, 24, 32, 4).shoulder, 1)
  assert.equal(Shape.build(720, 224, 24, 32, -1).shoulder, 0)
})

test('IslandWindow drives the shoulder from live open progress', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'IslandWindow.qml'), 'utf8')
  assert.match(source, /readonly property real shoulder: !win\.geom\.hasCutout \? 0/)
  assert.match(source, /win\.spring\.preset\.name === "open" \? 1 - open : 0/)
  assert.match(source, /Outline\.build\(body\.width, body\.height, body\.topR, body\.bottomR, body\.shoulder\)/)
})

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


test('HUD drop keeps the full top band and a centered content-width lobe', () => {
  const g = Shape.drop(334, 56, 10.67, 10.67, 1, 32, 202)
  assert.equal(g.width, 334)
  assert.equal(g.height, 56)
  assert.equal(g.bandHeight, 32)
  assert.equal(g.dropWidth, 202)
  assert.equal(g.lobeX, 66)
  assert.equal(g.lobeY, 32)
  assert.equal(g.bottomR, 10.67)
  assert.equal(g.fill[0].x, 0)
  assert.equal(g.fill[1].x, 334)
  assert.equal(g.fill[3].x, 334 - 10.67)
  assert.equal(g.fill[3].y, 32)
  assert.equal(g.fill[4].x, 268 + g.fillet)
  assert.equal(g.fill[4].y, 32)
  assert.equal(g.fill[1].y, 0)
  const bottom = g.fill.filter(s => s.y === 56)
  assert.deepEqual(bottom.map(s => s.x), [257.33, 76.67])
})

test('HUD drop narrows for icon-only and clamps to the body', () => {
  const icon = Shape.drop(334, 56, 10.67, 10.67, 1, 32, 56)
  assert.equal(icon.dropWidth, 56)
  assert.equal(icon.lobeX, 139)
  assert.equal(icon.bottomR, 10.67)
  const wide = Shape.drop(200, 56, 10.67, 10.67, 1, 32, 400)
  assert.equal(wide.dropWidth, 200)
  assert.equal(wide.lobeX, 0)
})

test('HUD drop falls back to the normal outline when there is no lobe', () => {
  const base = Shape.build(334, 56, 10.67, 10.67, 1)
  assert.deepEqual(Shape.drop(334, 56, 10.67, 10.67, 1, 56, 202).fill, base.fill)
  assert.deepEqual(Shape.drop(334, 56, 10.67, 10.67, 1, 32, 0).fill, base.fill)
})

test('IslandWindow uses the narrow HUD drop only for the HUD activity', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'IslandWindow.qml'), 'utf8')
  assert.match(source, /readonly property bool hudDrop: win\.slot === "pill"/)
  assert.match(source, /Outline\.drop\(body\.width, body\.height, body\.topR, body\.bottomR, body\.shoulder,\s*pill\.bandHeight, pill\.hudDropW\)/)
  assert.match(source, /Outline\.build\(body\.width, body\.height, body\.topR, body\.bottomR, body\.shoulder\)/)
})

const test = require("node:test")
const assert = require("node:assert/strict")
const Palette = require("../Palette.js")

test("dominant averages opaque pixels within a bucket and ignores transparency", () => {
  const pixels = new Uint8ClampedArray([
    250, 0, 0, 255,
    200, 0, 0, 255,
    0, 255, 0, 0
  ])
  const result = Palette.dominant(pixels)
  assert.equal(result.length, 1)
  assert.ok(Math.abs(result[0].r - 225 / 255) < 1e-9)
  assert.equal(result[0].g, 0)
  assert.equal(result[0].b, 0)
})

test("dominant drops buckets below the minimum pixel share", () => {
  const pixels = []
  for (let i = 0; i < 50; i++) pixels.push(240, 0, 0, 255)
  pixels.push(0, 0, 240, 255)
  const result = Palette.dominant(new Uint8ClampedArray(pixels))
  assert.equal(result.length, 1)
  assert.ok(result[0].r > 0.9)
})

test("dominant returns no colors for empty or unusable input", () => {
  assert.deepEqual(Palette.dominant([]), [])
  assert.deepEqual(Palette.dominant(null), [])
  assert.deepEqual(Palette.dominant(new Uint8ClampedArray([1, 2, 3, 0])), [])
})

test("equalizer fallback is neutral and uses the default gradient stops", () => {
  const p = Palette.equalizer([])
  assert.equal(p.dark, false)
  assert.equal(p.base.s, 0)
  assert.equal(p.base.l, 0.36)
  assert.equal(p.highlight.l, 0.55)
  assert.deepEqual(p.avg, { r: 0.2, g: 0.2, b: 0.2 })
})

test("equalizer neutralizes grayscale art instead of tinting it", () => {
  const p = Palette.equalizer([{ r: 0.5, g: 0.5, b: 0.5 }])
  assert.equal(p.base.s, 0)
  assert.equal(p.highlight.s, 0)
  assert.ok(p.highlight.l > p.base.l)
  assert.equal(p.dark, false)
})

test("equalizer lifts saturated art and flags dark art", () => {
  const p = Palette.equalizer([{ r: 1, g: 0, b: 0 }])
  assert.equal(p.dark, true)
  assert.equal(p.base.h, 0)
  assert.ok(Math.abs(p.base.s - 0.92) < 1e-9)
  assert.ok(Math.abs(p.base.l - 0.36) < 1e-9)
  assert.ok(Math.abs(p.highlight.l - 0.7) < 1e-9)
  assert.ok(p.highlight.l > p.base.l)
  assert.ok(p.highlight.s < p.base.s)
})

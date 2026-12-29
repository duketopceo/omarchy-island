const test = require("node:test")
const assert = require("node:assert/strict")
const Clock = require("../Clock.js")
const Notch = require("../Notch.js")

const cutout = { hasCutout: true, cameraWidth: 186, compactHeight: 32 }

test("time uses a 12-hour clock with minute padding", () => {
  assert.equal(Clock.time(new Date(2026, 11, 28, 20, 5)), "8:05")
  assert.equal(Clock.time(new Date(2026, 11, 28, 0, 7)), "12:07")
  assert.equal(Clock.time(new Date(2026, 11, 28, 12, 0)), "12:00")
})

test("date is short weekday and day number", () => {
  assert.equal(Clock.date(new Date(2026, 11, 28, 12, 0)), "Mon 28")
  assert.equal(Clock.date(new Date(2027, 0, 3, 12, 0)), "Sun 3")
})

test("idle compact has room for date and clock beside the cutout", () => {
  const g = Notch.compact(cutout, { kind: "" })
  assert.equal(g.width, 334)
  assert.equal(g.earWidth, 74)
  assert.equal(g.dotSlot, 0)
})

test("media compact fits clock, artwork, and equalizer in separate ears", () => {
  const g = Notch.compact(cutout, { kind: "media" })
  const eqWidth = 6 * 2.1 + 5 * 1.8
  const mediaWidth = 22 + 4 + eqWidth
  assert.equal(g.width, 334)
  assert.equal(g.earWidth, 74)
  assert.ok(g.earWidth - mediaWidth >= Notch.TRAIL_PAD,
    `media cluster ${mediaWidth} keeps ${Notch.TRAIL_PAD}px trailing inset in ear ${g.earWidth}`)
})

test("privacy dots reserve room and media falls back to equalizer only", () => {
  const g = Notch.compact(cutout, { kind: "media", dots: 2 })
  const eqWidth = 6 * 2.1 + 5 * 1.8
  const rightUsable = g.earWidth - g.dotSlot
  assert.equal(g.width, 360)
  assert.equal(g.dotSlot, 26)
  assert.equal(rightUsable, 61)
  assert.ok(eqWidth + Notch.TRAIL_PAD <= rightUsable,
    `equalizer ${eqWidth} plus trailing inset fits usable ear ${rightUsable}`)
})

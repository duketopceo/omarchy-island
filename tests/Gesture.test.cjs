'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Gesture = require('../Gesture.js')

const opts = extra => Object.assign({
  cardShown: true, mediaSurface: true, canGoPrevious: false, canGoNext: true
}, extra || {})

test('start is lazy, locks the dominant axis, and cancels when claimed at start or during move', () => {
  const claimedStart = Gesture.start(10, 10, { claimed: true })
  assert.equal(claimedStart.active, false); assert.equal(claimedStart.cancelled, true); assert.equal(claimedStart.claimed, true)
  const claimedOut = Gesture.decide(claimedStart, opts())
  assert.equal(claimedOut.action, 'none'); assert.equal(claimedOut.reason, 'claimed'); assert.equal(claimedOut.state.active, false)

  let s = Gesture.start(100, 200)
  s = Gesture.move(s, 104, 203)
  assert.equal(s.active, true); assert.equal(s.axis, ''); assert.equal(s.reason, '')
  s = Gesture.move(s, 115, 204)
  assert.equal(s.axis, 'horizontal'); assert.equal(s.dx, 15)
  // Once locked horizontal, vertical movement does not flip the axis.
  s = Gesture.move(s, 116, 260)
  assert.equal(s.axis, 'horizontal')

  let v = Gesture.start(10, 10)
  v = Gesture.move(v, 12, 30)
  assert.equal(v.axis, 'vertical'); assert.equal(v.progress, 20 / 48)

  let c = Gesture.move(Gesture.start(0, 0), 4, 4, { claim: true })
  assert.equal(c.cancelled, true); assert.equal(c.claimed, true)
  assert.equal(Gesture.decide(c, opts()).action, 'none')
  assert.equal(Gesture.feedback(c).x, 0); assert.equal(Gesture.feedback(c).y, 0)
})

test('horizontal below threshold cancels and never skips', () => {
  let s = Gesture.start(200, 100)
  s = Gesture.move(s, 170, 100)
  assert.equal(s.axis, 'horizontal'); assert.equal(s.progress, 30 / 48)
  const out = Gesture.finish(s, 175, 100, opts())
  assert.equal(out.action, 'none'); assert.equal(out.state.fired, false)
  assert.equal(out.reason, 'below-threshold'); assert.equal(out.state.active, false)
})

test('valid horizontal swipe skips next only when the media surface advertises that capability', () => {
  let next = Gesture.start(200, 100)
  next = Gesture.finish(next, 120, 102, opts())
  assert.equal(next.action, 'next'); assert.equal(next.state.fired, true); assert.equal(next.reason, 'next'); assert.equal(next.state.active, false)

  let unsupportedNext = Gesture.start(200, 100)
  unsupportedNext = Gesture.finish(unsupportedNext, 120, 100, opts({ canGoNext: false }))
  assert.equal(unsupportedNext.action, 'none'); assert.equal(unsupportedNext.reason, 'unsupported')

  let prev = Gesture.start(100, 100)
  prev = Gesture.finish(prev, 170, 100, opts({ canGoPrevious: true }))
  assert.equal(prev.action, 'previous'); assert.equal(prev.reason, 'previous')

  let unsupportedPrev = Gesture.start(100, 100)
  unsupportedPrev = Gesture.finish(unsupportedPrev, 170, 100, opts({ canGoPrevious: false }))
  assert.equal(unsupportedPrev.action, 'none'); assert.equal(unsupportedPrev.reason, 'unsupported')

  let notMedia = Gesture.start(200, 100)
  notMedia = Gesture.finish(notMedia, 120, 100, opts({ mediaSurface: false }))
  assert.equal(notMedia.action, 'none'); assert.equal(notMedia.reason, 'not-media')
})

test('downward swipe dismisses only a shown card and upward never dismisses', () => {
  let down = Gesture.start(100, 100)
  down = Gesture.finish(down, 100, 160, opts())
  assert.equal(down.action, 'dismiss'); assert.equal(down.state.fired, true); assert.equal(down.reason, 'dismiss')

  let up = Gesture.start(100, 200)
  up = Gesture.finish(up, 100, 120, opts())
  assert.equal(up.action, 'none'); assert.equal(up.reason, 'upward')
  assert.equal(up.state.fired, false)
  assert.equal(Gesture.feedback(up).y, 0)

  let hidden = Gesture.start(100, 100)
  hidden = Gesture.finish(hidden, 100, 160, opts({ cardShown: false }))
  assert.equal(hidden.action, 'none'); assert.equal(hidden.reason, 'below-threshold')
})

test('downward drag dismisses once and release cannot fire a second action', () => {
  let s = Gesture.start(100, 100)
  s = Gesture.move(s, 100, 140)
  // decide is used on release; finish is the move+decide path.
  s = Gesture.finish(s, 100, 150, opts())
  assert.equal(s.action, 'dismiss'); assert.equal(s.state.fired, true)
  const again = Gesture.decide(s.state, opts())
  assert.equal(again.action, 'none'); assert.equal(again.reason, 'dismiss')
  const refinished = Gesture.finish(s.state, 100, 200, opts())
  assert.equal(refinished.action, 'none')
})

test('pointer cancel ends the gesture without action, even after crossing threshold', () => {
  let s = Gesture.start(200, 100)
  s = Gesture.move(s, 80, 100)
  assert.equal(s.progress, 1)
  const c = Gesture.cancel(s)
  assert.equal(c.active, false); assert.equal(c.cancelled, true); assert.equal(c.fired, false); assert.equal(c.reason, 'cancelled')
  assert.equal(Gesture.decide(c, opts()).action, 'none')
  assert.equal(Gesture.feedback(c).x, 0)
})

test('feedback follows progress, direction, and animation scale without changing gesture decisions', () => {
  let right = Gesture.start(0, 0)
  right = Gesture.move(right, 24, 0)
  const f100 = Gesture.feedback(right, 100)
  assert.equal(f100.x, 12); assert.equal(f100.y, 0); assert.equal(f100.progress, 0.5); assert.equal(f100.scale, 1)
  assert.equal(Gesture.feedback(right, 200).x, 24)
  assert.equal(Gesture.feedback(right, 0).x, 0)
  assert.equal(Gesture.feedback(right, 50).x, 6)
  const down = Gesture.move(Gesture.start(0, 0), 0, 24)
  assert.equal(Gesture.feedback(down, 100).y, 12)
  // Negative clamps to 0; nonnumeric garbage falls back to 100.
  assert.equal(Gesture.feedback(right, -5).scale, 0)
  assert.equal(Gesture.feedback(right, 'bad').scale, 1)
  assert.equal(Gesture.feedback(right, 200).scale, 2)
  // Scale never changes whether a swipe decides to next/dismiss.
  let a = Gesture.start(200, 100); let b = Gesture.start(200, 100)
  a = Gesture.finish(a, 120, 100, opts())
  b = Gesture.finish(b, 120, 100, opts())
  assert.equal(a.action, b.action)
})

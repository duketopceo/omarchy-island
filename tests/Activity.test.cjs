'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Activity = require('../Activity.js')

// Characterization of the slot-holding behavior the Island relies on before
// U2 adds minimal-view descriptors and a secondary bubble descriptor.

const NOW = 1000
const act = (id, priority, extra) => Object.assign({ id, active: true, priority, text: id, glyph: '', card: id }, extra || {})

test('isLive needs active, nonempty text and an unexpired record', () => {
  assert.equal(Activity.isLive(act('a', 10), NOW), true)
  assert.equal(Activity.isLive(act('a', 10, { active: false }), NOW), false)
  assert.equal(Activity.isLive(act('a', 10, { text: '' }), NOW), false)
  assert.equal(Activity.isLive(act('a', 10, { until: NOW }), NOW), false)
  assert.equal(Activity.isLive(act('a', 10, { until: NOW + 1 }), NOW), true)
})

test('closed card shows priority order, ties keep list order, and cardOnly is hidden', () => {
  const out = Activity.layout([
    act('low', 10), act('high', 90), act('tieA', 50), act('tieB', 50),
    act('rowOnly', 99, { cardOnly: true })
  ], [], false, NOW)
  assert.deepEqual(out.rows.map(a => a.id), ['tieA', 'tieB'])
  assert.equal(out.top.id, 'high')
  assert.equal(out.second.id, 'tieA')
  assert.deepEqual(out.held, [])
})

test('an expired activity leaves the layout and another fills the gap', () => {
  const out = Activity.layout([
    act('gone', 90, { until: NOW - 1 }), act('live', 10)
  ], [], false, NOW)
  assert.equal(out.top.id, 'live')
  assert.equal(out.second, null)
  assert.equal(out.rows.length, 0)
})

test('open card holds prior slot ids while they stay live', () => {
  const held = ['top', 'row1', 'row2']
  const out = Activity.layout([
    act('newHigh', 100), act('top', 10), act('row1', 20), act('row2', 30)
  ], held, true, NOW)
  assert.equal(out.top.id, 'top')
  assert.deepEqual(out.rows.map(a => a.id), ['row1', 'row2'])
  assert.deepEqual(out.held, held)
})

test('open card fills a free slot from live activities and never puts cardOnly on top', () => {
  const out = Activity.layout([
    act('onlyCard', 90, { cardOnly: true }), act('live', 10)
  ], ['live'], true, NOW)
  assert.equal(out.top.id, 'live')
  assert.deepEqual(out.rows.map(a => a.id), ['onlyCard'])
  assert.equal(out.second, null)
  assert.deepEqual(out.held, ['live', 'onlyCard'])
})

test('open card closes an empty top slot with the first non-cardOnly row', () => {
  const out = Activity.layout([
    act('cardRow', 90, { cardOnly: true }), act('rowLive', 10)
  ], ['cardRow', 'rowLive'], true, NOW)
  assert.equal(out.top.id, 'rowLive')
  assert.deepEqual(out.rows.map(a => a.id), ['cardRow'])
  assert.deepEqual(out.held, ['rowLive', 'cardRow'])
})

test('a cardOnly activity never occupies the top slot when filling gaps', () => {
  const out = Activity.layout([
    act('cardA', 99, { cardOnly: true }), act('cardB', 98, { cardOnly: true })
  ], [], true, NOW)
  assert.equal(out.top, null)
  assert.deepEqual(out.rows.map(a => a.id), ['cardA', 'cardB'])
  assert.equal(out.second, null)
})

// ---- U2: descriptors, promotion, and detached secondary bubble ----

test('normalize adds compact and minimal descriptors while keeping every field', () => {
  const raw = act('media', 40, { text: 'A very long track title', glyph: 'G', art: 'file://art.png' })
  const n = Activity.normalize(raw)
  assert.equal(n.id, 'media'); assert.equal(n.art, 'file://art.png')
  assert.deepEqual(n.compact, { text: 'A very long track title', glyph: 'G' })
  assert.deepEqual(n.minimal, { text: 'A very …', glyph: 'G' })
  const custom = Activity.normalize(act('timer', 50, { text: '04:59', compact: { text: '5m', glyph: 'T' }, minimal: { text: '4:59', glyph: '' } }))
  assert.deepEqual(custom.compact, { text: '5m', glyph: 'T' })
  assert.deepEqual(custom.minimal, { text: '4:59', glyph: '' })
  const short = Activity.normalize(act('charging', 30, { text: '62%', glyph: 'B' }))
  assert.deepEqual(short.minimal, { text: '62%', glyph: 'B' })
  const fallback = Activity.normalize(act('x', 10, { text: '9', minimal: { text: '', glyph: '' } }))
  assert.deepEqual(fallback.minimal, fallback.compact)
})

test('two live activities become one primary and one secondary; a cardOnly third stays a card row only', () => {
  const list = [act('media', 40), act('timer', 20), act('calendar', 99, { cardOnly: true })]
  const closed = Activity.layout(list, [], false, NOW)
  assert.equal(closed.top.id, 'media')
  assert.equal(closed.second.id, 'timer')
  assert.deepEqual(closed.rows.map(a => a.id), ['timer'])
  assert.equal(closed.top.minimal.text, 'media')
  const open = Activity.layout(list, ['media', 'timer'], true, NOW)
  assert.equal(open.top.id, 'media')
  assert.deepEqual(open.rows.map(a => a.id), ['timer', 'calendar'])
  assert.equal(open.second.id, 'timer')
  assert.deepEqual(open.held, ['media', 'timer', 'calendar'])
})

test('activating the secondary promotes it and the old top becomes the new secondary', () => {
  const list = [act('media', 80), act('timer', 20), act('charging', 10)]
  const before = Activity.layout(list, [], false, NOW)
  assert.equal(before.top.id, 'media'); assert.equal(before.second.id, 'timer'); assert.equal(before.rows[1].id, 'charging')
  const after = Activity.layout(list, [], false, NOW, 'timer')
  assert.equal(after.top.id, 'timer')
  assert.equal(after.second.id, 'media')
  assert.equal(after.rows[1].id, 'charging')
  // Promotion also wins the held top slot on an open card, moving the old
  // top into the promoted activity's row or the first free row.
  const open = Activity.layout(list, ['media', 'timer', 'charging'], true, NOW, 'timer')
  assert.equal(open.top.id, 'timer')
  assert.equal(open.rows[0].id, 'media')
  assert.equal(open.rows[1].id, 'charging')
  assert.deepEqual(open.held, ['timer', 'media', 'charging'])
  // A promoted id that is gone never resurrects.
  const expired = Activity.layout([act('media', 80, { until: NOW - 1 })], [], false, NOW, 'media')
  assert.equal(expired.top, null)
})

const rectsOverlap = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x &&
  a.y < b.y + b.height && a.y + a.height > b.y

test('bubbleRect stays outside the notch body, inside margins, and hides for card/fullscreen', () => {
  const out = Activity.layout([act('media', 80, { text: 'Song title', glyph: 'G' }), act('timer', 20)], [], false, NOW)
  const opts = { stageWidth: 744, stageHeight: 420, bodyWidth: 334, bodyHeight: 32, cardShown: false, fullscreen: false }
  const b = Activity.bubbleRect(out, opts)
  assert.equal(b.show, true); assert.equal(b.activity.id, 'timer')
  const body = { x: (744 - 334) / 2, y: 0, width: 334, height: 32 }
  assert.equal(rectsOverlap(b.rect, body), false)
  assert.equal(b.rect.x - (body.x + body.width) >= Activity.BUBBLE_GAP, true)
  assert.ok(b.rect.x >= Activity.BUBBLE_MARGIN && b.rect.y >= Activity.BUBBLE_MARGIN)
  assert.ok(b.rect.x + b.rect.width <= 744 - Activity.BUBBLE_MARGIN)
  // Different body widths (pill, alert, mid-spring) never overlap either.
  for (const bodyWidth of [240, 280, 334, 360, 430, 505]) {
    for (const bodyHeight of [32, 38, 80, 260]) {
      const r = Activity.bubbleRect(out, {
        stageWidth: 744, stageHeight: 420, bodyWidth, bodyHeight, cardShown: false, fullscreen: false
      })
      if (!r.show) continue
      assert.equal(rectsOverlap(r.rect, { x: (744 - bodyWidth) / 2, y: 0, width: bodyWidth, height: bodyHeight }), false,
        `overlap at ${bodyWidth}x${bodyHeight}`)
    }
  }
  assert.equal(Activity.bubbleRect(out, Object.assign({}, opts, { cardShown: true })).show, false)
  assert.equal(Activity.bubbleRect(out, Object.assign({}, opts, { fullscreen: true })).show, false)
  // No non-overlapping place fits: bubble hides instead of overlapping.
  const tiny = Activity.bubbleRect(out, {
    stageWidth: 360, stageHeight: 64, bodyWidth: 334, bodyHeight: 32, cardShown: false, fullscreen: false
  })
  assert.equal(tiny.show, false)
})

test('bubble disappears when the secondary expires, the card opens, or a promoted cardOnly owns the row', () => {
  const held = ['media']
  const secondary = act('timer', 20, { until: NOW + 50 })
  const list = [act('media', 80), secondary, act('calendar', 99, { cardOnly: true })]
  const closed = Activity.layout(list, held, false, NOW)
  assert.equal(closed.top.id, 'media'); assert.equal(closed.second.id, 'timer')
  const shown = Activity.bubbleRect(closed, { stageWidth: 744, stageHeight: 420, bodyWidth: 334, bodyHeight: 32 })
  assert.equal(shown.show, true)
  // Expiry drops the second while the primary is unchanged.
  const expired = Activity.layout(list, held, false, NOW + 60)
  assert.equal(expired.top.id, 'media'); assert.equal(expired.second, null)
  assert.equal(expired.rows.some(a => a.id === 'calendar'), false)
  assert.equal(Activity.bubbleRect(expired, { stageWidth: 744, stageHeight: 420, bodyWidth: 334, bodyHeight: 32 }).show, false)
  // Opening the card hides the bubble; held primary keeps its top slot.
  const open = Activity.layout(list, held, true, NOW)
  assert.equal(open.top.id, 'media')
  assert.equal(open.held[0], 'media')
  assert.equal(open.held.includes('timer'), true); assert.equal(open.held.includes('calendar'), true)
  assert.equal(open.rows.some(a => a.id === 'calendar' && a.cardOnly === true), true)
  assert.equal(open.second.id, 'timer')
  assert.equal(Activity.bubbleRect(open, { stageWidth: 744, stageHeight: 420, bodyWidth: 334, bodyHeight: 260, cardShown: true }).show, false)
  // Close again: primary stays held/primary, secondary returns.
  const closedAgain = Activity.layout(list, open.held, false, NOW)
  assert.equal(closedAgain.top.id, 'media'); assert.equal(closedAgain.second.id, 'timer')
  assert.equal(Activity.bubbleRect(closedAgain, { stageWidth: 744, stageHeight: 420, bodyWidth: 334, bodyHeight: 32 }).show, true)
})

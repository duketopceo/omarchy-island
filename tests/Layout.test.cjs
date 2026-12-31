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

test('HUD drops below the notch without widening the idle pill', () => {
  const g = { hasCutout: true, cameraWidth: 186, compactHeight: 32 }
  const idle = Notch.compact(g, { kind: '' })
  const hud = Notch.compact(g, { kind: 'hud' })
  assert.equal(Notch.HUD_DROP_H, 24)
  assert.equal(hud.width, idle.width)
  assert.equal(hud.height, idle.height + Notch.HUD_DROP_H)
  const bare = { hasCutout: false, cameraWidth: 160, compactHeight: 32 }
  assert.equal(Notch.compact(bare, { kind: 'hud' }).width, Notch.compact(bare, { kind: '' }).width)
  assert.equal(Notch.compact(bare, { kind: 'hud' }).height, 32 + Notch.HUD_DROP_H)
})

const Layout = require('../Layout.js')

test('Home sits on one 4 px grid with exact column and band edges', () => {
  const cols = Layout.homeColumns(Layout.home.width)
  assert.equal(Layout.home.width % Layout.base, 0)
  assert.equal(cols.mainX, Layout.home.pad)
  assert.equal(cols.mainW, 432)
  assert.equal(cols.calendarX, 480)
  assert.equal(cols.calendarW, 216)
  assert.equal(cols.calendarX + cols.calendarW + Layout.home.pad, Layout.home.width)
  assert.equal(cols.calendarX - (cols.mainX + cols.mainW), Layout.home.colGap)
  assert.equal(Layout.home.headerY + Layout.home.headerH + 4, Layout.home.bodyY)
  assert.equal(Layout.home.bodyY + Layout.home.bodyH + Layout.home.bottomPad, 224)
})

test('Home calendar and idle panel fill the same body height on grid', () => {
  const h = Layout.home
  assert.equal(h.eventsY + Layout.stackHeight(3, h.eventH, 0), h.bodyH)
  assert.equal(h.calMonthW + h.weekCellW * 7, h.calW)
  assert.equal(h.idleGridY + Layout.stackHeight(2, h.tileH, h.tileGap), h.bodyH)
  assert.equal(h.artY * 2 + h.art, h.bodyH)
  assert.equal(h.playerControlsY + 32, h.art)
  assert.equal(Layout.homeColumns(h.width).mainW - (h.art + h.artGap), 304)
  assert.equal((Layout.homeColumns(h.width).mainW - h.tileGap) / 2, 212)
})

test('Messages uses the utility inset and exact two-column rhythm', () => {
  const w = 640
  const inner = w - Layout.utility.pad * 2
  assert.equal(inner, 592)
  assert.equal(Layout.evenColumnWidth(inner, Layout.messages.cols, Layout.messages.colGap), 290)
  assert.equal(Layout.messages.headH + Layout.messages.sectionGap
    + Layout.stackHeight(3, Layout.messages.tileH, Layout.messages.rowGap), 224)
  assert.equal(Layout.messages.tilePad + Layout.messages.avatar
    + Layout.messages.avatarGap + Layout.messages.avatarGap, 72)
})

test('Shelf uses the same inset, control height and scroll gutter', () => {
  const inner = 640 - Layout.utility.pad * 2
  assert.equal(Layout.utility.headerH, 72)
  assert.equal(Layout.utility.bottomPad, 8)
  assert.equal(inner - Layout.shelf.scrollGutter, 580)
  assert.equal(Layout.shelf.rowH, 56)
  assert.equal(Layout.shelf.actionH, Layout.utility.pad + 4)
  assert.equal(Layout.stackHeight(4, Layout.shelf.rowH, Layout.shelf.gap), 248)
  assert.equal(Layout.shelf.emptyH, Layout.messages.emptyH)
})


test('HUD lobe follows its row width instead of leaving empty wings', () => {
  assert.equal(Notch.HUD_DROP_PAD, 16)
  assert.equal(Notch.HUD_DROP_MAX_W, 236)
  const band = 334
  // Icon 20 + gap 10 + max bar 140 = 170; both side pads add 32.
  assert.equal(Notch.hudDropWidth(170, band, true), 202)
  assert.equal(Notch.hudDropWidth(20, band, true), 56)
  assert.equal(Notch.hudDropWidth(130, band, true), 162)
  assert.equal(Notch.hudDropWidth(300, band, true), 236)
  assert.equal(Notch.hudDropMaxWidth(band, true), 236)
  assert.equal(Notch.hudDropMaxWidth(220, false), 204)
  // The lobe never widens the compact band or exceeds its own notchless pill.
  assert.ok(Notch.hudDropWidth(300, band, true) < Notch.compact({ hasCutout: true, cameraWidth: 186, compactHeight: 32 }, { kind: 'hud' }).width)
  assert.equal(Notch.hudDropWidth(300, 220, false), 204)
})

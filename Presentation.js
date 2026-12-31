// Pure presentation rules for the Island: compact sizing, surface choice,
// camera bridge, alert layout and visibility. ES5, no Qt types.
//
// geom = Geom.compute(...) output.

var EAR_MIN = 56
var EAR_MAX = 120
var DOT_SIZE = 8
var DOT_GAP = 4
var DOT_PAD = 6     // space between the camera cutout and the first dot
var DOT_SLOT = 2 * DOT_SIZE + DOT_GAP + DOT_PAD   // 26: two dots, their gap, and the pad
var ALERT_W = 360
var ALERT_H = 76

// Same values as Geom.COMPACT_MIN_W / SCREEN_MARGIN; QML imports this file alone.
var COMPACT_MIN_W = 184
var SCREEN_MARGIN = 16

function _num(v) {
  var n = Number(v)
  return isFinite(n) ? n : 0
}

// Surface role for each display and state (KTD2). The physical camera bridge
// is a separate shape layer, never a surface family.
function surface(hasCutout, mode) {
  var m = String(mode || "").toLowerCase()
  if (m === "alert" || m === "notification" || m === "notifications") return "notifications"
  if (m === "card" || m === "expanded") return "popups"
  if (m === "bubble" || m === "detached") return "popups"
  return "bar"
}

var BRIDGE_MODES = { compact: true, clock: true, hud: true, alert: true, card: true, expanded: true }

// Camera bridge descriptor: opaque black only over a matched physical cutout.
// Height is the physical logical cutout height, never the taller bar height.
function bridge(geom, mode) {
  var g = geom || {}
  var m = String(mode || "compact").toLowerCase()
  if (!g.hasCutout || !BRIDGE_MODES[m]) return null
  var h = _num(g.cutoutHeight)
  var w = _num(g.cameraWidth)
  if (h <= 0 || w <= 0) return null
  return { width: w, height: h, top: 0, bottomRadius: Math.min(h / 3, 14) }
}

// Display-local bridge rect for a body rect {x,y,width}. Null when no bridge.
function bridgeRect(geom, mode, body) {
  var b = bridge(geom, mode)
  if (!b) return null
  var bodyX = body ? _num(body.x) : 0
  var bodyY = body ? _num(body.y) : 0
  var bodyW = body ? _num(body.width) : _num((geom || {}).compactWidth)
  return { x: Math.round(bodyX + (bodyW - b.width) / 2), y: bodyY,
           width: b.width, height: b.height }
}

// A media pill shows only a thumbnail and equalizer bars, so on a screen with
// no cutout the pill is tight: two ears and a small gap, not a camera's width.
var MEDIA_EAR_MIN = 36
var MEDIA_GAP = 16

// wantEar: content width the widest ear needs, padding included. 0 = idle.
// opts = { dots: int, media?: bool, screenWidth?: number }
// On a cutout screen the closed body is exactly the camera when idle, and
// grows the ears (Boring Notch's closed chin) only for live content or dots.
function compact(geom, wantEar, opts) {
  var o = opts || {}
  var hasCutout = !!geom.hasCutout
  var dotSlot = o.dots > 0 ? DOT_SLOT : 0
  var cam = _num(geom.cameraWidth)
  var content = Math.max(0, _num(wantEar)) + dotSlot
  var ear, width
  if (hasCutout) {
    ear = content > 0 ? Math.min(EAR_MAX, content) : 0
    width = cam + 2 * ear
  } else {
    ear = Math.max(o.dots > 0 ? dotSlot + 12 : 12, Math.min(EAR_MAX, content))
    width = Math.max(COMPACT_MIN_W, cam + 2 * ear)
  }
  if (o.screenWidth !== undefined && o.screenWidth !== null) {
    width = Math.max(0, Math.min(width, _num(o.screenWidth) - SCREEN_MARGIN))
  }
  ear = Math.max(0, Math.min(EAR_MAX, Math.floor((width - cam) / 2)))
  var height = geom.compactHeight
  return {
    width: width,
    height: height,
    earWidth: ear,
    textWidth: Math.max(0, ear - dotSlot),
    dotSlot: dotSlot
  }
}

// Height of the open card, computed once when it opens (and again when the page
// changes), never while it is open, so the hot zone does not move under the
// pointer. Every page is as tall as its content, at least m.min, at most m.max.
// m = { band, pad, content, gap, pageRowH, max, min }
function cardHeight(m) {
  var h = _num(m.band) + _num(m.pad) + _num(m.content) + _num(m.gap) + _num(m.pageRowH) + _num(m.pad)
  return Math.min(_num(m.max), Math.max(_num(m.min), Math.ceil(h)))
}

var ALERT_ROW_H = 32

// Alert geometry. On a cutout display the bridge band is reserved at the top
// and content lives in a content-fit lobe below it; on a notchless display the
// alert uses compactHeight. Width is content-fit and clamped to the display.
function alertLayout(geom, kind, opts) {
  var g = geom || {}
  var k = String(kind || "")
  var base = g.hasCutout ? _num(g.cameraWidth) + 16 : 88
  var extra = 120
  if (k === "charging" || k === "battery") extra = 180
  else if (k === "bluetooth") extra = 150
  else if (k === "hud") extra = 140
  else if (k === "timer") extra = 170
  else if (k === "screenrecording" || k === "media") extra = 70
  var sw = opts && opts.screenWidth > 0 ? _num(opts.screenWidth) - SCREEN_MARGIN : 0
  var w = base + extra
  if (sw > 0) w = Math.min(w, sw)
  w = Math.min(w, (g.card && g.card.width) || w)
  var contentH = opts && opts.contentHeight > 0 ? Math.ceil(_num(opts.contentHeight)) : ALERT_ROW_H
  var bridgeH = g.hasCutout ? _num(g.cutoutHeight) : 0
  var height = g.hasCutout ? bridgeH + contentH : Math.max(26, _num(g.compactHeight))
  var contentY = g.hasCutout ? bridgeH : 0
  return {
    width: w, height: height,
    bridgeHeight: bridgeH, lobeY: contentY,
    lobeHeight: Math.max(0, height - contentY),
    contentY: contentY, contentHeight: Math.max(0, height - contentY)
  }
}

function alertSize(geom, kind, opts) {
  var l = alertLayout(geom, kind, opts)
  return { width: l.width, height: l.height }
}

// s = { cardShown, fullscreen, state }
function showAlert(s) {
  return s.state === "closed" && !s.fullscreen && !s.cardShown
}

// ---- split pill (KTD5) ----
// The pill's two slots from Activity.layout(): the main capsule's activity and
// the second capsule's, never more.
function split(layout) {
  return { main: (layout && layout.top) || null, second: (layout && layout.second) || null }
}

// The card page a compact click opens: media goes to Music; other activities
// keep the current page.
var SPLIT_PAGES = { "media": "music", "timer": "timer", "screenrecording": "recording" }
function splitTarget(activity) {
  return (activity && SPLIT_PAGES[activity.id]) || ""
}

// ---- list pages (Inbox, Shelf) ----
// The card's size is fixed while it is open, so an empty list keeps room for one
// row: an entry that arrives then has somewhere to show.
function reservedRows(live, cap) { return Math.max(1, Math.min(cap, live)) }
// The height of `n` rows; an empty list is at least as tall as its empty note.
// o: { rows, rowH, gap, empty, noteH }
function listHeight(o) {
  var h = o.rows * o.rowH + Math.max(0, o.rows - 1) * o.gap
  return o.empty ? Math.max(h, o.noteH) : h
}

if (typeof module !== "undefined") module.exports = {
  reservedRows: reservedRows, listHeight: listHeight,
  EAR_MIN: EAR_MIN, EAR_MAX: EAR_MAX, DOT_SIZE: DOT_SIZE,
  DOT_GAP: DOT_GAP, DOT_PAD: DOT_PAD, DOT_SLOT: DOT_SLOT, MEDIA_EAR_MIN: MEDIA_EAR_MIN, MEDIA_GAP: MEDIA_GAP, ALERT_W: ALERT_W, ALERT_H: ALERT_H,
  surface: surface, bridge: bridge, bridgeRect: bridgeRect, usesBridge: function(g, m) { return bridge(g, m) !== null },
  compact: compact, cardHeight: cardHeight, alertSize: alertSize, alertLayout: alertLayout, ALERT_ROW_H: ALERT_ROW_H,
  showAlert: showAlert, split: split, splitTarget: splitTarget
}

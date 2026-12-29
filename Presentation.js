// Pure presentation rules for the Island: compact sizing, surface choice,
// text contrast, alert size and visibility. ES5, no Qt types.
//
// geom = Geom.compute(...) output. Colors are {r, g, b} in 0..1.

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

// The body is the black notch on every screen and in every mode (Boring Notch
// look); kept as a function because callers and tests read the surface name.
function surface(hasCutout, mode) {
  return "notch"
}

function _lin(c) {
  var v = _num(c)
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

function _luminance(c) {
  return 0.2126 * _lin(c.r) + 0.7152 * _lin(c.g) + 0.0722 * _lin(c.b)
}

// WCAG contrast ratio, 1..21.
function contrast(a, b) {
  var la = _luminance(a)
  var lb = _luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

// Text color for text drawn on the black notch: the theme text color when it
// reads on black, else the theme background color (light on dark themes).
function textOnBlack(text, background) {
  return contrast(text, { r: 0, g: 0, b: 0 }) >= 4.5 ? "text" : "background"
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

function alertSize(geom, kind, opts) {
  var k = String(kind || "")
  var base = geom.hasCutout ? _num(geom.cameraWidth) + 16 : 88
  var extra = 120
  if (k === "charging" || k === "battery") extra = 180
  else if (k === "bluetooth") extra = 150
  else if (k === "hud") extra = 140
  else if (k === "timer") extra = 170
  else if (k === "screenrecording" || k === "media") extra = 70
  var sw = opts && opts.screenWidth > 0 ? _num(opts.screenWidth) - SCREEN_MARGIN : 0
  var w = base + extra
  if (sw > 0) w = Math.min(w, sw)
  w = Math.min(w, geom.card.width)
  return { width: w, height: Math.max(26, _num(geom.compactHeight)) }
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
  surface: surface, contrast: contrast, textOnBlack: textOnBlack,
  compact: compact, cardHeight: cardHeight, alertSize: alertSize, showAlert: showAlert, split: split, splitTarget: splitTarget
}

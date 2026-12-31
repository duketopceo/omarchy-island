// Pure geometry for the Island: camera width, cutout matching, closed notch
// and card sizes. ES5, no Qt types. All outputs are logical pixels.
//
// probe  = { cutouts: [{connector, width, height, top}], model: "j316" }
// screen = { name, width, height, physicalWidth, physicalHeight }

// Boring Notch's closed height on a non-notch screen is 32; a real cutout's
// logical height (top / scale) wins when it is taller.
var COMPACT_H = 32
// A screen with no cutout still gets a pill at least this wide.
var COMPACT_MIN_W = 184
var EAR_CAP = 56
var SCREEN_MARGIN = 16
var CARD_W = 720
var CARD_H = 420
var VIRTUAL_CAMERA_W = 160   // logical px for a pill with no real cutout
var MATCH_TOLERANCE = 4      // physical px
var FALLBACK_FRACTION = 0.12

// Camera width in physical px, by Apple model id. 0 = pre-notch, no cutout.
var MODEL_CAMERA = {
  j314: 372, j316: 372, j414: 372, j416: 372, j504: 372,
  j514: 372, j516: 372, j604: 372, j614: 372, j616: 372,
  j413: 322, j415: 322, j613: 322, j615: 322, j713: 322, j715: 322,
  j293: 0, j313: 0, j493: 0
}
var PANEL_WIDTH_CAMERA = { 3024: 372, 3456: 372, 2560: 322, 2880: 322 }

function _num(v) {
  var n = Number(v)
  return isFinite(n) ? n : 0
}

function isRotated(screen) {
  var s = screen || {}
  return (_num(s.physicalWidth) >= _num(s.physicalHeight)) !== (_num(s.width) >= _num(s.height))
}

// The cutout entry matching this screen, or null. Rotated outputs never match.
function matchCutout(cutouts, screen) {
  var s = screen || {}
  if (!Array.isArray(cutouts) || isRotated(s)) return null
  var name = String(s.name || "")
  for (var i = 0; i < cutouts.length; i++) {
    var c = cutouts[i]
    if (!c || !c.connector || name.indexOf(String(c.connector)) !== 0) continue
    if (Math.abs(_num(c.width) - _num(s.physicalWidth)) <= MATCH_TOLERANCE &&
        Math.abs(_num(c.height) - _num(s.physicalHeight)) <= MATCH_TOLERANCE) return c
  }
  return null
}

function scaleOf(screen) {
  var s = screen || {}
  var w = _num(s.width)
  var p = _num(s.physicalWidth)
  return w > 0 && p > 0 ? p / w : 1
}

// Camera width in physical px for a matched cutout; 0 means "no cutout".
function cameraPhysical(model, cutout) {
  if (!cutout) return 0
  var key = String(model || "")
  if (Object.prototype.hasOwnProperty.call(MODEL_CAMERA, key)) return MODEL_CAMERA[key]
  var byPanel = PANEL_WIDTH_CAMERA[_num(cutout.width)]
  if (byPanel) return byPanel
  return Math.round(_num(cutout.width) * FALLBACK_FRACTION)
}

// Closed width for a camera `cameraWidth` wide: the cutout itself on a notched
// screen, a small capsule floor otherwise.
function compactWidth(cameraWidth, screenWidth, hasCutout) {
  var w = hasCutout ? _num(cameraWidth) : Math.max(COMPACT_MIN_W, _num(cameraWidth) + 24)
  return Math.max(0, Math.min(w, _num(screenWidth) - SCREEN_MARGIN))
}

function cardSize(screenWidth, screenHeight) {
  var w = Math.max(0, Math.min(CARD_W, _num(screenWidth) - SCREEN_MARGIN))
  var h = CARD_H
  if (screenHeight !== undefined && screenHeight !== null && _num(screenHeight) > 0) {
    h = Math.max(0, Math.min(CARD_H, _num(screenHeight) - SCREEN_MARGIN))
  }
  return { width: w, height: h }
}

// Effective closed height for the top-bar footprint. A top bar supplies its
// thickness; without one (or with the bar moved off the top) the notchless
// default is 32. A matched cutout always keeps its own floor.
function barHeight(opts) {
  var o = opts || {}
  if (o.barAtTop === true && _num(o.barThickness) > 0) return Math.max(0, Math.round(_num(o.barThickness)))
  return COMPACT_H
}

// override: the plugin's cameraWidth setting in logical px, 0 = auto.
// opts: { barThickness, barAtTop } from ShellBar. Omitting opts preserves the
// legacy notchless 32 px height.
function compute(probe, screen, override, opts) {
  var p = probe || {}
  var s = screen || {}
  var cutout = matchCutout(p.cutouts, s)
  var phys = cameraPhysical(p.model, cutout)
  var hasCutout = phys > 0
  var scale = scaleOf(s)
  var camera
  if (_num(override) > 0) camera = Math.round(_num(override))
  else if (hasCutout) camera = Math.round(phys / scale)
  else camera = VIRTUAL_CAMERA_W
  var cutoutTop = hasCutout ? Math.round(_num(cutout.top) / scale) : 0
  var barH = barHeight(opts)
  var height = hasCutout ? Math.max(barH, cutoutTop) : barH
  var width = compactWidth(camera, s.width, hasCutout)
  var ear = Math.max(0, Math.min(EAR_CAP, Math.floor((width - camera) / 2)))
  return {
    hasCutout: hasCutout,
    cutoutTop: hasCutout ? _num(cutout.top) : 0,
    cutoutHeight: cutoutTop,
    cameraWidth: camera,
    compactWidth: width,
    compactHeight: height,
    // Expanded surfaces keep the original 32 px authored body baseline even
    // when a thinner top bar lowers the compact pill height.
    expandedHeight: Math.max(COMPACT_H, height),
    barHeight: barH,
    earWidth: ear,
    card: cardSize(s.width, s.height)
  }
}

// Left margin for a window of `winWidth` centred on `centerX` (screen-local
// px), clamped so the window stays on a screen `screenWidth` wide.
function anchorLeft(centerX, winWidth, screenWidth) {
  var w = Math.max(0, Number(winWidth) || 0)
  var sw = Math.max(0, Number(screenWidth) || 0)
  var cx = Number(centerX)
  if (!isFinite(cx)) cx = sw / 2
  return Math.max(0, Math.min(Math.floor(cx - w / 2), Math.max(0, Math.floor(sw - w))))
}

// Left margin for a window centred on the screen itself (the camera's true
// center on a notched laptop; the bar no longer moves the island aside).
function centeredLeft(winWidth, screenWidth) {
  return anchorLeft(_num(screenWidth) / 2, winWidth, screenWidth)
}




if (typeof module !== "undefined") {
  module.exports = {
    anchorLeft: anchorLeft, centeredLeft: centeredLeft,
    COMPACT_H: COMPACT_H, COMPACT_MIN_W: COMPACT_MIN_W, EAR_CAP: EAR_CAP,
    SCREEN_MARGIN: SCREEN_MARGIN, CARD_W: CARD_W, CARD_H: CARD_H,
    VIRTUAL_CAMERA_W: VIRTUAL_CAMERA_W,
    isRotated: isRotated, matchCutout: matchCutout, scaleOf: scaleOf,
    cameraPhysical: cameraPhysical, compactWidth: compactWidth,
    cardSize: cardSize, barHeight: barHeight, compute: compute
  }
}

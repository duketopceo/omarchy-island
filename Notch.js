// DynamicNotch geometry and surface sizing. Pure ES5: values are layout
// measurements only, re-expressed for Island's black cutout body.

function num(v) { var n = Number(v); return isFinite(n) ? n : 0 }

function baseWidth(g) {
  if (g.hasCutout) return num(g.cameraWidth) + 16
  return 88
}

function baseHeight(g) { return Math.max(0, num(g.compactHeight)) }

// Compact content padding. The right ear matches DynamicNotch's 16 px
// trailing inset; the 10 px inner cushion keeps the media cluster off the
// cutout edge.
var TRAIL_PAD = 16
var INNER_PAD = 10
var MEDIA_CLUSTER_W = 22 + 4 + (6 * 2.1 + 5 * 1.8)
var IDLE_MEDIA_EAR = Math.ceil(MEDIA_CLUSTER_W + TRAIL_PAD + INNER_PAD)
// HUD feedback drops below the physical notch instead of widening the ears.
// The top band keeps the compact width; only this centered lobe follows the
// HUD content width (icon + bar/message), leaving no empty black wings.
var HUD_DROP_H = 24
var HUD_DROP_PAD = 16
var HUD_DROP_MIN_W = 56
var HUD_DROP_MAX_W = 236

function hudDropMaxWidth(pillWidth, hasCutout) {
  return Math.max(0, Math.min(HUD_DROP_MAX_W,
    num(pillWidth) - (hasCutout ? 0 : 16)))
}

function hudDropWidth(contentWidth, pillWidth, hasCutout) {
  var maxW = hudDropMaxWidth(pillWidth, hasCutout)
  var wanted = Math.max(HUD_DROP_MIN_W, Math.round(num(contentWidth) + 2 * HUD_DROP_PAD))
  return Math.max(0, Math.min(maxW, wanted))
}

function clampScreen(w, g, opts) {
  var sw = num(opts && opts.screenWidth)
  return sw > 0 ? Math.max(0, Math.min(w, sw - 16)) : w
}

// Compact ears follow DynamicNotch's per-activity widths.
function compact(g, opts) {
  var o = opts || {}
  var base = baseWidth(g)
  var h = baseHeight(g)
  var kind = o.kind || ""
  // Idle and media share ears wide enough for the right content plus its
  // trailing inset and a cushion against the cutout.
  var extra = 2 * IDLE_MEDIA_EAR - 16
  if (kind === "charging" || kind === "battery") extra = 180
  else if (kind === "bluetooth") extra = 150
  else if (kind === "mic" || kind === "shelf" || kind === "alert") extra = 120
  else if (kind === "timer") {
    var label = String(o.timerLabel || "0:00")
    extra = label.indexOf("h") >= 0 ? 150 : ((label.indexOf(":") >= 0 || /m$/.test(label)) ? 110 : 170)
  } else if (kind === "screenrecording") extra = o.detailed === false ? 60 : 115
  else if (kind === "media" || kind === "hud" || kind === "") extra = 2 * IDLE_MEDIA_EAR - 16
  else extra = 70
  if (o.dots > 0) extra += 26
  var w = clampScreen(base + extra, g, o)
  var left = g.hasCutout ? (w - num(g.cameraWidth)) / 2 : (w - base) / 2
  return {
    width: w, height: h + (kind === "hud" ? HUD_DROP_H : 0),
    earWidth: Math.max(0, left),
    textWidth: Math.max(0, left - (o.dots > 0 ? 26 : 0)),
    dotSlot: o.dots > 0 ? 26 : 0
  }
}

var HOME_W = 720
var HOME_EXTRA_H = 192

var SURFACES = {
  home: { extraW: 0, extraH: HOME_EXTRA_H, top: 24, bottom: 32 },
  timer: { extraW: 170, extraH: 60, top: 20, bottom: 38 },
  timerSetup: { extraW: 160, extraH: 135, top: 30, bottom: 45 },
  screenrecording: { extraW: 130, extraH: 60, top: 24, bottom: 42 },
  utility: { extraW: 0, extraH: 0, top: 24, bottom: 36 }
}

// Open surfaces. Home is Boring Notch's wide overview: 720 px clamped to the
// screen, with the compact band plus its own body. Utility pages keep their
// 640 px workspace and content-owned height; the DynamicNotch live surfaces
// grow by their per-activity extra size.
function expanded(g, surface, opts) {
  var o = opts || {}
  var s = SURFACES[surface] || SURFACES.home
  var sw = num(o.screenWidth)
  var expandedBase = num(g.expandedHeight) > 0 ? num(g.expandedHeight) : baseHeight(g)
  if (surface === "home") {
    var homeW = sw > 0 ? Math.max(0, Math.min(HOME_W, sw - 16)) : HOME_W
    // Narrow screens stack the calendar below the player and quick actions.
    // The 156 px extension fits the second 144 px row plus a 12 px gap.
    var narrowExtraH = homeW < 640 ? 156 : 0
    return {
      width: homeW,
      height: expandedBase + s.extraH + narrowExtraH,
      top: s.top, bottom: s.bottom
    }
  }
  if (surface === "utility") {
    var uw = Math.min(640, sw > 0 ? sw - 16 : 640)
    var uh = Math.min(380, Math.max(0, num(o.height)))
    return { width: uw, height: uh, top: s.top, bottom: s.bottom }
  }
  return {
    width: clampScreen(baseWidth(g) + s.extraW, g, o),
    height: expandedBase + s.extraH,
    top: s.top, bottom: s.bottom
  }
}

if (typeof module !== "undefined") module.exports = {
  baseWidth: baseWidth, baseHeight: baseHeight, compact: compact, expanded: expanded, SURFACES: SURFACES,
  HOME_W: HOME_W, HOME_EXTRA_H: HOME_EXTRA_H, HUD_DROP_H: HUD_DROP_H,
  HUD_DROP_PAD: HUD_DROP_PAD, HUD_DROP_MIN_W: HUD_DROP_MIN_W, HUD_DROP_MAX_W: HUD_DROP_MAX_W,
  hudDropMaxWidth: hudDropMaxWidth, hudDropWidth: hudDropWidth,
  TRAIL_PAD: TRAIL_PAD, INNER_PAD: INNER_PAD,
  MEDIA_CLUSTER_W: MEDIA_CLUSTER_W, IDLE_MEDIA_EAR: IDLE_MEDIA_EAR
}

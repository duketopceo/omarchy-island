// Path builder for the Island's one morphing body (Boring Notch's NotchShape
// for the compact notch, a full-width rounded card for open surfaces).
// ES5, no Qt types.
//
// build(width, height, topR, bottomR, shoulder) returns the body outline as
// plain segments in a frame whose origin is the top-left of the body:
//   - shoulder = 1: flat top edge the full width at y = 0, with a rounded
//     shoulder of radius `topR` curving into sides inset by topR (compact)
//   - shoulder = 0: a standard rounded rectangle whose sides are flush with
//     x = 0 and x = width (expanded)
//   - values between blend the two so open/close morphs without a jump
//   - rounded bottom corners of radius `bottomR`, flat bottom at y = height
// Closed radii from Boring Notch: top 6 / bottom 14; open: top 19 / bottom 24.
// On a screen with no cutout the caller passes shoulder = 0, so the body is a
// plain rounded rect with topR = bottomR = radius.
// Quadratic corners are written as equivalent cubic segments so PathSvg
// draws them: {t:"M",x,y} {t:"L",x,y} {t:"C",c1x,c1y,c2x,c2y,x,y} {t:"Z"}.

var CLOSED_TOP = 6
var CLOSED_BOTTOM = 14
var OPEN_TOP = 19
var OPEN_BOTTOM = 24

function _n(v) {
  var n = Number(v)
  return isFinite(n) && n > 0 ? n : 0
}

function _m(x, y) { return { t: "M", x: x, y: y } }
function _l(x, y) { return { t: "L", x: x, y: y } }
function _c(a, b, c, d, x, y) { return { t: "C", c1x: a, c1y: b, c2x: c, c2y: d, x: x, y: y } }

// Cubic that traces the quadratic (x0,y0) -ctrl(x1,y1)-> (x2,y2).
function _q(x0, y0, x1, y1, x2, y2) {
  return _c(x0 + 2 / 3 * (x1 - x0), y0 + 2 / 3 * (y1 - y0),
            x2 + 2 / 3 * (x1 - x2), y2 + 2 / 3 * (y1 - y2), x2, y2)
}

function build(width, height, topR, bottomR, shoulder) {
  var w = _n(width), h = _n(height)
  var tr = Math.min(_n(topR), w / 2, h)
  var br = Math.min(_n(bottomR), w / 2, h - tr)
  var raw = shoulder === undefined ? 1 : Number(shoulder)
  var s = isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 1
  var topEdge = tr * (1 - s)
  var side = tr * s
  var fill = [
    _m(topEdge, 0),
    _l(w - topEdge, 0),
    _q(w - topEdge, 0, w - side, 0, w - side, tr),
    _l(w - side, h - br),
    _q(w - side, h - br, w - side, h, w - side - br, h),
    _l(side + br, h),
    _q(side + br, h, side, h, side, h - br),
    _l(side, tr),
    _q(side, tr, side, 0, topEdge, 0),
    { t: "Z" }
  ]
  return { width: w, height: h, topR: tr, bottomR: br, radius: Math.max(tr, br),
           inset: side, shoulder: s, fill: fill, rim: fill }
}

// HUD keeps the full-width top band (clock and the merged Omarchy bar) but
// hangs only a centered lobe below bandHeight. The lobe width follows its
// content instead of leaving empty black wings under the notch.
// The lobe joins the band with a small concave fillet and ends in the same
// rounded bottom corners as the compact notch.
function drop(width, height, topR, bottomR, shoulder, bandHeight, dropWidth) {
  var w = _n(width), h = _n(height)
  var tr = Math.min(_n(topR), w / 2, h)
  var raw = shoulder === undefined ? 1 : Number(shoulder)
  var s = isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 1
  var topEdge = tr * (1 - s)
  var side = tr * s
  var bh = Math.max(tr, Math.min(h, _n(bandHeight)))
  var dw = Math.max(0, Math.min(w, _n(dropWidth)))
  if (bh >= h || dw <= 0) return build(w, h, tr, _n(bottomR), s)
  var br = Math.min(_n(bottomR), dw / 2, h - bh)
  var fillet = Math.min(4, (h - bh) / 4, (dw - 2 * br) / 2)
  var x0 = (w - dw) / 2
  var x1 = x0 + dw
  var fill = [
    _m(topEdge, 0),
    _l(w - topEdge, 0),
    _q(w - topEdge, 0, w - side, 0, w - side, tr),
    _l(w - side, bh),
    _l(x1 + fillet, bh),
    _q(x1 + fillet, bh, x1, bh, x1, bh + fillet),
    _l(x1, h - br),
    _q(x1, h - br, x1, h, x1 - br, h),
    _l(x0 + br, h),
    _q(x0 + br, h, x0, h, x0, h - br),
    _l(x0, bh + fillet),
    _q(x0, bh + fillet, x0, bh, x0 - fillet, bh),
    _l(side, bh),
    _l(side, tr),
    _q(side, tr, side, 0, topEdge, 0),
    { t: "Z" }
  ]
  return { width: w, height: h, topR: tr, bottomR: br, radius: Math.max(tr, br),
           inset: side, shoulder: s, bandHeight: bh, dropWidth: dw,
           lobeX: x0, lobeY: bh, fillet: fillet, fill: fill, rim: fill }
}


// Camera bridge: flat top flush with the display edge, straight sides,
// rounded lower corners. Sits only over a matched physical cutout.
function bridge(width, height, bottomR) {
  return build(width, height, 0, bottomR, 1)
}

function _num(v) { return String(Math.round(v * 1000) / 1000) }

// SVG path data for a segment list, for QtQuick.Shapes PathSvg.
function svg(segs) {
  var out = []
  for (var i = 0; i < segs.length; i++) {
    var s = segs[i]
    if (s.t === "Z") out.push("Z")
    else if (s.t === "C") out.push("C " + [s.c1x, s.c1y, s.c2x, s.c2y, s.x, s.y].map(_num).join(" "))
    else out.push(s.t + " " + _num(s.x) + " " + _num(s.y))
  }
  return out.join(" ")
}

if (typeof module !== "undefined") module.exports = {
  CLOSED_TOP: CLOSED_TOP, CLOSED_BOTTOM: CLOSED_BOTTOM, OPEN_TOP: OPEN_TOP, OPEN_BOTTOM: OPEN_BOTTOM,
  build: build, drop: drop, bridge: bridge, svg: svg
}

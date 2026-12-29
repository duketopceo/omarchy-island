// Path builder for the Island's one morphing body (Boring Notch's NotchShape).
// ES5, no Qt types.
//
// build(width, height, topR, bottomR) returns the body outline as plain
// segments in a frame whose origin is the top-left of the body (x = 0 is the
// left end of the flat top edge, flush with the screen edge):
//   - flat top edge the full width at y = 0
//   - a rounded shoulder of radius `topR` at each top corner, curving into the
//     body sides inset by topR
//   - rounded bottom corners of radius `bottomR`, flat bottom at y = height
// Closed radii from Boring Notch: top 6 / bottom 14; open: top 19 / bottom 24.
// On a screen with no cutout topR = bottomR = radius, a plain rounded rect.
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

function build(width, height, topR, bottomR) {
  var w = _n(width), h = _n(height)
  var tr = Math.min(_n(topR), w / 2, h)
  var br = Math.min(_n(bottomR), w / 2, h - tr)
  var fill = [
    _m(0, 0),
    _l(w, 0),
    _q(w, 0, w - tr, 0, w - tr, tr),
    _l(w - tr, h - br),
    _q(w - tr, h, w - tr, h, w - tr - br, h),
    _l(tr + br, h),
    _q(tr, h, tr, h, tr, h - br),
    _l(tr, tr),
    _q(tr, tr, tr, 0, 0, 0),
    { t: "Z" }
  ]
  return { width: w, height: h, topR: tr, bottomR: br, radius: Math.max(tr, br), inset: 0, fill: fill, rim: fill }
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
  build: build, svg: svg
}

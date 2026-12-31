// Window layout and input-mask rectangles for the Island. ES5, no Qt types.
//
// The window is fixed: card size plus a slop margin on both sides and below,
// so it never resizes (resizing a layer surface under the pointer is what made
// hover unreliable). The mask follows the state-driven hot zone, never the
// animating shape: pill + 6 px while closed or arming, card + 12 px while the
// card is open or leaving. Rectangles are in window coordinates; the window is
// anchored to the top edge and centered, so everything is symmetric around
// width / 2.
//
// g = Geom.compute(...) output.

var PILL_SLOP = 6
var CARD_SLOP = 12

function _num(v) {
  var n = Number(v)
  return isFinite(n) ? n : 0
}

// Display-bounded window size. Without bounds the legacy card+slop size is
// retained; with bounds both dimensions cap to the display.
function windowSize(g, display) {
  var width = _num(g.card.width) + 2 * CARD_SLOP
  var height = _num(g.card.height) + CARD_SLOP
  if (display) {
    var dw = _num(display.width)
    var dh = _num(display.height)
    if (dw > 0) width = Math.min(width, Math.max(0, dw))
    if (dh > 0) height = Math.min(height, Math.max(0, dh))
  }
  return { width: Math.max(0, width), height: Math.max(0, height) }
}

function _clip(r, w) {
  var x = Math.max(0, Math.floor(r.x))
  var y = Math.max(0, Math.floor(r.y))
  var right = Math.min(w.width, Math.floor(r.x + r.width))
  var bottom = Math.min(w.height, Math.floor(r.y + r.height))
  return { x: x, y: y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) }
}

// zone: "pill" | "card" (Hover.zoneFor). Hot-zone rectangle including slop.
// target (optional, pill only): Presentation.compact() result. The pill zone
// then follows its width.
// cardHeight (optional, card only): the committed card height when the open
// card is shorter than the window's full card height.
function rect(zone, g, target, cardHeight, cardWidth, display) {
  var w = windowSize(g, display)
  if (zone === "card") {
    var h = cardHeight > 0 ? Math.min(_num(cardHeight), g.card.height) : g.card.height
    var cw = cardWidth > 0 ? Math.min(_num(cardWidth), g.card.width) : g.card.width
    var cardBodyX = Math.floor((w.width - cw) / 2)
    return _clip({ x: cardBodyX - CARD_SLOP, y: 0,
                   width: cw + 2 * CARD_SLOP, height: h + CARD_SLOP }, w)
  }
  if (target) {
    var pillX = Math.floor((w.width - target.width) / 2)
    return _clip({ x: pillX - PILL_SLOP, y: 0,
                   width: target.width + 2 * PILL_SLOP, height: target.height + PILL_SLOP }, w)
  }
  var idleX = Math.floor((w.width - g.compactWidth) / 2)
  return _clip({ x: idleX - PILL_SLOP, y: 0,
                 width: g.compactWidth + 2 * PILL_SLOP, height: g.compactHeight + PILL_SLOP }, w)
}

// One screen's entry in the IPC `state` reply.
function snapshot(screenName, model, zoneRect) {
  var m = model || {}
  return {
    screen: String(screenName),
    state: m.state,
    flags: {
      pinned: !!m.pinned, focused: !!m.focused, held: !!m.held, summoned: !!m.summoned,
      rearmLock: !!m.rearmLock, pointerInside: !!m.pointerInside, fullscreen: !!m.fullscreen
    },
    rect: zoneRect
  }
}

if (typeof module !== "undefined") module.exports = {
  PILL_SLOP: PILL_SLOP, CARD_SLOP: CARD_SLOP,
  windowSize: windowSize, rect: rect, snapshot: snapshot
}

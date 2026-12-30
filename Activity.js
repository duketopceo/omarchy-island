// Pure activity model for the Island. ES5, no Qt types.
//
// Every source (dictation, media, timer, charging, hud) reports one activity
// object: { id, active, priority, text, glyph, card, until?, compact?, minimal? }.
// normalize() guarantees every live activity carries both a compact descriptor
// (shown at the notch) and a minimal descriptor (shown in the detached
// secondary bubble). layout() turns the list into what the pill and card draw:
// the top activity, the secondary activity (if any) and up to two card rows.
//
// Card closed: plain priority order, ties keep list order. An activity with
// cardOnly === true never takes the top or secondary slot: it shows only as a
// card row (and not at all while the card is closed). A promoted id, when live
// and not cardOnly, takes the top slot instead of priority order.
//
// Card shown: the window holds the ids it is showing (slot 0 = top, slots 1-2
// = rows). A held id keeps its slot while it stays live, so a control never
// moves under the pointer; a newly live activity only fills a free slot.
//
// bubbleRect() computes the detached secondary bubble's rectangle in window
// coordinates. It is pure and never overlaps the notch body (or returns
// show:false when no non-overlapping place fits).

var MAX_SLOTS = 3

var BUBBLE_H = 30
var BUBBLE_GAP = 8
var BUBBLE_MARGIN = 8
var BUBBLE_MIN_W = 48
var BUBBLE_MAX_W = 168

// An activity counts when it is active, has ear text and has not expired.
function isLive(a, now) {
  if (!a || a.active !== true) return false
  if (typeof a.text !== "string" || a.text === "") return false
  if (a.until !== undefined && a.until !== null && !(now < a.until)) return false
  return true
}

function _descriptor(raw, fallbackText, fallbackGlyph) {
  if (raw && typeof raw === "object") {
    return {
      text: typeof raw.text === "string" ? raw.text : fallbackText,
      glyph: typeof raw.glyph === "string" ? raw.glyph : fallbackGlyph
    }
  }
  return { text: fallbackText, glyph: fallbackGlyph }
}

// A shallow copy with compact/minimal descriptors guaranteed. Existing fields
// are kept so the pill and card read exactly what they did before.
function normalize(a) {
  if (!a || typeof a !== "object") return a
  var text = typeof a.text === "string" ? a.text : ""
  var glyph = typeof a.glyph === "string" ? a.glyph : ""
  var compact = _descriptor(a.compact, text, glyph)
  var shortText = text.length > 8 ? text.slice(0, 7) + "…" : text
  var minimal = _descriptor(a.minimal, shortText, glyph)
  if (minimal.text === "" && minimal.glyph === "") minimal = compact
  var out = {}
  for (var k in a) if (Object.prototype.hasOwnProperty.call(a, k)) out[k] = a[k]
  out.compact = compact
  out.minimal = minimal
  return out
}

// Live activities in priority order (highest first); ties keep list order.
function _sorted(list, now) {
  var live = []
  if (!Array.isArray(list)) return []
  for (var i = 0; i < list.length; i++) {
    if (isLive(list[i], now)) live.push({ a: normalize(list[i]), i: i })
  }
  live.sort(function (x, y) {
    if (y.a.priority !== x.a.priority) return y.a.priority - x.a.priority
    return x.i - y.i
  })
  var out = []
  for (var j = 0; j < live.length; j++) out.push(live[j].a)
  return out
}

function _promoted(sorted, promoteId) {
  if (typeof promoteId !== "string" || promoteId === "") return null
  for (var i = 0; i < sorted.length; i++) {
    if (sorted[i].id === promoteId && sorted[i].cardOnly !== true) return sorted[i]
  }
  return null
}

function _say(rows) {
  if (!rows) return null
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].cardOnly !== true) return rows[i]
  }
  return null
}

function _result(top, rows) {
  var held = []
  if (top || rows.length > 0) {
    held.push(top ? top.id : "")
    for (var i = 0; i < rows.length; i++) held.push(rows[i].id)
  }
  return {
    top: top || null,
    second: _say(rows),
    rows: rows,
    held: held
  }
}

function layout(list, held, cardShown, now, promoteId) {
  var sorted = _sorted(list, now)
  var promo = _promoted(sorted, promoteId)

  if (!cardShown) {
    var order = sorted
    if (promo) {
      order = [promo]
      for (var o = 0; o < sorted.length; o++)
        if (sorted[o] !== promo) order.push(sorted[o])
    }
    var shown = []
    for (var c = 0; c < order.length && shown.length < MAX_SLOTS; c++)
      if (order[c].cardOnly !== true) shown.push(order[c])
    var r = _result(shown[0] || null, shown.slice(1))
    r.held = []
    return r
  }

  var byId = {}
  for (var i = 0; i < sorted.length; i++) byId[sorted[i].id] = sorted[i]

  // Survivors keep their slot index; ids that left become gaps (null). A
  // cardOnly activity never holds the top slot.
  var slots = [null, null, null]
  var used = {}
  var prev = Array.isArray(held) ? held : []
  for (var h = 0; h < prev.length && h < MAX_SLOTS; h++) {
    var a = byId[prev[h]]
    if (a && !used[a.id] && !(h === 0 && a.cardOnly === true)) {
      slots[h] = a
      used[a.id] = true
    }
  }

  // Promotion wins the top slot even over a held top. The old top moves into
  // the promoted activity's row (or the first free row) when there is room.
  if (promo) {
    var at = -1
    for (var s0 = 0; s0 < MAX_SLOTS; s0++)
      if (slots[s0] && slots[s0].id === promo.id) at = s0
    var oldTop = slots[0]
    slots[0] = promo
    used[promo.id] = true
    if (at > 0) {
      slots[at] = oldTop && oldTop.id !== promo.id ? oldTop : null
      if (slots[at]) used[slots[at].id] = true
    } else if (oldTop && oldTop.id !== promo.id && !used[oldTop.id]) {
      for (var rr = 1; rr < MAX_SLOTS; rr++) {
        if (!slots[rr]) { slots[rr] = oldTop; used[oldTop.id] = true; break }
      }
    }
  }

  // Fill gaps, top slot first, with live activities not already held. The top
  // slot takes only a non-cardOnly activity.
  for (var s = 0; s < MAX_SLOTS; s++) {
    if (slots[s]) continue
    for (var n = 0; n < sorted.length; n++) {
      if (used[sorted[n].id] || (s === 0 && sorted[n].cardOnly === true)) continue
      slots[s] = sorted[n]
      used[sorted[n].id] = true
      break
    }
  }
  // An empty top slot above rows closes up when a row holds a non-cardOnly
  // activity; otherwise it stays empty and the rows are cardOnly only.
  var rows = []
  for (var p = 1; p < MAX_SLOTS; p++) if (slots[p]) rows.push(slots[p])
  var top = slots[0]
  if (!top) {
    for (var q = 0; q < rows.length; q++) {
      if (rows[q].cardOnly !== true) {
        top = rows[q]
        rows.splice(q, 1)
        break
      }
    }
  }
  return _result(top, rows)
}

function _overlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
         a.y < b.y + b.height && a.y + a.height > b.y
}

function _hidden() {
  return { show: false, activity: null, rect: { x: 0, y: 0, width: 0, height: 0 } }
}

// Detached secondary bubble. `layout` is the result of layout(); opts:
// { stageWidth, stageHeight, bodyWidth, bodyHeight, cardShown, fullscreen,
//   gap, margin, height, minWidth, maxWidth }. The body is centred flush at
// the top of the stage. The bubble prefers the right of the body, then the
// left, then below; it is shown only when a live non-cardOnly secondary
// exists, the card is closed and the screen is not fullscreen.
function bubbleRect(layout, opts) {
  var o = opts || {}
  var second = layout && layout.second ? layout.second : null
  if (!second || second.cardOnly === true || o.cardShown === true || o.fullscreen === true) return _hidden()
  var stageW = Number(o.stageWidth) || 0
  var stageH = Number(o.stageHeight) || 0
  if (stageW <= 0 || stageH <= 0) return _hidden()
  var bodyW = Math.max(0, Number(o.bodyWidth) || 0)
  var bodyH = Math.max(0, Number(o.bodyHeight) || 0)
  var gap = o.gap !== undefined ? Number(o.gap) : BUBBLE_GAP
  var margin = o.margin !== undefined ? Number(o.margin) : BUBBLE_MARGIN
  var h = o.height !== undefined ? Number(o.height) : BUBBLE_H
  var minW = o.minWidth !== undefined ? Number(o.minWidth) : BUBBLE_MIN_W
  var maxW = o.maxWidth !== undefined ? Number(o.maxWidth) : BUBBLE_MAX_W
  if (h <= 0 || h + margin * 2 > stageH) return _hidden()

  var min = second.minimal || normalize(second).minimal
  var label = String(min.text || "")
  var glyph = String(min.glyph || "")
  var content = label !== "" ? label : (glyph !== "" ? glyph : String(second.text || ""))
  var w = minW
  if (glyph !== "") w += 18
  if (content !== "" && content !== glyph) w += content.length * 7
  else if (content === glyph && glyph !== "") w += 0
  w = Math.max(minW, Math.min(maxW, Math.ceil(w)))
  if (w + margin * 2 > stageW) return _hidden()

  var bodyX = (stageW - bodyW) / 2
  var body = { x: bodyX, y: 0, width: bodyW, height: bodyH }
  var y = Math.max(margin, Math.min(bodyH - h, Math.round((bodyH - h) / 2)))
  y = Math.max(margin, Math.min(stageH - margin - h, y))
  var candidates = [
    { x: bodyX + bodyW + gap, y: y },
    { x: bodyX - gap - w, y: y },
    { x: Math.round((stageW - w) / 2), y: bodyH + gap }
  ]
  for (var i = 0; i < candidates.length; i++) {
    var rect = { x: Math.round(candidates[i].x), y: Math.round(candidates[i].y), width: w, height: h }
    if (rect.x < margin || rect.y < margin) continue
    if (rect.x + rect.width > stageW - margin || rect.y + rect.height > stageH - margin) continue
    if (_overlap(rect, body)) continue
    return { show: true, activity: second, rect: rect }
  }
  return _hidden()
}

if (typeof module !== "undefined") {
  module.exports = {
    MAX_SLOTS: MAX_SLOTS,
    BUBBLE_H: BUBBLE_H, BUBBLE_GAP: BUBBLE_GAP, BUBBLE_MARGIN: BUBBLE_MARGIN,
    isLive: isLive, normalize: normalize, layout: layout, bubbleRect: bubbleRect
  }
}

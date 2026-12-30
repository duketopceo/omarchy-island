// Pure gesture recognition for the Island card. ES5, no Qt types.
//
// A drag starts on the card's gesture layer (behind controls, scroll areas and
// sliders, so those claim their own drags first). Movement locks to one axis
// after LOCK_SLOP: horizontal swipes on a media surface invoke previous/next
// only when the player advertises that capability; downward swipes on an open
// card dismiss it. Anything below THRESHOLD cancels. Actions commit on release
// (finish), once; pointer cancel ends the gesture with no action. feedback()
// returns the visual drag offset scaled by the animation-scale setting.

var THRESHOLD = 48
var LOCK_SLOP = 8
var FEEDBACK_PX = 24

function _num(v) { var n = Number(v); return isFinite(n) ? n : 0 }

function _clampPct(pct) {
  if (pct === undefined || pct === null) return 100
  var n = Number(pct)
  if (!isFinite(n)) return 100
  return Math.max(0, Math.min(200, n))
}

function initial() {
  return {
    active: false, down: false, axis: "", x: 0, y: 0, dx: 0, dy: 0,
    progress: 0, cancelled: false, claimed: false, fired: false, reason: ""
  }
}

// opts.claimed: the press started in a control, slider or scroll area that
// owns its drag. Such a gesture never activates and never yields an action.
function start(x, y, opts) {
  var o = opts || {}
  var px = _num(x), py = _num(y)
  if (o.claimed === true) {
    return {
      active: false, down: false, axis: "", x: px, y: py, dx: 0, dy: 0,
      progress: 0, cancelled: true, claimed: true, fired: false, reason: "claimed"
    }
  }
  return {
    active: true, down: true, axis: "", x: px, y: py, dx: 0, dy: 0,
    progress: 0, cancelled: false, claimed: false, fired: false, reason: ""
  }
}

function _cancel(state, reason) {
  var s = state || initial()
  return {
    active: false, down: false, axis: s.axis || "", x: s.x, y: s.y, dx: s.dx, dy: s.dy,
    progress: 0, cancelled: true, claimed: s.claimed === true || reason === "claimed", fired: s.fired === true,
    reason: reason || "cancelled"
  }
}

function cancel(state) {
  if (!state || !state.active) return state || initial()
  return _cancel(state, "cancelled")
}

function _progress(dx, dy, axis) {
  if (axis === "horizontal") return Math.min(1, Math.abs(dx) / THRESHOLD)
  if (axis === "vertical") return Math.max(0, Math.min(1, dy / THRESHOLD))
  return 0
}

// opts.claim: a child control (slider, scroll area) claimed the drag now.
function move(state, x, y, opts) {
  if (!state || !state.active || state.cancelled || state.fired) return state
  var o = opts || {}
  if (o.claim === true) return _cancel(state, "claimed")
  var nx = _num(x), ny = _num(y)
  var dx = nx - state.x
  var dy = ny - state.y
  var axis = state.axis
  if (axis === "") {
    var ax = Math.abs(dx), ay = Math.abs(dy)
    if (Math.max(ax, ay) >= LOCK_SLOP) axis = ax >= ay ? "horizontal" : "vertical"
  }
  return {
    active: true, down: true, axis: axis, x: state.x, y: state.y, dx: dx, dy: dy,
    progress: _progress(dx, dy, axis), cancelled: false, claimed: false,
    fired: false, reason: ""
  }
}

// Decide the gesture at release. opts: { cardShown, mediaSurface,
// canGoPrevious, canGoNext }. The returned state is terminal (active false),
// so a second decide/finish on the same gesture never fires again.
function decide(state, opts) {
  var o = opts || {}
  var s = state || initial()
  if (!s.active) {
    return { action: "none", reason: s.reason || (s.cancelled ? "cancelled" : "inactive"), state: s }
  }
  if (s.cancelled || s.claimed) {
    return { action: "none", reason: s.claimed ? "claimed" : "cancelled", state: _cancel(s, s.reason) }
  }
  var action = "none"
  var reason = "below-threshold"
  if (s.axis === "vertical") {
    if (s.dy >= THRESHOLD && o.cardShown === true) { action = "dismiss"; reason = "dismiss" }
    else if (s.dy <= -THRESHOLD) reason = "upward"
  } else if (s.axis === "horizontal") {
    if (Math.abs(s.dx) >= THRESHOLD) {
      if (o.mediaSurface !== true) reason = "not-media"
      else if (s.dx < 0) {
        if (o.canGoNext === true) { action = "next"; reason = "next" }
        else reason = "unsupported"
      } else {
        if (o.canGoPrevious === true) { action = "previous"; reason = "previous" }
        else reason = "unsupported"
      }
    }
  }
  var fired = action !== "none"
  var next = {
    active: false, down: false, axis: s.axis, x: s.x, y: s.y, dx: s.dx, dy: s.dy,
    progress: fired ? 1 : 0, cancelled: !fired, claimed: false, fired: fired, reason: reason
  }
  return { action: action, reason: reason, state: next }
}

function finish(state, x, y, opts) {
  return decide(move(state, x, y, opts), opts)
}

// Visual drag feedback, in px, scaled by animationScale (0..200, 100 default).
// Boundary geometry never reads this value.
function feedback(state, scalePct, maxPx) {
  var pct = _clampPct(scalePct)
  var max = maxPx === undefined ? FEEDBACK_PX : Math.max(0, _num(maxPx))
  if (!state || !state.active || state.cancelled) return { x: 0, y: 0, progress: 0, scale: pct / 100 }
  var p = Math.max(0, Math.min(1, _num(state.progress)))
  var amount = Math.round(max * p * pct / 100 * 100) / 100
  if (state.axis === "horizontal") {
    return { x: state.dx < 0 ? -amount : amount, y: 0, progress: p, scale: pct / 100 }
  }
  if (state.axis === "vertical" && state.dy > 0) {
    return { x: 0, y: amount, progress: p, scale: pct / 100 }
  }
  return { x: 0, y: 0, progress: p, scale: pct / 100 }
}

if (typeof module !== "undefined") module.exports = {
  THRESHOLD: THRESHOLD, LOCK_SLOP: LOCK_SLOP, FEEDBACK_PX: FEEDBACK_PX,
  initial: initial, start: start, move: move, decide: decide, finish: finish,
  cancel: cancel, feedback: feedback
}

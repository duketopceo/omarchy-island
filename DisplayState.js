// Pure multi-display ownership and transient-target state. ES5, no Qt types.
//
// One card owner and keyboard focus exist globally. Alerts, HUD, and the
// detached bubble each target one display independently of ownership. All
// transitions return a new state object; callers never mutate in place.

function _str(v) { return v === undefined || v === null ? "" : String(v) }
function _has(s, name) { return !!name && s.order.indexOf(name) >= 0 }

function _copy(s) {
  var full = {}
  for (var k in s.fullscreen) if (Object.prototype.hasOwnProperty.call(s.fullscreen, k)) full[k] = true
  var consumed = {}
  for (var c in s.consumed) if (Object.prototype.hasOwnProperty.call(s.consumed, c)) consumed[c] = true
  return {
    order: s.order.slice(),
    focused: s.focused,
    pointer: s.pointer,
    owner: s.owner,
    fullscreen: full,
    consumed: consumed,
    alert: { active: s.alert.active, id: s.alert.id, screen: s.alert.screen },
    hud: { active: s.hud.active, id: s.hud.id, screen: s.hud.screen },
    bubble: { active: s.bubble.active, id: s.bubble.id, screen: s.bubble.screen },
    promoted: s.promoted
  }
}

function _refresh(s) {
  if (!_has(s, s.focused)) s.focused = ""
  if (!_has(s, s.pointer)) s.pointer = ""
  if (!_has(s, s.owner)) s.owner = ""
  for (var k in s.fullscreen) if (!_has(s, k)) delete s.fullscreen[k]
  return s
}

function _uniqueNames(names) {
  var order = []
  var list = Array.isArray(names) ? names : []
  for (var i = 0; i < list.length; i++) {
    var n = _str(list[i])
    if (n && order.indexOf(n) < 0) order.push(n)
  }
  return order
}

function _showTransient(s, field, id) {
  var t = s[field]
  var key = _str(id)
  if (!key || (t.active && t.id === key)) return
  t.active = true
  t.id = key
  t.screen = _target(s)
}

function _clearTransient(s, field, id) {
  var t = s[field]
  var key = _str(id)
  if (t.active && (!key || t.id === key)) {
    t.active = false
    t.id = ""
    t.screen = ""
  }
}

function _transientFor(state, field, screen) {
  var t = state[field]
  return t.active && !!screen && t.screen === screen
}

function _target(s) {
  if (_has(s, s.focused)) return s.focused
  if (_has(s, s.pointer)) return s.pointer
  return s.order.length > 0 ? s.order[0] : ""
}

function initial(names) {
  return {
    order: _uniqueNames(names), focused: "", pointer: "", owner: "",
    fullscreen: {}, consumed: {},
    alert: { active: false, id: "", screen: "" },
    hud: { active: false, id: "", screen: "" },
    bubble: { active: false, id: "", screen: "" },
    promoted: ""
  }
}

// A newly connected display starts closed and unfocused. Pending alerts,
// HUDs, or bubbles acquire their first target once one exists.
function registerScreen(state, name) {
  var s = _copy(state)
  var n = _str(name)
  if (!n) return s
  if (s.order.indexOf(n) < 0) s.order.push(n)
  if (!s.alert.screen && s.alert.active && s.alert.id && !s.consumed[s.alert.id]) {
    var at = _target(s)
    if (at) { s.alert.screen = at; s.consumed[s.alert.id] = true }
  }
  if (!s.hud.screen && s.hud.active && s.hud.id) {
    var ht = _target(s)
    if (ht) s.hud.screen = ht
  }
  if (!s.bubble.screen && s.bubble.active && s.bubble.id) {
    var bt = _target(s)
    if (bt) s.bubble.screen = bt
  }
  return s
}

// Removing a screen clears its ownership and focus. Active transient targets
// move once to another connected display; when none remain they expire.
function unregisterScreen(state, name) {
  var s = _copy(state)
  var n = _str(name)
  if (!n) return s
  var idx = s.order.indexOf(n)
  if (idx < 0) return s
  s.order.splice(idx, 1)
  if (s.owner === n) s.owner = ""
  if (s.focused === n) s.focused = ""
  if (s.pointer === n) s.pointer = ""
  delete s.fullscreen[n]
  var next = _target(s)
  if (s.alert.active && s.alert.screen === n) {
    if (next) s.alert.screen = next
    else { s.alert.active = false; s.alert.screen = ""; s.alert.id = "" }
  }
  if (s.hud.active && s.hud.screen === n) {
    if (next) s.hud.screen = next
    else { s.hud.active = false; s.hud.screen = ""; s.hud.id = "" }
  }
  if (s.bubble.active && s.bubble.screen === n) {
    if (next) s.bubble.screen = next
    else { s.bubble.active = false; s.bubble.screen = ""; s.bubble.id = "" }
  }
  return _refresh(s)
}

// Ownership. A caller that receives a different owner first closes the old
// owner's window, then commits this state.
function claimOwner(state, name) {
  var s = _copy(state)
  var n = _str(name)
  if (!_has(s, n) || s.fullscreen[n]) return s
  s.owner = n
  return s
}

function releaseOwner(state, name) {
  var s = _copy(state)
  var n = _str(name)
  if (!n || s.owner === n) s.owner = ""
  return s
}

function ownerOf(state) { return state.owner }
function isOwner(state, name) { return !!name && state.owner === name && !state.fullscreen[name] }

// Keyboard focus and Escape belong only to the live card owner.
function keyboardOwner(state) { return isOwner(state, state.owner) ? state.owner : "" }

// Geometry change closes only the affected open card; transient surfaces keep
// their target and rebuild their own geometry.
function geometryChanged(state, name) {
  var s = _copy(state)
  if (s.owner === _str(name)) s.owner = ""
  return s
}

function setFullscreen(state, name, on) {
  var s = _copy(state)
  var n = _str(name)
  if (!_has(s, n)) return s
  if (on) {
    s.fullscreen[n] = true
    if (s.owner === n) s.owner = ""
  } else delete s.fullscreen[n]
  return s
}

function isFullscreen(state, name) { return !!(name && state.fullscreen[name]) }

function setFocusedMonitor(state, name) {
  var s = _copy(state)
  var n = _str(name)
  s.focused = _has(s, n) ? n : ""
  return s
}

function setPointerMonitor(state, name) {
  var s = _copy(state)
  var n = _str(name)
  s.pointer = _has(s, n) ? n : ""
  return s
}

// Hyprland focused monitor, then pointer display, then first connected.
function chooseTarget(state) { return _target(state) }

// ---- alerts ---------------------------------------------------------------
// Consumption is keyed by alert identity at root. A pending alert (no target
// yet) is not consumed until a display exists to show it.
function showAlert(state, id) {
  var s = _copy(state)
  var key = _str(id)
  if (!key) return s
  if (s.consumed[key]) return s
  if (s.alert.active && s.alert.id === key) return s
  var at = _target(s)
  s.alert.active = true
  s.alert.id = key
  s.alert.screen = at
  if (at) s.consumed[key] = true
  return s
}

function isAlertConsumed(state, id) { return !!state.consumed[_str(id)] }
function alertFor(state, screen) { return state.alert.active && !!screen && state.alert.screen === screen }
function clearAlert(state, id) {
  var s = _copy(state)
  var key = _str(id)
  if (s.alert.active && (!key || s.alert.id === key)) {
    s.alert.active = false; s.alert.id = ""; s.alert.screen = ""
  }
  return s
}

// ---- HUD and detached bubble ---------------------------------------------
function showHud(state, id) { var s = _copy(state); _showTransient(s, "hud", id); return s }
function hudFor(state, screen) { return _transientFor(state, "hud", screen) }
function clearHud(state, id) { var s = _copy(state); _clearTransient(s, "hud", id); return s }

function showBubble(state, id) { var s = _copy(state); _showTransient(s, "bubble", id); return s }
function bubbleFor(state, screen) { return _transientFor(state, "bubble", screen) }
function clearBubble(state, id) { var s = _copy(state); _clearTransient(s, "bubble", id); return s }

// The last computed key alone is not proof the transient is still live. A
// card open, fullscreen change, or last-display unplug can clear it without
// changing the source key; re-sync when the live state no longer matches.
function needsTransientSync(state, field, key, previousKey) {
  var k = _str(key)
  if (_str(previousKey) !== k) return true
  if (k === "") return false
  var t = state && state[field]
  return !(t && t.active === true && t.id === k)
}

// ---- detached bubble promotion -------------------------------------------
function promote(state, id) {
  var s = _copy(state)
  s.promoted = _str(id)
  return s
}
function promotedOf(state) { return state.promoted }
function clearPromotion(state) {
  var s = _copy(state)
  s.promoted = ""
  return s
}

// ---- snapshot diagnostics -------------------------------------------------
function isTarget(state, screen) {
  return alertFor(state, screen) || hudFor(state, screen) || bubbleFor(state, screen)
}
function flags(state, screen, ipcSelected) {
  return {
    owner: isOwner(state, screen),
    target: isTarget(state, screen),
    ipcTarget: ipcSelected === true
  }
}

// Reconcile a full screen-name set while preserving existing order. Removed
// screens run cleanup; new screens register closed and unfocused.
function reconcile(state, names) {
  var s = _copy(state)
  var next = _uniqueNames(names)
  var prev = s.order.slice()
  for (var j = 0; j < prev.length; j++) {
    if (next.indexOf(prev[j]) < 0) s = unregisterScreen(s, prev[j])
  }
  for (var r = 0; r < next.length; r++) {
    if (prev.indexOf(next[r]) >= 0) continue
    s = registerScreen(s, next[r])
  }
  // The live screen list is the connected order used after fallbacks.
  s.order = next.slice()
  return _refresh(s)
}

if (typeof module !== "undefined") module.exports = {
  initial: initial,
  registerScreen: registerScreen, unregisterScreen: unregisterScreen, reconcile: reconcile,
  claimOwner: claimOwner, releaseOwner: releaseOwner, ownerOf: ownerOf, isOwner: isOwner,
  keyboardOwner: keyboardOwner, geometryChanged: geometryChanged,
  setFullscreen: setFullscreen, isFullscreen: isFullscreen,
  setFocusedMonitor: setFocusedMonitor, setPointerMonitor: setPointerMonitor,
  chooseTarget: chooseTarget,
  showAlert: showAlert, isAlertConsumed: isAlertConsumed, alertFor: alertFor, clearAlert: clearAlert,
  showHud: showHud, hudFor: hudFor, clearHud: clearHud,
  showBubble: showBubble, bubbleFor: bubbleFor, clearBubble: clearBubble,
  needsTransientSync: needsTransientSync,
  promote: promote, promotedOf: promotedOf, clearPromotion: clearPromotion,
  isTarget: isTarget, flags: flags
}

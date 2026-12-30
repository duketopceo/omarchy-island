// Pure transient-alert logic for the Island. ES5, no Qt types.
//
// Alerts form a queue over event identity. Every pushed alert gets a
// monotonically increasing id and is scheduled after the alerts already
// queued, so simultaneous transient alerts are presented one at a time
// without dropping a newer one. Dismissal (and DND suppression) is stored as
// an event key in `dismissed`, so a later re-read of the same event cannot
// reopen it. Each Island window asks gate() whether to show the alert current
// at `now`: an alert that arrives while the window is blocked (for example a
// fullscreen window) is remembered as blocked and never shows on that window
// later. Persistent activities live in Activity.js, not here.

var ALERT_MS = 3000

// nf-md icon, plane 15 codepoint, built as a surrogate pair.
function _cp(code) {
  var c = code - 0x10000
  return String.fromCharCode(0xD800 + (c >> 10), 0xDC00 + (c & 0x3FF))
}
var GLYPHS = {
  charging: _cp(0xF0084),   // nf-md-battery_charging
  bluetooth: _cp(0xF02CB),  // nf-md-headphones
  mic: _cp(0xF036D),        // nf-md-microphone_off
  shelf: _cp(0xF024B)       // nf-md-folder
}

function initial() {
  return { seq: 0, items: [], dismissed: {} }
}

function _dismissedCopy(model) {
  var out = {}
  var src = model && model.dismissed && typeof model.dismissed === "object" ? model.dismissed : {}
  for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = true
  return out
}

function isDismissed(model, key) {
  return !!(model && model.dismissed && key && model.dismissed[key] === true)
}

// Keep only renderable, well-formed action descriptors on a queued alert.
// Calendar.js has already allowlist-validated any join URL before it reaches
// Alert.push; this copy keeps the payload independent of its source object.
function _copyActions(actions) {
  if (!Array.isArray(actions)) return []
  var out = []
  for (var i = 0; i < actions.length; i++) {
    var a = actions[i]
    if (!a || typeof a !== "object") continue
    var action = typeof a.action === "string" ? a.action : ""
    var key = typeof a.key === "string" ? a.key : ""
    if (key === "") continue
    if (action === "dismiss") {
      out.push({ action: "dismiss", key: key })
    } else if (action === "join") {
      var url = typeof a.url === "string" ? a.url : ""
      if (url === "") continue
      var join = { action: "join", key: key, url: url }
      if (Array.isArray(a.argv)) {
        var argv = []
        for (var j = 0; j < a.argv.length; j++) {
          if (typeof a.argv[j] === "string") argv.push(a.argv[j])
        }
        if (argv.length > 0) join.argv = argv
      }
      out.push(join)
    }
  }
  return out
}

// `opts`: { key, dnd, automatic }. `alert.key` or opts.key is the event
// identity. `automatic` defaults true; DND suppresses automatic transient
// alerts and consumes their event key so clearing DND cannot replay them.
// Non-automatic alerts (for example an explicit preview) are not suppressed.
function push(model, alert, now, opts) {
  var o = opts || {}
  var base = model && Array.isArray(model.items) ? model : initial()
  var key = alert && typeof alert.key === "string" && alert.key !== "" ? alert.key : ""
  if (key === "" && typeof o.key === "string") key = o.key
  var automatic = o.automatic !== undefined ? o.automatic === true : !(alert && alert.automatic === false)
  var dismissed = _dismissedCopy(base)

  if (automatic && o.dnd === true) {
    if (key === "") return base
    if (dismissed[key] !== true) {
      dismissed[key] = true
      return { seq: base.seq, items: base.items, dismissed: dismissed }
    }
    return base
  }
  if (key !== "" && dismissed[key] === true) return base
  if (key !== "") {
    for (var d = 0; d < base.items.length; d++)
      if (base.items[d].key === key) return base
  }

  // Drop expired scheduled items; keep future ones so their turn is preserved.
  var items = []
  for (var i = 0; i < base.items.length; i++) {
    if (now < base.items[i].until) items.push(base.items[i])
  }
  var lastUntil = now
  for (var j = 0; j < items.length; j++) {
    if (items[j].until > lastUntil) lastUntil = items[j].until
  }
  var id = base.seq + 1
  var at = Math.max(now, lastUntil)
  var item = {
    id: id, key: key,
    kind: alert.kind, title: alert.title, detail: alert.detail,
    glyph: alert.glyph,
    level: typeof alert.level === "number" ? alert.level : null,
    at: at, until: at + ALERT_MS
  }
  var actions = _copyActions(alert.actions)
  if (actions.length > 0) item.actions = actions
  items.push(item)
  return { seq: id, items: items, dismissed: dismissed }
}

// The alert whose display window contains `now`, or null. Scheduled items do
// not show early and expired items do not show late.
function current(model, now) {
  if (!model || !Array.isArray(model.items)) return null
  for (var i = 0; i < model.items.length; i++) {
    var a = model.items[i]
    if (now < a.until) return now >= a.at ? a : null
  }
  return null
}

// Gate per window. `blockedId` is a sequence watermark: alerts at or below it
// arrived while the window was blocked. Returns the watermark to store.
function gate(model, blockedId, blocked, now) {
  var mark = typeof blockedId === "number" && isFinite(blockedId) ? blockedId : 0
  var a = current(model, now)
  if (!a) return { show: false, blockedId: mark }
  if (blocked) {
    var latest = model && typeof model.seq === "number" ? model.seq : 0
    return { show: false, blockedId: Math.max(mark, latest, a.id) }
  }
  if (a.id <= mark) return { show: false, blockedId: mark }
  return { show: true, blockedId: mark }
}

// Dismiss by event key. The key stays dismissed so a later re-read of the same
// event cannot reopen it; remaining alerts keep their order, with the next one
// starting now when the visible alert was dismissed.
function dismiss(model, key, now) {
  var base = model && Array.isArray(model.items) ? model : initial()
  if (typeof key !== "string" || key === "") return base
  var dismissed = _dismissedCopy(base)
  dismissed[key] = true
  var rem = []
  for (var i = 0; i < base.items.length; i++) {
    var item = base.items[i]
    if (item.key === key || !(now < item.until)) continue
    var copy = {}
    for (var k in item) if (Object.prototype.hasOwnProperty.call(item, k)) copy[k] = item[k]
    rem.push(copy)
  }
  var t = now
  var start = 0
  if (rem.length > 0 && rem[0].at <= now && now < rem[0].until) {
    t = rem[0].until
    start = 1
  }
  for (var j = start; j < rem.length; j++) {
    rem[j].at = t
    rem[j].until = t + ALERT_MS
    t += ALERT_MS
  }
  return { seq: base.seq, items: rem, dismissed: dismissed }
}

// Omarchy notification-service DND answer: "on" | "off", else null (unknown /
// malformed output keeps the last reconciled state).
function parseDnd(text) {
  var s = String(text === undefined || text === null ? "" : text).replace(/^\s+|\s+$/g, "").toLowerCase()
  if (s === "on") return true
  if (s === "off") return false
  return null
}

function charging(capacity, timeToFullSeconds) {
  var detail = capacity + "%"
  if (timeToFullSeconds > 0) {
    var m = Math.round(timeToFullSeconds / 60)
    var h = Math.floor(m / 60)
    detail += " · " + (h > 0 ? h + "h " : "") + (m % 60) + "m to full"
  }
  return { kind: "charging", title: "Charging", detail: detail, glyph: GLYPHS.charging,
           level: capacity / 100 }
}

function bluetooth(name, battery) {
  var detail = "Connected"
  if (typeof battery === "number") detail += " · " + Math.round(battery * 100) + "%"
  return { kind: "bluetooth", title: name, detail: detail, glyph: GLYPHS.bluetooth }
}

function mic(muted) {
  return { kind: "mic", title: "Microphone", detail: muted ? "Muted" : "On", glyph: GLYPHS.mic }
}

function shelfAdded() {
  return { kind: "shelf", title: "Added to shelf", detail: "Files kept for an hour", glyph: GLYPHS.shelf }
}

function filesOnly() {
  return { kind: "shelf", title: "Files only", detail: "The shelf holds files", glyph: GLYPHS.shelf }
}

if (typeof module !== "undefined") module.exports = {
  ALERT_MS: ALERT_MS, GLYPHS: GLYPHS, initial: initial, push: push, current: current,
  gate: gate, dismiss: dismiss, isDismissed: isDismissed, parseDnd: parseDnd,
  charging: charging, bluetooth: bluetooth,
  mic: mic, shelfAdded: shelfAdded, filesOnly: filesOnly
}

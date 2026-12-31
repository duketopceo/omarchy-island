// Battery status semantics for the Island. ES5, no Qt types.
//
// sysfs status strings are inconsistent across firmware and charge limits. The
// presentation layer needs one stable state plus a theme tone, so charging,
// full, not charging, low, and critical never depend on color alone.

var LOW = 20
var CRITICAL = 10

function _percent(value) {
  var n = Number(value)
  if (!isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n)))
}

function normalizeStatus(status) {
  var s = String(status === undefined || status === null ? "" : status).trim().toLowerCase()
  if (s === "charging") return "charging"
  if (s === "full") return "full"
  if (s.indexOf("not charging") >= 0) return "notcharging"
  if (s === "discharging") return "discharging"
  return ""
}

function state(status, capacity) {
  var pct = _percent(capacity)
  var norm = normalizeStatus(status)
  if (norm === "charging") return "charging"
  if (norm === "full" || pct >= 100) return "full"
  if (pct <= CRITICAL) return "critical"
  if (pct <= LOW) return "low"
  if (norm === "notcharging") return "notcharging"
  if (norm === "discharging") return "discharging"
  return "unknown"
}

function tone(value) {
  if (value === "charging" || value === "full") return "positive"
  if (value === "notcharging" || value === "low") return "warning"
  if (value === "critical") return "urgent"
  return "neutral"
}

function label(value) {
  if (value === "charging") return "Charging"
  if (value === "full") return "Charged"
  if (value === "notcharging") return "Not charging"
  if (value === "critical") return "Critical battery"
  if (value === "low") return "Low battery"
  if (value === "discharging") return "On battery"
  return "Battery"
}

if (typeof module !== "undefined") module.exports = {
  LOW: LOW, CRITICAL: CRITICAL, normalizeStatus: normalizeStatus,
  state: state, tone: tone, label: label
}

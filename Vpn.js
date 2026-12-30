// Pure VPN model logic for the Island. ES5, no Qt types.
//
// Parses the JSON printed by bin/island-vpn. A provider row exists only when
// the helper reported it installed, configured and readable, and only fields
// the helper actually read are kept. Connection duration is never inferred
// from observation time, so no duration field exists here.
//
// parseStatus(textOrData) -> { providers: [{id, name, state, server}], errors: [{provider, code, message}] }
// parseAction(textOrData) -> { action, provider, ok, code, error, snapshot }
// canConnect(row) and canDisconnect(row) gate the two actions.
// stateLabel(state) is the display text for a normalized state.

var POLL_MS = 30000
var MAX_SERVER = 120
var MAX_MESSAGE = 300
var NAMES = { tailscale: "Tailscale", nordvpn: "NordVPN" }
var STATES = {
  connected: true,
  disconnected: true,
  connecting: true,
  disconnecting: true
}
var STATE_LABELS = {
  connected: "Connected",
  disconnected: "Disconnected",
  connecting: "Connecting",
  disconnecting: "Disconnecting"
}

function _has(map, key) {
  return Object.prototype.hasOwnProperty.call(map, key)
}

function _text(value, limit) {
  if (typeof value !== "string") return ""
  var s = value.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\s+/g, " ").trim()
  if (limit && s.length > limit) s = s.slice(0, limit)
  return s
}

function _malformedSnapshot(message) {
  return {
    providers: [],
    errors: [{ provider: "", code: "malformed", message: message }]
  }
}

function _normalizeError(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  var message = _text(raw.message, MAX_MESSAGE)
  if (message === "") return null
  return {
    provider: _text(raw.provider, 40),
    code: _text(raw.code, 40) || "failed",
    message: message
  }
}

function _snapshot(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return _malformedSnapshot("VPN status was not readable")
  }
  if (!Array.isArray(data.providers)) return _malformedSnapshot("VPN status was not readable")

  var errors = []
  if (Array.isArray(data.errors)) {
    for (var i = 0; i < data.errors.length; i++) {
      var err = _normalizeError(data.errors[i])
      if (err) errors.push(err)
    }
  }

  var providers = []
  var seen = {}
  for (var j = 0; j < data.providers.length; j++) {
    var raw = data.providers[j]
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push({ provider: "", code: "malformed", message: "Unreadable VPN provider entry" })
      continue
    }
    var id = typeof raw.id === "string" ? raw.id : ""
    if (!_has(NAMES, id)) continue
    var state = typeof raw.state === "string" ? raw.state.toLowerCase() : ""
    if (!_has(STATES, state)) {
      errors.push({ provider: id, code: "malformed", message: "Unreadable VPN provider state" })
      continue
    }
    if (seen[id]) continue
    seen[id] = true
    providers.push({
      id: id,
      name: NAMES[id],
      state: state,
      server: _text(raw.server, MAX_SERVER)
    })
  }
  return { providers: providers, errors: errors }
}

function _parseInput(input) {
  if (typeof input !== "string") return input
  try { return JSON.parse(input) } catch (e) { return null }
}

function parseStatus(input) {
  var data = _parseInput(input)
  if (data === null) return _malformedSnapshot("VPN status was not readable JSON")
  return _snapshot(data)
}

function _malformedAction() {
  return {
    action: "",
    provider: "",
    ok: false,
    code: "malformed",
    error: "VPN response was not readable",
    snapshot: _malformedSnapshot("VPN status was not readable")
  }
}

function parseAction(input) {
  var raw = _parseInput(input)
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return _malformedAction()
  var action = raw.action === "connect" || raw.action === "disconnect" ? raw.action : ""
  var provider = typeof raw.provider === "string" && _has(NAMES, raw.provider) ? raw.provider : ""
  if (action === "" || provider === "" || typeof raw.ok !== "boolean") return _malformedAction()

  var ok = raw.ok
  var code = _text(raw.code, 40)
  var error = _text(raw.error, MAX_MESSAGE)
  if (!ok) {
    if (error === "") error = "VPN action failed"
    if (code === "") code = "failed"
  }
  return {
    action: action,
    provider: provider,
    ok: ok,
    code: code,
    error: error,
    snapshot: _snapshot(raw)
  }
}

function _validProvider(p) {
  return !!p && typeof p === "object" && typeof p.id === "string" && _has(NAMES, p.id) &&
    typeof p.state === "string" && _has(STATES, p.state)
}

function canConnect(provider) {
  return _validProvider(provider) && provider.state === "disconnected"
}

function canDisconnect(provider) {
  return _validProvider(provider) && provider.state === "connected"
}

function stateLabel(state) {
  var key = typeof state === "string" ? state : ""
  return _has(STATE_LABELS, key) ? STATE_LABELS[key] : ""
}

if (typeof module !== "undefined") {
  module.exports = {
    POLL_MS: POLL_MS,
    NAMES: NAMES,
    STATES: STATES,
    parseStatus: parseStatus,
    parseAction: parseAction,
    canConnect: canConnect,
    canDisconnect: canDisconnect,
    stateLabel: stateLabel
  }
}

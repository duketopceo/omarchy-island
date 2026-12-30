// Pure control logic for the System page: DND reconciliation, Focus activity,
// and the interactive volume/brightness HUD state machine. ES5, no Qt types.
//
// HUD writes are single-flight per kind, coalesce rapid drag updates to the
// newest desired value, and run at most once per WRITE_INTERVAL_MS. Readings
// that arrive while a write or its readback is pending are ignored, then the
// source re-reads the actual level. A short echo window after readback keeps a
// late, stale PipeWire/udev event from flashing the previous value.

var WRITE_INTERVAL_MS = 100
var ECHO_MS = 400
var HUD_STEP = 5
var FOCUS_PRIORITY = 35

function _cp(code) {
  var c = code - 0x10000
  return String.fromCharCode(0xD800 + (c >> 10), 0xDC00 + (c & 0x3FF))
}

var FOCUS_GLYPH = _cp(0xF009B) // nf-md-bell_off

// ---- DND / Focus ----

// Omarchy's notifications IPC returns the plain string "on" or "off".
function parseDnd(text) {
  var raw = typeof text === "string" ? text.replace(/^\s+|\s+$/g, "").toLowerCase() : ""
  if (raw === "on") return { ok: true, active: true, error: "", raw: raw }
  if (raw === "off") return { ok: true, active: false, error: "", raw: raw }
  return { ok: false, active: false, error: "DND state was not readable", raw: raw }
}

function reconcileDnd(currentActive, response) {
  var parsed = parseDnd(response)
  if (parsed.ok) return { active: parsed.active, error: "", ok: true }
  return {
    active: currentActive === true,
    error: parsed.error,
    ok: false
  }
}

function dndTarget(active) { return active !== true }

function dndArgv(active) {
  return ["omarchy-shell", "notifications", "setDnd", active === true ? "on" : "off"]
}

function dndToggleArgv() {
  return ["omarchy-shell", "notifications", "toggleDnd"]
}

// Persistent activity while reported DND is on.
function focusActivity(active) {
  if (active !== true) {
    return {
      id: "focus", active: false, priority: FOCUS_PRIORITY,
      text: "", glyph: "", card: ""
    }
  }
  return {
    id: "focus", active: true, priority: FOCUS_PRIORITY,
    text: "Focus", glyph: FOCUS_GLYPH, card: "Focus is on", action: "focus"
  }
}

// ---- HUD model ----

function _kindState() {
  return {
    actual: null,
    desired: null,
    inflight: null,
    phase: "idle",
    error: "",
    lastWriteAt: 0,
    ignoreUntil: 0
  }
}

function initialHud() {
  return { volume: _kindState(), brightness: _kindState() }
}

function _copyState(state, patch) {
  var out = {
    actual: state.actual,
    desired: state.desired,
    inflight: state.inflight,
    phase: state.phase,
    error: state.error,
    lastWriteAt: state.lastWriteAt,
    ignoreUntil: state.ignoreUntil
  }
  if (patch) {
    for (var key in patch) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) out[key] = patch[key]
    }
  }
  return out
}

function _withKind(model, kind, state) {
  var base = model || initialHud()
  return {
    volume: kind === "volume" ? state : base.volume,
    brightness: kind === "brightness" ? state : base.brightness
  }
}

function _validKind(kind) { return kind === "volume" || kind === "brightness" }

function _number(value) {
  var n = typeof value === "number" ? value : Number(value)
  return typeof n === "number" && isFinite(n) ? n : null
}

function _now(value) {
  var n = _number(value)
  return n === null ? Date.now() : n
}

function clampPct(value) {
  var n = _number(value)
  if (n === null) return 0
  if (n < 0) return 0
  if (n > 100) return 100
  return Math.round(n)
}

function _clampFraction(value) {
  var n = _number(value)
  if (n === null) return 0
  if (n < 0) return 0
  if (n > 1) return 1
  return n
}

function _readingActual(kind, reading) {
  if (!reading || typeof reading !== "object" || reading.kind !== kind) return null
  if (kind === "volume") {
    var v = _number(reading.value)
    if (v === null) return null
    return { pct: clampPct(v * 100), muted: reading.muted === true }
  }
  var value = _number(reading.value)
  var max = _number(reading.max)
  if (value === null || max === null || max <= 0 || value < 0) return null
  return { pct: clampPct(value / max * 100) }
}

function _targetFromActual(actual) {
  if (!actual) return null
  if (actual.muted !== undefined) return { pct: actual.pct, muted: actual.muted === true }
  return { pct: actual.pct }
}

function _sameActual(kind, a, b) {
  if (!a || !b) return a === b
  if (a.pct !== b.pct) return false
  if (kind === "volume") return (a.muted === true) === (b.muted === true)
  return true
}

function _sameTarget(kind, a, b) {
  if (!a || !b) return a === b
  if (a.pct !== b.pct) return false
  if (kind === "volume") return (a.muted === true) === (b.muted === true)
  return true
}

function _opFor(kind, actual, target) {
  if (!target) return ""
  if (kind === "volume") {
    var actualPct = actual ? actual.pct : -1
    var actualMuted = actual ? actual.muted === true : false
    if (target.pct !== actualPct) return "volume"
    if ((target.muted === true) !== actualMuted) return "mute"
    return ""
  }
  var pctNow = actual ? actual.pct : -1
  return target.pct !== pctNow ? "brightness" : ""
}

// Incoming live reading. Ignored during a write or readback and for stale
// echoes right after readback. Only an accepted change should reach Hud.step.
function ingestReading(model, reading, now) {
  if (!model || !reading || !_validKind(reading.kind)) {
    return { model: model, accepted: false, reading: reading }
  }
  var kind = reading.kind
  var state = model[kind]
  var actual = _readingActual(kind, reading)
  if (!actual) return { model: model, accepted: false, reading: reading }
  if (state.phase !== "idle") return { model: model, accepted: false, reading: reading }
  var t = _now(now)
  if (state.ignoreUntil > 0 && t < state.ignoreUntil &&
      state.actual && !_sameActual(kind, state.actual, actual)) {
    return { model: model, accepted: false, reading: reading }
  }
  if (state.actual && _sameActual(kind, state.actual, actual)) {
    return { model: model, accepted: false, reading: reading }
  }
  var next = _copyState(state, { actual: actual })
  return { model: _withKind(model, kind, next), accepted: true, reading: reading }
}

function requestVolume(model, fraction, now) {
  var base = model || initialHud()
  var state = base.volume
  var current = state.desired || state.inflight || _targetFromActual(state.actual)
  var muted = current ? current.muted === true : false
  var target = { pct: clampPct(_clampFraction(fraction) * 100), muted: muted }
  var actual = state.actual
  if (state.phase === "idle" && actual && _sameTarget("volume", target, _targetFromActual(actual))) {
    return _withKind(base, "volume", _copyState(state, { desired: null }))
  }
  return _withKind(base, "volume", _copyState(state, { desired: target }))
}

function requestMute(model, muted, now) {
  var base = model || initialHud()
  var state = base.volume
  var current = state.desired || state.inflight || _targetFromActual(state.actual)
  var pct = current ? current.pct : 0
  var target = { pct: pct, muted: muted === true }
  var actual = state.actual
  if (state.phase === "idle" && actual && _sameTarget("volume", target, _targetFromActual(actual))) {
    return _withKind(base, "volume", _copyState(state, { desired: null }))
  }
  return _withKind(base, "volume", _copyState(state, { desired: target }))
}

function toggleMute(model, now) {
  var base = model || initialHud()
  var state = base.volume
  var current = state.desired || state.inflight || _targetFromActual(state.actual)
  var muted = current ? current.muted === true : false
  return requestMute(base, !muted, now)
}

function stepVolume(model, direction, now) {
  var base = model || initialHud()
  var state = base.volume
  var current = state.desired || state.inflight || _targetFromActual(state.actual)
  var pct = current ? current.pct : 0
  var sign = direction > 0 ? 1 : (direction < 0 ? -1 : 0)
  if (sign === 0) return base
  var next = clampPct(pct + sign * HUD_STEP)
  return requestVolume(base, next / 100, now)
}

function requestBrightness(model, fraction, now) {
  var base = model || initialHud()
  var state = base.brightness
  var target = { pct: clampPct(_clampFraction(fraction) * 100) }
  var actual = state.actual
  if (state.phase === "idle" && actual && _sameTarget("brightness", target, _targetFromActual(actual))) {
    return _withKind(base, "brightness", _copyState(state, { desired: null }))
  }
  return _withKind(base, "brightness", _copyState(state, { desired: target }))
}

function stepBrightness(model, direction, now) {
  var base = model || initialHud()
  var state = base.brightness
  var current = state.desired || state.inflight || _targetFromActual(state.actual)
  var pct = current ? current.pct : 0
  var sign = direction > 0 ? 1 : (direction < 0 ? -1 : 0)
  if (sign === 0) return base
  return requestBrightness(base, clampPct(pct + sign * HUD_STEP) / 100, now)
}

// Milliseconds until the next write may start, or -1 when nothing is due.
function dueDelay(model, kind, now) {
  if (!model || !_validKind(kind)) return -1
  var state = model[kind]
  if (state.phase !== "idle" || !state.desired) return -1
  if (_opFor(kind, state.actual, state.desired) === "") return -1
  var t = _now(now)
  var dueAt = (state.lastWriteAt || 0) + WRITE_INTERVAL_MS
  return dueAt > t ? dueAt - t : 0
}

// Starts one write from the latest desired target. Returns { model, write }.
function beginWrite(model, kind, now) {
  if (!model || !_validKind(kind)) return { model: model, write: null }
  var state = model[kind]
  if (state.phase !== "idle" || !state.desired) return { model: model, write: null }
  var op = _opFor(kind, state.actual, state.desired)
  if (op === "") {
    return {
      model: _withKind(model, kind, _copyState(state, { desired: null })),
      write: null
    }
  }
  var target = { pct: state.desired.pct }
  if (kind === "volume") target.muted = state.desired.muted === true
  var t = _now(now)
  var next = _copyState(state, {
    inflight: target,
    phase: "writing",
    error: "",
    lastWriteAt: t
  })
  var write = null
  if (kind === "volume" && op === "volume") {
    write = { kind: "volume", op: "volume", pct: target.pct, fraction: target.pct / 100 }
  } else if (kind === "volume") {
    write = { kind: "volume", op: "mute", pct: target.pct, muted: target.muted === true }
  } else {
    write = { kind: "brightness", op: "brightness", pct: target.pct, fraction: target.pct / 100 }
  }
  return { model: _withKind(model, kind, next), write: write }
}

function _cleanError(message, fallback) {
  var text = typeof message === "string" ? message.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "") : ""
  text = text.replace(/[\r\n]+/g, " ").replace(/^\s+|\s+$/g, "")
  if (text.length > 180) text = text.slice(0, 180)
  return text !== "" ? text : (fallback || "Write failed")
}

// Marks the command finished and waits for the source's explicit readback.
// On success the previous inflight target stays visible until readback; on
// failure the target is dropped so the actual previous level and error remain.
function completeWrite(model, kind, ok, message, now) {
  if (!model || !_validKind(kind)) return model
  var state = model[kind]
  if (ok === true) {
    return _withKind(model, kind, _copyState(state, {
      phase: "reading",
      error: ""
    }))
  }
  return _withKind(model, kind, _copyState(state, {
    phase: "reading",
    inflight: null,
    desired: null,
    error: _cleanError(message, "Write failed")
  }))
}

// Applies an authoritative readback. Returns { model, ok, reading, flash }.
function finishReadback(model, kind, reading, now) {
  if (!model || !_validKind(kind)) return { model: model, ok: false, reading: reading, flash: false }
  var state = model[kind]
  var actual = _readingActual(kind, reading)
  if (!actual) return { model: model, ok: false, reading: reading, flash: false }
  var prevActual = state.actual
  var prevInflight = state.inflight
  var desired = state.desired
  if (desired && prevInflight && _sameTarget(kind, desired, prevInflight) &&
      _opFor(kind, actual, desired) === "") {
    desired = null
  }
  var t = _now(now)
  var next = _copyState(state, {
    actual: actual,
    desired: desired,
    inflight: null,
    phase: "idle",
    ignoreUntil: t + ECHO_MS
  })
  var flash = !prevActual || !_sameActual(kind, prevActual, actual)
  return {
    model: _withKind(model, kind, next),
    ok: true,
    reading: reading,
    flash: flash
  }
}

function failReadback(model, kind, message, now) {
  if (!model || !_validKind(kind)) return model
  var state = model[kind]
  var t = _now(now)
  var next = _copyState(state, {
    inflight: null,
    desired: null,
    phase: "idle",
    error: state.error !== "" ? state.error : _cleanError(message, "Could not read back state"),
    ignoreUntil: t + ECHO_MS
  })
  return _withKind(model, kind, next)
}

function cancel(model, kind) {
  if (!model || !_validKind(kind)) return model
  var state = model[kind]
  var next = _copyState(state, {
    desired: null,
    inflight: null,
    phase: "idle",
    error: ""
  })
  return _withKind(model, kind, next)
}

function displayPct(model, kind) {
  if (!model || !_validKind(kind)) return 0
  var state = model[kind]
  if (state.desired) return state.desired.pct
  if (state.inflight) return state.inflight.pct
  if (state.actual) return state.actual.pct
  return 0
}

function displayMuted(model) {
  if (!model || !model.volume) return false
  var state = model.volume
  if (state.desired) return state.desired.muted === true
  if (state.inflight) return state.inflight.muted === true
  if (state.actual) return state.actual.muted === true
  return false
}

function available(model, kind) {
  if (!model || !_validKind(kind)) return false
  return model[kind].actual !== null
}

function busy(model, kind) {
  if (!model || !_validKind(kind)) return false
  return model[kind].phase !== "idle"
}

// ---- command builders / parsers ----

function volumeWriteArgv(pct) {
  return ["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", (clampPct(pct) / 100).toFixed(2)]
}

function muteWriteArgv(muted) {
  return ["wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", muted === true ? "1" : "0"]
}

function volumeReadArgv() {
  return ["wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@"]
}

function brightnessWriteArgv(backlight, pct) {
  if (typeof backlight !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(backlight)) return []
  return ["brightnessctl", "-d", backlight, "set", clampPct(pct) + "%"]
}

// wpctl get-volume -> "Volume: 0.50" or "Volume: 0.50 [MUTED]".
function parseWpctlVolume(text) {
  var raw = typeof text === "string" ? text : ""
  var match = /Volume:\s*([0-9]*\.?[0-9]+)(\s+\[MUTED\])?/i.exec(raw)
  if (!match) return { ok: false, value: null, muted: false, pct: 0, error: "Volume output was not readable" }
  var value = Number(match[1])
  if (!isFinite(value)) return { ok: false, value: null, muted: false, pct: 0, error: "Volume output was not readable" }
  return {
    ok: true,
    value: value,
    muted: !!match[2],
    pct: clampPct(value * 100),
    error: ""
  }
}

function errorText(stderr, stdout, exitCode, fallback) {
  var text = typeof stderr === "string" ? stderr : ""
  if (text.replace(/\s+/g, "") === "") text = typeof stdout === "string" ? stdout : ""
  var clean = text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/)
  var line = ""
  for (var i = 0; i < clean.length; i++) {
    var candidate = clean[i].replace(/^\s+|\s+$/g, "")
    if (candidate !== "") { line = candidate; break }
  }
  if (line === "") line = (fallback || "Command failed") + (typeof exitCode === "number" ? " (exit " + exitCode + ")" : "")
  if (line.length > 180) line = line.slice(0, 180)
  return line
}

if (typeof module !== "undefined") {
  module.exports = {
    WRITE_INTERVAL_MS: WRITE_INTERVAL_MS,
    ECHO_MS: ECHO_MS,
    HUD_STEP: HUD_STEP,
    FOCUS_PRIORITY: FOCUS_PRIORITY,
    FOCUS_GLYPH: FOCUS_GLYPH,
    parseDnd: parseDnd,
    reconcileDnd: reconcileDnd,
    dndTarget: dndTarget,
    dndArgv: dndArgv,
    dndToggleArgv: dndToggleArgv,
    focusActivity: focusActivity,
    initialHud: initialHud,
    clampPct: clampPct,
    ingestReading: ingestReading,
    requestVolume: requestVolume,
    requestMute: requestMute,
    toggleMute: toggleMute,
    stepVolume: stepVolume,
    requestBrightness: requestBrightness,
    stepBrightness: stepBrightness,
    dueDelay: dueDelay,
    beginWrite: beginWrite,
    completeWrite: completeWrite,
    finishReadback: finishReadback,
    failReadback: failReadback,
    cancel: cancel,
    displayPct: displayPct,
    displayMuted: displayMuted,
    available: available,
    busy: busy,
    volumeWriteArgv: volumeWriteArgv,
    muteWriteArgv: muteWriteArgv,
    volumeReadArgv: volumeReadArgv,
    brightnessWriteArgv: brightnessWriteArgv,
    parseWpctlVolume: parseWpctlVolume,
    errorText: errorText
  }
}

// Pure volume/brightness HUD and native OSD activity logic. ES5, no Qt types.
//
// The HUD replaces omarchy.osd, so interactive local HUD only runs when
// effective(): the `hud` setting is on AND omarchy.osd is disabled. Native OSD
// clone payloads are system feedback and display regardless of that setting.
// Readings are { kind: "volume", value: fraction, muted } or
// { kind: "brightness", value: current, max }. The first reading of each kind
// is only a baseline; a later one that differs flashes for FLASH_MS.

var FLASH_MS = 1600
var PRIORITY = 80

function _cp(code) {
  var c = code - 0x10000
  return String.fromCharCode(0xD800 + (c >> 10), 0xDC00 + (c & 0x3FF))
}
var GLYPHS = {
  volume: _cp(0xF057E),
  volumeOff: _cp(0xF0581),
  brightness: _cp(0xF00DF)
}

function effective(settings, shellText) {
  if (!settings || settings.hud !== true) return false
  var root = shellText
  if (typeof root === "string") {
    try { root = JSON.parse(root) } catch (e) { return false }
  }
  if (!root || typeof root !== "object" || !Array.isArray(root.disabledPlugins)) return false
  return root.disabledPlugins.indexOf("omarchy.osd") >= 0
}

function initial() {
  return {
    volume: null, brightness: null, kind: "", until: 0,
    native: null, nativeShowing: false
  }
}

function _with(model, kind, record, until) {
  return {
    volume: kind === "volume" ? record : model.volume,
    brightness: kind === "brightness" ? record : model.brightness,
    kind: until > 0 ? kind : model.kind,
    until: until > 0 ? until : model.until,
    native: null,
    nativeShowing: false
  }
}

function _nativeActive(model, now) {
  return !!(model.nativeShowing && model.native && now < model.native.until)
}

function _recordFor(reading) {
  if (reading.kind === "volume") {
    return {
      value: reading.value, pct: Math.round(reading.value * 100), muted: reading.muted === true
    }
  }
  if (reading.kind === "brightness")
    return { pct: Math.round(reading.value / reading.max * 100) }
  return null
}

function _recordChanged(kind, prev, record) {
  if (!prev) return true
  if (kind === "volume") return prev.pct !== record.pct || prev.muted !== record.muted
  return prev.pct !== record.pct
}

function showNative(model, parsed, now) {
  if (!parsed) return model
  var next = {
    volume: model.volume,
    brightness: model.brightness,
    kind: model.kind,
    until: model.until,
    native: parsed,
    nativeShowing: true
  }
  if (parsed.hasProgress && parsed.kind === "volume") {
    next.volume = {
      value: parsed.level,
      pct: parsed.pct,
      muted: parsed.muted === true
    }
  } else if (parsed.hasProgress && parsed.kind === "brightness") {
    next.brightness = { pct: parsed.pct }
  }
  next.kind = ""
  next.until = 0
  return next
}

function closeNative(model) {
  if (!model || (!model.native && !model.nativeShowing)) return model
  var next = {
    volume: model.volume,
    brightness: model.brightness,
    kind: model.kind,
    until: model.until,
    native: null,
    nativeShowing: false
  }
  return next
}

// A manual HUD action dismisses native feedback into an interactive local
// flash. The native value becomes the local record, so the HUD stays visible
// through dragging, wheel steps, and mute until the write reads back.
function dismissNative(model, now) {
  if (!model || !model.nativeShowing) return model
  var n = model.native
  var kind = n && (n.kind === "volume" || n.kind === "brightness") ? n.kind : ""
  var next = closeNative(model)
  if (kind !== "" && (kind === "volume" ? model.volume : model.brightness)) {
    next.kind = kind
    next.until = now + FLASH_MS
  }
  return next
}

function step(model, reading, now) {
  if (!reading) return model
  if (model.nativeShowing) {
    if (model.native && now < model.native.until) {
      var nr = _recordFor(reading)
      if (!nr) return model
      var np = reading.kind === "volume" ? model.volume : model.brightness
      if (!_recordChanged(reading.kind, np, nr)) return model
      var held = {
        volume: reading.kind === "volume" ? nr : model.volume,
        brightness: reading.kind === "brightness" ? nr : model.brightness,
        kind: model.kind,
        until: model.until,
        native: model.native,
        nativeShowing: true
      }
      return held
    }
    model = closeNative(model)
  }
  if (reading.kind !== "volume" && reading.kind !== "brightness") return model
  var record = _recordFor(reading)
  var prev = reading.kind === "volume" ? model.volume : model.brightness
  if (!prev) return _with(model, reading.kind, record, 0)
  if (!_recordChanged(reading.kind, prev, record)) return model
  return _with(model, reading.kind, record, now + FLASH_MS)
}

function _outputFor(outputIcon) {
  if (!outputIcon || typeof outputIcon !== "object") return null
  if (!outputIcon.glyph) return null
  return {
    kind: String(outputIcon.kind || "speakers"),
    iconName: String(outputIcon.iconName || "volume"),
    glyph: String(outputIcon.glyph)
  }
}

// `outputIcon` is Audio.outputIcon(kind) for the active sink. It overrides only
// an unmuted volume glyph; mute always keeps the volume-off symbol, and
// brightness/native non-volume feedback are untouched.
function activity(model, now, outputIcon) {
  var output = _outputFor(outputIcon)
  if (_nativeActive(model, now)) {
    var n = model.native
    var label = n.message !== "" ? n.message : (n.hasProgress ? n.pct + "%" : String(n.glyph || " "))
    var nativeOutput = output && n.kind === "volume" && n.muted !== true &&
      n.iconName !== "volume-off" ? output : null
    return {
      id: "hud", active: true, priority: PRIORITY, kind: n.kind, until: n.until,
      native: true,
      glyph: nativeOutput ? nativeOutput.glyph : String(n.glyph || ""),
      icon: nativeOutput ? nativeOutput.iconName : String(n.iconName || ""),
      outputKind: nativeOutput ? nativeOutput.kind : "",
      hasProgress: n.hasProgress === true, level: Number(n.level) || 0,
      text: label === "" ? " " : label,
      message: String(n.message || ""),
      card: n.message !== "" ? n.message : (n.hasProgress ? n.pct + "%" : "System")
    }
  }
  if (!model.kind || !(now < model.until)) {
    return {
      id: "hud", active: false, priority: PRIORITY, text: "", glyph: "", card: "",
      kind: "", until: 0, native: false, icon: "", message: "",
      hasProgress: false, level: 0
    }
  }
  var base = {
    id: "hud", active: true, priority: PRIORITY, kind: model.kind, until: model.until,
    native: false, hasProgress: true, message: ""
  }
  if (model.kind === "brightness") {
    var b = model.brightness
    base.text = b.pct + "%"
    base.message = base.text
    base.card = "Brightness " + b.pct + "%"
    base.level = b.pct / 100
    base.glyph = GLYPHS.brightness
    base.icon = "brightness"
    return base
  }
  var v = model.volume
  if (v.muted) {
    base.text = "Mute"
    base.message = base.text
    base.card = "Muted"
    base.level = 0
    base.glyph = GLYPHS.volumeOff
    base.icon = "volume-off"
    return base
  }
  base.text = v.pct + "%"
  base.message = base.text
  base.card = "Volume " + v.pct + "%"
  base.level = Math.min(1, v.value)
  base.glyph = output ? output.glyph : GLYPHS.volume
  base.icon = output ? output.iconName : "volume"
  base.outputKind = output ? output.kind : "speakers"
  return base
}

if (typeof module !== "undefined") {
  module.exports = {
    FLASH_MS: FLASH_MS, GLYPHS: GLYPHS,
    effective: effective, initial: initial, step: step,
    showNative: showNative, closeNative: closeNative, dismissNative: dismissNative, activity: activity
  }
}

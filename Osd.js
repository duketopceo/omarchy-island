// Native Omarchy OSD payload model for the Island. ES5, no Qt types.
//
// Omarchy's built-in OSD accepts JSON through ShellIpc. This parser mirrors
// its progress, message, icon, and duration rules so a cloned `omarchy.osd`
// renders the same system feedback inside the notch.

function _cp(code) {
  var c = code - 0x10000
  return String.fromCharCode(0xD800 + (c >> 10), 0xDC00 + (c & 0x3FF))
}

var GLYPHS = {
  volume: _cp(0xF057E),
  volumeOff: _cp(0xF0581),
  brightness: _cp(0xF00DF),
  microphone: _cp(0xF036C),
  microphoneOff: _cp(0xF036D),
  keyboard: _cp(0xF030C),
  media: _cp(0xF075A),
  play: _cp(0xF040A),
  pause: _cp(0xF03E4),
  next: _cp(0xF04AD),
  previous: _cp(0xF04AE),
  power: _cp(0xF0425),
  reboot: _cp(0xF0709),
  logout: _cp(0xF0343),
  headphones: _cp(0xF02CB),
  touchpad: _cp(0xF07F8),
  touch: _cp(0xF0741)
}

function _iconFor(key, hasProgress, pct, rawIcon) {
  if (key === "muted" || key === "mute" || key.indexOf("volume") === 0) {
    var muted = key.indexOf("mute") >= 0
    return {
      kind: "volume",
      iconName: muted ? "volume-off" : "volume",
      glyph: muted ? GLYPHS.volumeOff : GLYPHS.volume,
      muted: muted
    }
  }
  if (key.indexOf("brightness") === 0 || key.indexOf("display") === 0)
    return { kind: "brightness", iconName: "brightness", glyph: GLYPHS.brightness, muted: false }
  if (key.indexOf("microphone") === 0 || key === "mic" || key.indexOf("mic-") === 0) {
    var micOff = key.indexOf("muted") >= 0 || key.indexOf("off") >= 0
    return {
      kind: "native",
      iconName: micOff ? "microphone-off" : "microphone",
      glyph: micOff ? GLYPHS.microphoneOff : GLYPHS.microphone,
      muted: false
    }
  }
  if (key === "keyboard")
    return { kind: "native", iconName: "keyboard", glyph: GLYPHS.keyboard, muted: false }
  if (key === "touchpad")
    return { kind: "native", iconName: "touchpad", glyph: GLYPHS.touchpad, muted: false }
  if (key === "touch" || key === "touchscreen")
    return { kind: "native", iconName: "touch", glyph: GLYPHS.touch, muted: false }
  if (key === "reboot" || key === "restart")
    return { kind: "native", iconName: "reboot", glyph: GLYPHS.reboot, muted: false }
  if (key === "shutdown" || key === "power" || key === "poweroff")
    return { kind: "native", iconName: "power", glyph: GLYPHS.power, muted: false }
  if (key === "logout" || key === "sign-out" || key === "leave")
    return { kind: "native", iconName: "logout", glyph: GLYPHS.logout, muted: false }
  if (key === "headphones")
    return { kind: "native", iconName: "headphones", glyph: GLYPHS.headphones, muted: false }
  if (key.indexOf("media") === 0 || key.indexOf("player") === 0 || key === "music") {
    if (key.indexOf("pause") >= 0)
      return { kind: "native", iconName: "pause", glyph: GLYPHS.pause, muted: false }
    if (key.indexOf("next") >= 0)
      return { kind: "native", iconName: "next", glyph: GLYPHS.next, muted: false }
    if (key.indexOf("previous") >= 0 || key.indexOf("prev") >= 0)
      return { kind: "native", iconName: "previous", glyph: GLYPHS.previous, muted: false }
    if (key.indexOf("play") >= 0)
      return { kind: "native", iconName: "play", glyph: GLYPHS.play, muted: false }
    return { kind: "native", iconName: "music", glyph: GLYPHS.media, muted: false }
  }
  if (key === "" && hasProgress) {
    var quiet = pct <= 0
    return {
      kind: "native",
      iconName: quiet ? "volume-off" : "volume",
      glyph: quiet ? GLYPHS.volumeOff : GLYPHS.volume,
      muted: false
    }
  }
  return { kind: "native", iconName: "", glyph: rawIcon === undefined ? key : rawIcon, muted: false }
}

function parse(text, now) {
  if (typeof text !== "string") return null
  var p
  try { p = JSON.parse(text) } catch (e) { return null }
  if (!p || typeof p !== "object" || Array.isArray(p)) return null

  var iconKey = String(p.icon || "").toLowerCase()
  var rawValue = p.value === undefined ? "" : String(p.value)
  var rawMessage = p.message || ""
  var rawMax = p.max === undefined ? "100" : String(p.max)
  var rawProgressText = p.progressText || ""
  var rawDuration = p.duration === undefined ? "1200" : String(p.duration)

  var parsedMax = parseInt(rawMax, 10)
  var maxValue = Math.max(1, isNaN(parsedMax) ? 100 : parsedMax)
  var parsedValue = parseInt(rawValue, 10)
  var hasProgress = rawValue !== "" && !isNaN(parsedValue) && rawMessage === ""
  var value = hasProgress ? Math.max(0, Math.min(maxValue, parsedValue)) : 0
  var pct = hasProgress ? Math.round(value * 100 / maxValue) : -1
  var level = hasProgress ? value / maxValue : 0
  var progressLabel = rawProgressText === "" ? pct + "%" : String(rawProgressText)
  var message = String(rawMessage || (hasProgress ? progressLabel : ""))
  var parsedDuration = parseInt(rawDuration, 10)
  var duration = isNaN(parsedDuration) ? 1200 : Math.max(0, parsedDuration)
  var base = typeof now === "number" && isFinite(now) ? now : 0
  var until = duration === 0 ? Number.MAX_SAFE_INTEGER : base + duration
  var mapped = _iconFor(iconKey, hasProgress, pct, String(p.icon || ""))

  return {
    kind: mapped.kind,
    iconKey: iconKey,
    iconName: mapped.iconName,
    glyph: mapped.glyph,
    muted: mapped.muted,
    hasProgress: hasProgress,
    value: value,
    maxValue: maxValue,
    level: level,
    pct: pct,
    message: message,
    audioSink: String(p.audioSink || ""),
    duration: duration,
    until: until
  }
}

if (typeof module !== "undefined") {
  module.exports = { GLYPHS: GLYPHS, parse: parse }
}

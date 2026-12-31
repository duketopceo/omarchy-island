// Pure semantic theme engine for the Island. ES5, no Qt types.
//
// Inputs are raw palette roles (hex/CSS strings or parsed colors). Every
// surface is alpha-composited over the opaque base background, then state
// surfaces are opaque composites. Text, status, and essential control colors
// are raised toward black or white until they meet WCAG contrast on the
// worst interactive surface. Theme.js is the only WCAG color-math module.

var TEXT_FLOOR = 4.5
var NON_TEXT_FLOOR = 3

var DEFAULT_SOURCE = {
  base: {
    background: "#1f1f28", foreground: "#dcd7ba", accent: "#7e9cd8",
    urgent: "#e46876", warning: "#e6c384", muted: "#a6a182"
  },
  bar: { background: "#cc1f1f28", text: "#dcd7ba", accent: "#7e9cd8" },
  notifications: {
    background: "#f21f1f28", text: "#dcd7ba", accent: "#7e9cd8",
    border: "#957fb8", countdown: "#7e9cd8"
  },
  popups: {
    background: "#f21f1f28", text: "#dcd7ba", accent: "#7e9cd8",
    border: "#54546d"
  }
}

function _clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

function _channel(n) {
  var x = Number(n)
  if (!isFinite(x)) return 0
  return _clamp(x, 0, 1)
}

function _named(s) {
  switch (s.toLowerCase()) {
    case "black": return { r: 0, g: 0, b: 0, a: 1 }
    case "white": return { r: 1, g: 1, b: 1, a: 1 }
    case "transparent": return { r: 0, g: 0, b: 0, a: 0 }
    case "red": return { r: 1, g: 0, b: 0, a: 1 }
    case "green": return { r: 0, g: 0.5, b: 0, a: 1 }
    case "blue": return { r: 0, g: 0, b: 1, a: 1 }
  }
  return null
}

function _parseInto(value) {
  if (value && typeof value === "object" && typeof value.r === "number" &&
      typeof value.g === "number" && typeof value.b === "number") {
    var scale = value.r > 1 || value.g > 1 || value.b > 1 || value.a > 1 ? 255 : 1
    return {
      r: _channel(value.r / scale), g: _channel(value.g / scale), b: _channel(value.b / scale),
      a: value.a === undefined || value.a === null ? 1 : _channel(value.a / scale)
    }
  }
  if (typeof value !== "string") return null
  var s = value.replace(/^\s+|\s+$/g, "")
  if (s === "") return null
  var named = _named(s)
  if (named) return named
  if (s.charAt(0) === "#") {
    var h = s.slice(1)
    if (!/^[0-9a-fA-F]+$/.test(h)) return null
    if (h.length === 3 || h.length === 4) {
      var r3 = parseInt(h.charAt(0) + h.charAt(0), 16) / 255
      var g3 = parseInt(h.charAt(1) + h.charAt(1), 16) / 255
      var b3 = parseInt(h.charAt(2) + h.charAt(2), 16) / 255
      var a3 = h.length === 4 ? parseInt(h.charAt(3) + h.charAt(3), 16) / 255 : 1
      return { r: r3, g: g3, b: b3, a: a3 }
    }
    if (h.length === 6) {
      return {
        r: parseInt(h.slice(0, 2), 16) / 255,
        g: parseInt(h.slice(2, 4), 16) / 255,
        b: parseInt(h.slice(4, 6), 16) / 255, a: 1
      }
    }
    if (h.length === 8) {
      // QML serializes alpha colors as #AARRGGBB.
      return {
        r: parseInt(h.slice(2, 4), 16) / 255,
        g: parseInt(h.slice(4, 6), 16) / 255,
        b: parseInt(h.slice(6, 8), 16) / 255,
        a: parseInt(h.slice(0, 2), 16) / 255
      }
    }
    return null
  }
  var m = s.match(/^rgba?\(([^)]+)\)$/i)
  if (m) {
    var parts = m[1].split(",")
    if (parts.length !== 3 && parts.length !== 4) return null
    function comp(part) {
      var p = part.replace(/^\s+|\s+$/g, "")
      if (p.slice(-1) === "%") return _clamp(parseFloat(p) / 100, 0, 1)
      return _channel(parseFloat(p) / 255)
    }
    var alpha = 1
    if (parts.length === 4) {
      var ap = parts[3].replace(/^\s+|\s+$/g, "")
      alpha = ap.slice(-1) === "%" ? _clamp(parseFloat(ap) / 100, 0, 1) : _channel(parseFloat(ap))
    }
    return { r: comp(parts[0]), g: comp(parts[1]), b: comp(parts[2]), a: alpha }
  }
  return null
}

// Parse a color and return a fallback instead of throwing on bad input.
function parseColor(value, fallback) {
  var parsed = _parseInto(value)
  if (parsed) return parsed
  var fb = _parseInto(fallback)
  return fb || { r: 0, g: 0, b: 0, a: 1 }
}

function _asColor(c, fallback) {
  return c && typeof c === "object" ? c : parseColor(c, fallback || "#000000")
}

// Opaque RGB composite of fg over bg. Both arguments are colors or strings.
function composite(fg, bg) {
  var top = _asColor(fg, "#000000")
  var bottom = _asColor(bg, "#000000")
  var a = top.a === undefined ? 1 : _channel(top.a)
  return {
    r: top.r * a + bottom.r * (1 - a),
    g: top.g * a + bottom.g * (1 - a),
    b: top.b * a + bottom.b * (1 - a),
    a: 1
  }
}

function mix(a, b, t) {
  var x = _asColor(a, "#000000")
  var y = _asColor(b, "#ffffff")
  var k = _clamp(Number(t) || 0, 0, 1)
  return {
    r: x.r + (y.r - x.r) * k,
    g: x.g + (y.g - x.g) * k,
    b: x.b + (y.b - x.b) * k,
    a: x.a === undefined ? 1 : x.a
  }
}

function withAlpha(c, alpha) {
  var x = _asColor(c, "#000000")
  return { r: x.r, g: x.g, b: x.b, a: _clamp(Number(alpha) || 0, 0, 1) }
}

function _hexByte(v) {
  var n = Math.round(_clamp(v, 0, 1) * 255)
  var h = n.toString(16)
  return h.length === 1 ? "0" + h : h
}

// QML color string. Alpha uses QML's #AARRGGBB ordering when needed.
function toHex(c) {
  var x = _asColor(c, "#000000")
  var rgb = _hexByte(x.r) + _hexByte(x.g) + _hexByte(x.b)
  var a = x.a === undefined ? 1 : _channel(x.a)
  if (a >= 0.9995) return "#" + rgb
  return "#" + _hexByte(a) + rgb
}

// HSL in the same 0..1 channel convention as QML's hslHue/hslSaturation/
// hslLightness. Used for controls that derive a color from the theme token.
function rgbToHsl(c) {
  var x = _asColor(c, "#000000")
  var r = x.r, g = x.g, b = x.b
  var max = Math.max(r, g, b), min = Math.min(r, g, b)
  var l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l: l }
  var d = max - min
  var s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  var h
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return { h: h / 6, s: s, l: l }
}

function _lin(v) {
  var x = _clamp(Number(v) || 0, 0, 1)
  return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
}

function luminance(c) {
  var x = _asColor(c, "#000000")
  return 0.2126 * _lin(x.r) + 0.7152 * _lin(x.g) + 0.0722 * _lin(x.b)
}

// WCAG contrast ratio, 1..21.
function contrast(a, b) {
  var la = luminance(a)
  var lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

function _minContrast(c, list) {
  var m = 22
  for (var i = 0; i < list.length; i++) {
    var r = contrast(c, list[i])
    if (r < m) m = r
  }
  return m
}

function _bestInk(bg) {
  var black = { r: 0, g: 0, b: 0, a: 1 }
  var white = { r: 1, g: 1, b: 1, a: 1 }
  return contrast(black, bg) >= contrast(white, bg) ? black : white
}

function _toward(fg, target, t) {
  var m = mix(fg, target, t)
  m.a = 1
  return m
}

// Raise fg toward black or white until it reaches min on every background.
function ensureContrast(fg, backgrounds, min) {
  var floor = (Number(min) || TEXT_FLOOR) + 0.05
  var bgs = Array.isArray(backgrounds) ? backgrounds : [backgrounds]
  var parsed = []
  for (var i = 0; i < bgs.length; i++) parsed.push(_asColor(bgs[i], "#000000"))
  var color = _asColor(fg, "#ffffff")
  color = composite(color, parsed[0])
  if (_minContrast(color, parsed) >= floor) return color
  var black = { r: 0, g: 0, b: 0, a: 1 }
  var white = { r: 1, g: 1, b: 1, a: 1 }
  var best = null
  var bestT = 2
  for (var d = 0; d < 2; d++) {
    var target = d === 0 ? black : white
    if (_minContrast(target, parsed) < floor) continue
    var lo = 0
    var hi = 1
    for (var s = 0; s < 20; s++) {
      var mid = (lo + hi) / 2
      if (_minContrast(_toward(color, target, mid), parsed) >= floor) hi = mid
      else lo = mid
    }
    if (hi < bestT) {
      bestT = hi
      best = _toward(color, target, hi)
    }
  }
  if (best) return best
  return _bestInk(parsed[0])
}

function _saturation(c) {
  var max = Math.max(c.r, c.g, c.b)
  var min = Math.min(c.r, c.g, c.b)
  var l = (max + min) / 2
  if (max === min) return 0
  return (max - min) / (1 - Math.abs(2 * l - 1))
}

// Pick the most saturated artwork color that passes min on surface. If none
// passes, return the fallback (also raised to min against surface).
function pickTint(colors, surface, fallback, min) {
  var floor = Number(min) || NON_TEXT_FLOOR
  var surf = _asColor(surface, "#000000")
  var list = Array.isArray(colors) ? colors : []
  var best = null
  var bestSat = -1
  for (var i = 0; i < list.length; i++) {
    var c = _parseInto(list[i])
    if (!c) continue
    c = composite(c, surf)
    if (contrast(c, surf) < floor) continue
    var sat = _saturation(c)
    if (sat > bestSat) {
      best = c
      bestSat = sat
    }
  }
  if (best) return toHex(best)
  return toHex(ensureContrast(fallback || "#7e9cd8", [surf], floor))
}

function _role(obj, names, fallback) {
  for (var i = 0; i < names.length; i++) {
    var k = names[i]
    if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== "") return obj[k]
  }
  return fallback
}

// Build one semantic palette. input roles are composited over base.background;
// missing roles come from base, never from another surface family.
function buildPalette(input, base, opts) {
  var o = opts || {}
  var src = input || {}
  var b = base || DEFAULT_SOURCE.base
  var baseBg = parseColor(_role(b, ["background"], "#000000"), "#000000")
  baseBg.a = 1
  var preferredBg = o.background !== undefined ? o.background : _role(src, ["background"], baseBg)
  var surface = composite(parseColor(preferredBg, baseBg), baseBg)

  var preferredText = parseColor(_role(src, ["text", "foreground"], _role(b, ["foreground"], "#ffffff")), "#ffffff")
  var preferredAccent = parseColor(_role(src, ["accent"], _role(b, ["accent"], preferredText)), preferredText)
  var preferredUrgent = parseColor(_role(src, ["urgent"], _role(b, ["urgent"], preferredAccent)), preferredAccent)
  var preferredWarning = parseColor(_role(src, ["warning"], _role(b, ["warning"], preferredAccent)), preferredAccent)
  var preferredMuted = parseColor(_role(src, ["muted"], _role(b, ["muted"], preferredText)), preferredText)
  preferredText = composite(preferredText, surface)
  preferredAccent = composite(preferredAccent, surface)
  preferredUrgent = composite(preferredUrgent, surface)
  preferredWarning = composite(preferredWarning, surface)
  preferredMuted = composite(preferredMuted, surface)

  if (o.black === true) surface = { r: 0, g: 0, b: 0, a: 1 }

  var contrastDir = luminance(surface) < 0.5 ? { r: 1, g: 1, b: 1, a: 1 } : { r: 0, g: 0, b: 0, a: 1 }
  var hover = _toward(surface, contrastDir, 0.08)
  var pressed = _toward(surface, contrastDir, 0.14)
  var selected = _toward(surface, preferredAccent, 0.22)
  var surfaces = [surface, hover, pressed, selected]

  var text = ensureContrast(preferredText, surfaces, TEXT_FLOOR)
  var muted = ensureContrast(preferredMuted, surfaces, TEXT_FLOOR)
  var textDisabled = ensureContrast(preferredMuted, surfaces, NON_TEXT_FLOOR)
  var accent = ensureContrast(preferredAccent, surfaces, TEXT_FLOOR)
  var accentInk = _bestInk(accent)
  var accentDir = luminance(accentInk) > 0.5 ? { r: 0, g: 0, b: 0, a: 1 } : { r: 1, g: 1, b: 1, a: 1 }
  var accentHover = _toward(accent, accentDir, 0.12)
  var accentPressed = _toward(accent, accentDir, 0.22)
  var accentText = ensureContrast(accentInk, [accent, accentHover, accentPressed], TEXT_FLOOR)
  var urgent = ensureContrast(preferredUrgent, surfaces, TEXT_FLOOR)
  var warning = ensureContrast(preferredWarning, surfaces, TEXT_FLOOR)
  var preferredBorder = parseColor(_role(src, ["border"], preferredMuted), preferredMuted)
  var border = ensureContrast(composite(preferredBorder, surface), surfaces, NON_TEXT_FLOOR)
  var divider = ensureContrast(mix(composite(preferredBorder, surface), surface, 0.45), surfaces, NON_TEXT_FLOOR)
  var focus = ensureContrast(preferredAccent, surfaces, NON_TEXT_FLOOR)
  var track = ensureContrast(preferredMuted, surfaces, NON_TEXT_FLOOR)
  var thumb = ensureContrast(preferredAccent, surfaces, NON_TEXT_FLOOR)
  var scrim = toHex(withAlpha(mix(surface, { r: 0, g: 0, b: 0 }, 0.55), 0.68))
  var shadow = toHex(withAlpha({ r: 0, g: 0, b: 0 }, 0.36))

  return {
    fontScale: o.fontScale || 1,
    surface: toHex(surface), text: toHex(text), muted: toHex(muted),
    textDisabled: toHex(textDisabled), accent: toHex(accent),
    accentHover: toHex(accentHover), accentPressed: toHex(accentPressed),
    accentText: toHex(accentText), border: toHex(border), divider: toHex(divider),
    hover: toHex(hover), pressed: toHex(pressed), selected: toHex(selected),
    focus: toHex(focus), track: toHex(track), thumb: toHex(thumb),
    scrim: scrim, shadow: shadow, urgent: toHex(urgent),
    urgentHsl: rgbToHsl(toHex(urgent)),
    warning: toHex(warning), positive: toHex(accent),
    urgentText: toHex(ensureContrast(_bestInk(urgent), [urgent], TEXT_FLOOR)),
    warningText: toHex(ensureContrast(_bestInk(warning), [warning], TEXT_FLOOR))
  }
}

function _family(source, key, base) {
  var s = source || {}
  var fam = s[key] && typeof s[key] === "object" ? s[key] : {}
  var merged = {}
  var keys = ["background", "text", "foreground", "accent", "urgent", "warning", "muted", "border", "countdown"]
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i]
    if (fam[k] !== undefined && fam[k] !== null) merged[k] = fam[k]
    else if (base[k] !== undefined && base[k] !== null) merged[k] = base[k]
  }
  return merged
}

// Build all semantic palettes from a live palette source.
function build(source) {
  var s = source && typeof source === "object" ? source : DEFAULT_SOURCE
  var baseIn = s.base && typeof s.base === "object" ? s.base : s
  var base = {
    background: _role(baseIn, ["background"], "#000000"),
    foreground: _role(baseIn, ["foreground", "text"], "#ffffff"),
    accent: _role(baseIn, ["accent"], "#7e9cd8"),
    urgent: _role(baseIn, ["urgent"], "#e46876"),
    warning: _role(baseIn, ["warning"], "#e6c384"),
    muted: _role(baseIn, ["muted"], "#a6a182"),
    border: _role(baseIn, ["border"], "#54546d")
  }
  var fontIn = s.font && typeof s.font === "object" ? s.font : {}
  var baseSize = Number(fontIn.baseSize)
  if (!isFinite(baseSize) || baseSize <= 0) baseSize = 12
  var fontScale = _clamp(baseSize / 12, 0.5, 2.5)
  var opts = { fontScale: fontScale }
  return {
    bar: buildPalette(_family(s, "bar", base), base, opts),
    notifications: buildPalette(_family(s, "notifications", base), base, opts),
    popups: buildPalette(_family(s, "popups", base), base, opts),
    notch: buildPalette({ background: "#000000", text: base.foreground, accent: base.accent, urgent: base.urgent, warning: base.warning, muted: base.muted }, base, { black: true, fontScale: fontScale })
  }
}

function defaultSource() {
  return DEFAULT_SOURCE
}

if (typeof module !== "undefined") module.exports = {
  TEXT_FLOOR: TEXT_FLOOR, NON_TEXT_FLOOR: NON_TEXT_FLOOR,
  parseColor: parseColor, composite: composite, mix: mix, withAlpha: withAlpha,
  toHex: toHex, rgbToHsl: rgbToHsl, luminance: luminance, contrast: contrast,
  ensureContrast: ensureContrast, pickTint: pickTint,
  buildPalette: buildPalette, build: build, defaultSource: defaultSource
}

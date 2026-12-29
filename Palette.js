// Dominant colors from raw pixels, for the Island's artwork tint. ES5, no Qt
// types. ArtTint.qml reads a small canvas and hands the RGBA bytes here; the
// result feeds Tint.pick(). Quickshell's ColorQuantizer reads only local
// files, so it could not tint remote or data: art.

var LEVELS = 4          // buckets per channel (the top 2 bits)
var MIN_SHARE = 0.02    // a bucket under 2% of the opaque pixels is noise
var MAX_COLORS = 6

// data: RGBA bytes (array or Uint8ClampedArray). Returns [{r, g, b}] in 0..1,
// most common first; the mean of each bucket's pixels.
function dominant(data, opts) {
  var max = opts && opts.max > 0 ? Math.floor(opts.max) : MAX_COLORS
  if (!data || typeof data.length !== "number") return []
  var buckets = {}
  var total = 0
  for (var i = 0; i + 3 < data.length; i += 4) {
    if (!(data[i + 3] >= 128)) continue
    var r = data[i] | 0, g = data[i + 1] | 0, b = data[i + 2] | 0
    var key = ((r >> 6) * LEVELS + (g >> 6)) * LEVELS + (b >> 6)
    var e = buckets[key]
    if (!e) e = buckets[key] = { n: 0, r: 0, g: 0, b: 0 }
    e.n++
    e.r += r
    e.g += g
    e.b += b
    total++
  }
  var list = []
  for (var k in buckets) if (buckets[k].n / total >= MIN_SHARE) list.push(buckets[k])
  list.sort(function (x, y) { return y.n - x.n })
  var out = []
  for (var j = 0; j < list.length && j < max; j++) {
    out.push({ r: list[j].r / list[j].n / 255, g: list[j].g / list[j].n / 255, b: list[j].b / list[j].n / 255 })
  }
  return out
}


function _hsl(c) {
  var r = Math.max(0, Math.min(1, Number(c.r) || 0))
  var g = Math.max(0, Math.min(1, Number(c.g) || 0))
  var b = Math.max(0, Math.min(1, Number(c.b) || 0))
  var max = Math.max(r, g, b), min = Math.min(r, g, b)
  var l = (max + min) / 2, h = 0, s = 0
  if (max !== min) {
    var d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h /= 6
  }
  return { h: h, s: s, l: l }
}

function _mix(a, b, t) {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t }
}

// DynamicNotch's artwork palette rules: average the artwork's dominant
// colours, neutralize low-saturation art, otherwise lift saturation and
// brightness. Returns HSL stops for a highlight-to-base horizontal gradient.
function equalizer(colors) {
  var list = Array.isArray(colors) ? colors : []
  var base, highlight, dark = false
  if (list.length === 0) {
    base = { h: 0, s: 0, l: 0.36, a: 0.72 }
    highlight = { h: 0, s: 0, l: 0.55, a: 0.9 }
  } else {
    var avg = { r: 0, g: 0, b: 0 }, lum = 0
    for (var i = 0; i < list.length; i++) {
      avg.r += Number(list[i].r) || 0; avg.g += Number(list[i].g) || 0; avg.b += Number(list[i].b) || 0
      lum += 0.2126 * (Number(list[i].r) || 0) + 0.7152 * (Number(list[i].g) || 0) + 0.0722 * (Number(list[i].b) || 0)
    }
    avg.r /= list.length; avg.g /= list.length; avg.b /= list.length; lum /= list.length
    dark = lum < 0.34
    var hsl = _hsl(avg), h = hsl.h, s, l
    if (hsl.s < 0.08) {
      var neutralL = Math.max(0.7, Math.min(0.92, hsl.l * 0.75 + 0.65))
      base = { h: h, s: 0, l: neutralL - 0.24, a: 0.72 }
      highlight = { h: h, s: 0, l: neutralL, a: 0.95 }
    } else {
      s = Math.max(0.42, Math.min(0.92, hsl.s * 1.12))
      l = Math.max(0.58, Math.min(0.94, hsl.l * 1.04))
      base = { h: h, s: s, l: Math.max(0.32, l - 0.22), a: 0.88 }
      highlight = { h: h, s: Math.max(0.22, s * 0.74), l: Math.min(1, l + 0.12), a: 0.98 }
    }
  }
  return { base: base, highlight: highlight, dark: dark, avg: list.length ? { r: avg.r, g: avg.g, b: avg.b } : { r: 0.2, g: 0.2, b: 0.2 } }
}

if (typeof module !== "undefined") module.exports = { dominant: dominant, equalizer: equalizer, MIN_SHARE: MIN_SHARE, MAX_COLORS: MAX_COLORS }

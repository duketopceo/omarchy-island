// Reads Omarchy's watched shell.json bar settings and derives the effective
// top-bar footprint. Pure ES5, no Qt types.
//
// shell.json shape we rely on: { bar: { position: "top", background: "opaque" } }
// style: { sizeHorizontal: <base px>, notchHeight: <calibrated px or 0> }

function _num(v) {
  var n = Number(v)
  return isFinite(n) ? n : 0
}

function _read(text) {
  if (typeof text !== "string" || text.replace(/\s+/g, "") === "") return {}
  try {
    var o = JSON.parse(text)
    return o && typeof o === "object" && !Array.isArray(o) ? o : {}
  } catch (e) {
    return {}
  }
}

// Top-level bar position and background look. Defaults: top, none.
function parse(text) {
  var root = _read(text)
  var bar = root.bar && typeof root.bar === "object" && !Array.isArray(root.bar) ? root.bar : {}
  var position = typeof bar.position === "string" && bar.position !== "" ? bar.position.toLowerCase() : "top"
  var background = typeof bar.background === "string" && bar.background !== "" ? bar.background.toLowerCase() : "none"
  return { position: position, background: background }
}

// Omarchy's BarModel.notchFloor: only a top bar with a matched cutout gets a
// floor, from calibrated notchHeight when positive, else the logical cutout.
function notchFloor(parsed, style, cutoutHeight, hasCutout) {
  var p = parsed || {}
  var s = style || {}
  if (p.position !== "top" || hasCutout !== true) return 0
  var calibrated = _num(s.notchHeight)
  if (calibrated > 0) return calibrated
  return Math.max(0, _num(cutoutHeight))
}

// Effective top-bar thickness = max(configured base size, applicable floor).
// sizeHorizontal is the configured base, never the already-expanded result.
function thickness(parsed, style, cutoutHeight, hasCutout) {
  var s = style || {}
  var base = Math.max(0, _num(s.sizeHorizontal))
  var floor = notchFloor(parsed, style, cutoutHeight, hasCutout)
  return Math.max(base, floor)
}

// Full options object for Geom.compute. Island always paints an opaque bar
// composite; glassy/clear looks do not acquire a blur or transparency claim.
function options(text, style, cutoutHeight, hasCutout) {
  var parsed = parse(text)
  var s = style || {}
  var bg = parsed.background
  return {
    position: parsed.position,
    background: bg,
    barAtTop: parsed.position === "top",
    barThickness: thickness(parsed, s, cutoutHeight, hasCutout),
    notchFloor: notchFloor(parsed, s, cutoutHeight, hasCutout),
    opaqueComposite: true,
    glass: bg === "glassy" || bg === "clear",
    blur: false
  }
}

if (typeof module !== "undefined") module.exports = {
  parse: parse, notchFloor: notchFloor, thickness: thickness, options: options
}

// Parse PipeWire/PulseAudio sink metadata for Island's output picker. Pure ES5.
// input is `pactl -f json list sinks`. Sinks whose only port is not available
// (for example an unplugged MacBook headphone jack) are omitted so the picker
// only offers outputs that can actually become the default.

function _cp(code) {
  var c = code - 0x10000
  return String.fromCharCode(0xD800 + (c >> 10), 0xDC00 + (c & 0x3FF))
}

// Nerd Font code points. Icons.js draws the matching 24-unit stroke paths.
var GLYPHS = {
  speakers: _cp(0xF057E),
  volumeOff: _cp(0xF0581),
  headphones: _cp(0xF02CB),
  headset: _cp(0xF02CE),
  bluetooth: _cp(0xF00AF),
  display: _cp(0xF0379),
  usb: _cp(0xF0553),
  line: _cp(0xF057E)
}

var ICON_NAMES = {
  speakers: "volume",
  line: "volume",
  headphones: "headphones",
  headset: "headset",
  bluetooth: "bluetooth",
  display: "display",
  usb: "usb"
}

function _lower(v) {
  return String(v === null || v === undefined ? "" : v).toLowerCase()
}

function _portText(meta) {
  var active = _lower(meta.activePort)
  var ports = Array.isArray(meta.ports) ? meta.ports : []
  var parts = active === "" ? [] : [active]
  for (var i = 0; i < ports.length; i++) {
    var port = ports[i]
    if (!port) continue
    var name = _lower(port.name)
    var desc = _lower(port.description)
    var type = _lower(port.type)
    if (active !== "") {
      if (name === active || desc === active) parts.push(type)
    } else if (String(port.availability || "unknown") !== "not available") {
      parts.push(name, desc, type)
    }
  }
  return parts.join(" ")
}

// Best-effort active output category from sink name plus live device metadata.
// The payload's audioSink is a name only; PipeWire's device.icon_name and active
// ALSA port tell the difference between speakers, headphones, and headsets.
function outputKind(name, meta) {
  var m = meta || {}
  var icon = _lower(m.icon)
  var sink = _lower(name)
  var text = sink + " " + _lower(m.label) + " " + _lower(m.profile) + " " +
    _lower(m.nick) + " " + _lower(m.formFactor)
  var port = _portText(m)
  if (/headphone|earphone|earbud/.test(port)) return "headphones"
  if (/headset|handsfree|hands-free/.test(port)) return "headset"
  if (/hdmi|displayport|display|tv/.test(port)) return "display"
  if (icon === "audio-headphones") return "headphones"
  if (icon === "audio-headset" || icon === "audio-handset") return "headset"
  if (icon === "audio-speakers" || icon === "audio-handsfree") return "speakers"
  if (/headset|handsfree|hands-free/.test(text)) return "headset"
  if (/headphone|earphone|earbud/.test(text)) return "headphones"
  if (/hdmi|displayport|display|monitor|tv/.test(text)) return "display"
  if (/bluez_output|bluetooth/.test(text)) return "bluetooth"
  if (/line[ _-]?out|lineout/.test(text)) return "line"
  if (/usb/.test(text)) return "usb"
  if (/speaker|convolver|audio_effect|built-?in|internal/.test(text)) return "speakers"
  return "speakers"
}

function outputIcon(kind) {
  var k = String(kind || "speakers")
  if (!GLYPHS[k] || k === "volumeOff") k = "speakers"
  return { kind: k, iconName: ICON_NAMES[k] || "volume", glyph: GLYPHS[k] }
}

function isAvailable(sink) {
  var ports = sink && Array.isArray(sink.ports) ? sink.ports : []
  if (ports.length === 0) return true
  for (var i = 0; i < ports.length; i++) {
    if (String(ports[i].availability || "unknown") !== "not available") return true
  }
  return false
}

function parseSinks(text, defaultName) {
  var items
  try { items = JSON.parse(String(text || "[]")) } catch (e) { return [] }
  if (!Array.isArray(items)) return []
  var out = []
  for (var i = 0; i < items.length; i++) {
    var s = items[i]
    if (!s || !s.name || !isAvailable(s)) continue
    var props = s.properties || {}
    var name = String(s.name)
    var label = String(s.description || s.name)
    var icon = String(props["device.icon_name"] || "audio-speakers")
    out.push({
      name: name,
      label: label,
      icon: icon,
      outputKind: outputKind(name, {
        icon: icon,
        label: label,
        activePort: s.active_port,
        ports: s.ports
      }),
      current: name === String(defaultName || ""),
      effect: /(audio_effect|convolver|equalizer|easyeffects)/i.test(name)
    })
  }
  return out
}

function nextSink(sinks) {
  var list = Array.isArray(sinks) ? sinks : []
  if (list.length <= 1) return ""
  var idx = 0
  for (var i = 0; i < list.length; i++) if (list[i].current) idx = i
  return String(list[(idx + 1) % list.length].name || "")
}

if (typeof module !== "undefined") module.exports = {
  GLYPHS: GLYPHS, outputKind: outputKind, outputIcon: outputIcon,
  parseSinks: parseSinks, nextSink: nextSink, isAvailable: isAvailable
}

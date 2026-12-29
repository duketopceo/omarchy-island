// Parse PipeWire/PulseAudio sink metadata for Island's output picker. Pure ES5.
// input is `pactl -f json list sinks`. Sinks whose only port is not available
// (for example an unplugged MacBook headphone jack) are omitted so the picker
// only offers outputs that can actually become the default.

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
    out.push({
      name: String(s.name),
      label: String(s.description || s.name),
      icon: String(props["device.icon_name"] || "audio-speakers"),
      current: String(s.name) === String(defaultName || ""),
      effect: /(audio_effect|convolver|equalizer|easyeffects)/i.test(String(s.name))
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

if (typeof module !== "undefined") module.exports = { parseSinks: parseSinks, nextSink: nextSink, isAvailable: isAvailable }

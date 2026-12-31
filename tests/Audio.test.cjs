const test = require("node:test")
const assert = require("node:assert/strict")
const Audio = require("../Audio.js")
const Icons = require("../Icons.js")

const FIXTURE = JSON.stringify([
  {
    name: "alsa_output.platform-sound.HiFi__Headphones__sink",
    description: "MacBook Headphones",
    properties: { "device.icon_name": "audio-headphones" },
    ports: [{ name: "[Out] Headphones", availability: "not available" }]
  },
  {
    name: "audio_effect.j316-convolver",
    description: "MacBook Speakers",
    properties: { "device.icon_name": "audio-speakers" },
    ports: []
  },
  {
    name: "bluez_output.AA_BB_CC_DD_EE_FF.1",
    description: "AirPods Pro",
    properties: { "device.icon_name": "audio-headset" },
    ports: [{ name: "speaker", availability: "available" }]
  }
])

test("parseSinks omits an unplugged headphone sink", () => {
  const sinks = Audio.parseSinks(FIXTURE, "audio_effect.j316-convolver")
  assert.deepEqual(sinks.map(s => s.label), ["MacBook Speakers", "AirPods Pro"])
})

test("parseSinks marks the current sink and preserves icon and effect", () => {
  const [speakers, bluetooth] = Audio.parseSinks(FIXTURE, "audio_effect.j316-convolver")
  assert.equal(speakers.current, true)
  assert.equal(speakers.effect, true)
  assert.equal(speakers.icon, "audio-speakers")
  assert.equal(bluetooth.current, false)
  assert.equal(bluetooth.effect, false)
  assert.equal(bluetooth.icon, "audio-headset")
})

test("parseSinks includes ports with unknown availability", () => {
  const raw = [{ name: "usb", description: "USB DAC", ports: [{ availability: "unknown" }] }]
  assert.equal(Audio.parseSinks(JSON.stringify(raw), "usb").length, 1)
})

test("parseSinks rejects malformed data", () => {
  assert.deepEqual(Audio.parseSinks("not json", ""), [])
  assert.deepEqual(Audio.parseSinks(JSON.stringify({ name: "x" }), ""), [])
})

test("nextSink cycles only through available outputs", () => {
  const sinks = Audio.parseSinks(FIXTURE, "audio_effect.j316-convolver")
  assert.equal(Audio.nextSink(sinks), "bluez_output.AA_BB_CC_DD_EE_FF.1")
  assert.equal(Audio.nextSink([{ name: "only", current: true }]), "")
})


test("parseSinks classifies speakers, headsets and headphones from metadata", () => {
  const sinks = Audio.parseSinks(FIXTURE, "audio_effect.j316-convolver")
  assert.deepEqual(sinks.map(s => s.outputKind), ["speakers", "headset"])
  const wired = JSON.stringify([{
    name: "alsa_output.platform-sound.HiFi__Headphones__sink",
    description: "MacBook Headphones",
    properties: { "device.icon_name": "audio-headphones" },
    ports: [{ name: "[Out] Headphones", availability: "available" }]
  }])
  assert.equal(Audio.parseSinks(wired, "")[0].outputKind, "headphones")
})

test("outputKind prefers active port and device metadata over generic names", () => {
  assert.equal(Audio.outputKind("audio_effect.j316-convolver", {
    icon: "audio-speakers", label: "MacBook Speakers", profile: "Speakers"
  }), "speakers")
  assert.equal(Audio.outputKind("alsa_output.generic", {
    icon: "audio-card", activePort: "[Out] Headphones",
    ports: [{ name: "[Out] Headphones", type: "Headphones", availability: "available" }]
  }), "headphones")
  assert.equal(Audio.outputKind("alsa_output.generic", {
    activePort: "[Out] Headset", ports: [{ name: "[Out] Headset", type: "Headset" }]
  }), "headset")
  assert.equal(Audio.outputKind("bluez_output.12_34", { label: "WH-1000XM5" }), "bluetooth")
  assert.equal(Audio.outputKind("alsa_output.pci.hdmi", {}), "display")
  assert.equal(Audio.outputKind("alsa_output.usb-dac", { label: "USB DAC" }), "usb")
  assert.equal(Audio.outputKind("alsa_output.line", { label: "Line Out" }), "line")
  assert.equal(Audio.outputKind("Unknown Sink", { formFactor: "speaker" }), "speakers")
  assert.equal(Audio.outputKind("alsa_output.generic", { profile: "Headphones" }), "headphones")
  assert.equal(Audio.outputKind("alsa_output.generic", { nick: "USB Headset" }), "headset")
})

test("outputIcon maps each output kind to a distinct drawn glyph", () => {
  const kinds = ["speakers", "headphones", "headset", "bluetooth", "display", "usb"]
  const glyphs = new Set()
  for (const kind of kinds) {
    const icon = Audio.outputIcon(kind)
    assert.equal(icon.kind, kind)
    assert.ok(icon.glyph.length > 0)
    assert.ok(Icons.lookup(icon.glyph), "missing drawn icon for " + kind)
    glyphs.add(icon.glyph)
  }
  assert.equal(glyphs.size, kinds.length)
  assert.equal(Audio.outputIcon("line").glyph, Audio.outputIcon("speakers").glyph)
  assert.equal(Audio.outputIcon("nonsense").kind, "speakers")
})

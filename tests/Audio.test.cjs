const test = require("node:test")
const assert = require("node:assert/strict")
const Audio = require("../Audio.js")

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

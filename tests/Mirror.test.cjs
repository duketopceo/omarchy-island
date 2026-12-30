const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Camera = require("../Camera.js")
const Layout = require("../Layout.js")

const INPUTS = [
  { id: "/dev/video0" },
  { id: "/dev/video10" }
]

test("parseDeviceList reads helper lines and keeps exact ids with duplicate descriptions", () => {
  const text = [
    "/dev/video0  FaceTime HD Camera (platform:384000000.isp):",
    "",
    "/dev/video10  FaceTime HD Camera (platform:v4l2loopback-010):",
    "/dev/video0  FaceTime HD Camera (platform:384000000.isp):"
  ].join("\n")
  const parsed = Camera.parseDeviceList(text)
  assert.equal(parsed.malformed, 0)
  assert.deepEqual(parsed.devices, [
    { id: "/dev/video0", name: "FaceTime HD Camera (platform:384000000.isp):" },
    { id: "/dev/video10", name: "FaceTime HD Camera (platform:v4l2loopback-010):" }
  ])
})

test("parseDeviceList counts unreadable lines and rejects malformed ids", () => {
  const parsed = Camera.parseDeviceList("noise\n/dev/video12\n/dev/video9  \n/dev/video1  Cam\n")
  assert.equal(parsed.malformed, 3)
  assert.deepEqual(parsed.devices, [{ id: "/dev/video1", name: "Cam" }])
  assert.deepEqual(Camera.parseDeviceList(null), { devices: [], malformed: 0 })
})

test("resolveDevice maps by exact id, never by description or partial id", () => {
  const parsed = Camera.parseDeviceList(
    "/dev/video0  FaceTime HD Camera\n/dev/video10  FaceTime HD Camera\n"
  )
  const chosen = Camera.resolveDevice(parsed.devices, INPUTS, "/dev/video10")
  assert.equal(chosen.ok, true)
  assert.equal(chosen.deviceId, "/dev/video10")
  assert.equal(chosen.inputId, "/dev/video10")
  assert.equal(chosen.input, INPUTS[1])
  assert.equal(chosen.name, "FaceTime HD Camera")

  const fallback = Camera.resolveDevice(parsed.devices, INPUTS, "/dev/video99")
  assert.equal(fallback.ok, true)
  assert.equal(fallback.deviceId, "/dev/video0")
  assert.equal(fallback.input, INPUTS[0])

  const descriptionOnly = Camera.resolveDevice(parsed.devices, [], "/dev/video0")
  assert.equal(descriptionOnly.ok, false)
  assert.equal(descriptionOnly.reason, "no-matching-input")
  assert.equal(descriptionOnly.input, null)

  const partial = Camera.resolveDevice(
    Camera.parseDeviceList("/dev/video1  FaceTime HD Camera\n").devices,
    [{ id: "/dev/video10", description: "FaceTime HD Camera" }],
    "/dev/video10"
  )
  assert.equal(partial.ok, false)
  assert.equal(partial.input, null)
})

test("entryPlan releases and reports unavailable for an empty device list", () => {
  const plan = Camera.entryPlan({
    active: true,
    visible: true,
    fullscreen: false,
    listText: "",
    inputs: INPUTS
  })
  assert.equal(plan.action, "release")
  assert.equal(plan.phase, "unavailable")
  assert.equal(plan.title, "Camera unavailable")
  assert.match(plan.hint, /No camera/)
  assert.equal(plan.input, undefined)
  assert.equal(plan.autoRetry, false)
})

test("entryPlan refuses capture when the listed device has no exact QtMultimedia input", () => {
  const plan = Camera.entryPlan({
    active: true,
    visible: true,
    fullscreen: false,
    listText: "/dev/video99  Missing Camera\n",
    inputs: INPUTS,
    defaultId: "/dev/video0"
  })
  assert.equal(plan.action, "release")
  assert.equal(plan.phase, "unavailable")
  assert.equal(plan.deviceId, "/dev/video99")
  assert.match(plan.hint, /\/dev\/video99 is listed but not available/)
  assert.equal(plan.input, undefined)
})

test("entryPlan reports helper failures and preserves stderr text", () => {
  const failed = Camera.entryPlan({
    active: true,
    listFailed: true,
    listExit: 127,
    listError: "omarchy-capture-webcam-list: command not found",
    inputs: INPUTS
  })
  assert.equal(failed.action, "release")
  assert.equal(failed.phase, "unavailable")
  assert.equal(failed.hint, "omarchy-capture-webcam-list: command not found")
  assert.equal(failed.autoRetry, false)

  const timedOut = Camera.entryPlan({ active: true, listFailed: true, listTimedOut: true, inputs: INPUTS })
  assert.equal(timedOut.phase, "unavailable")
  assert.equal(timedOut.hint, "Camera listing timed out.")

  const exitOnly = Camera.entryPlan({ active: true, listFailed: true, listExit: 2, inputs: INPUTS })
  assert.equal(exitOnly.hint, "Could not list cameras (exit 2).")
})

test("entryPlan returns a real capture input only after exact mapping", () => {
  const plan = Camera.entryPlan({
    active: true,
    visible: true,
    fullscreen: false,
    listText: "/dev/video0  FaceTime HD Camera\n/dev/video10  FaceTime HD Camera\n",
    inputs: INPUTS,
    defaultId: "/dev/video10"
  })
  assert.equal(plan.action, "capture")
  assert.equal(plan.phase, "starting")
  assert.equal(plan.deviceId, "/dev/video10")
  assert.equal(plan.inputId, "/dev/video10")
  assert.equal(plan.input, INPUTS[1])
  assert.equal(plan.autoRetry, false)
})

test("shouldRun requires explicit active entry, visibility, and no fullscreen", () => {
  assert.equal(Camera.shouldRun({ active: true, visible: true, fullscreen: false }), true)
  assert.equal(Camera.shouldRun({ active: false, visible: true, fullscreen: false }), false)
  assert.equal(Camera.shouldRun({ active: true, visible: false, fullscreen: false }), false)
  assert.equal(Camera.shouldRun({ active: true, visible: true, fullscreen: true }), false)

  const inactive = Camera.entryPlan({ active: false, visible: true, fullscreen: false })
  assert.equal(inactive.action, "release")
  assert.equal(inactive.phase, "off")

  const hidden = Camera.entryPlan({ active: true, visible: false, fullscreen: false })
  assert.equal(hidden.action, "release")
  assert.equal(hidden.phase, "off")

  const fullscreen = Camera.entryPlan({ active: true, visible: true, fullscreen: true })
  assert.equal(fullscreen.action, "release")
  assert.equal(fullscreen.phase, "paused")
})

test("removal stops capture for the removed id and keeps the id in the message", () => {
  const removed = Camera.inputsPlan("/dev/video0", [{ id: "/dev/video10" }])
  assert.equal(removed.action, "release")
  assert.equal(removed.phase, "unavailable")
  assert.equal(removed.hint, "Camera /dev/video0 is no longer connected.")
  assert.equal(removed.deviceId, "/dev/video0")
  assert.equal(removed.autoRetry, false)

  const stillThere = Camera.inputsPlan("/dev/video0", INPUTS)
  assert.equal(stillThere.action, "keep")
  assert.equal(Camera.inputsPlan("", INPUTS).action, "keep")
  assert.equal(Camera.removalPlan("/dev/video10").hint, "Camera /dev/video10 is no longer connected.")
})

test("error plans classify busy, permission, and generic failures using real messages", () => {
  const busy = Camera.errorPlan("Device /dev/video0 is busy")
  assert.equal(busy.action, "release")
  assert.equal(busy.phase, "busy")
  assert.equal(busy.title, "Camera is busy")
  assert.equal(busy.hint, "Device /dev/video0 is busy")
  assert.equal(busy.autoRetry, false)
  assert.equal(Camera.classifyError("Resource busy"), "busy")
  assert.equal(Camera.classifyError("Device already in use"), "busy")

  const permission = Camera.errorPlan("Permission denied opening camera")
  assert.equal(permission.action, "release")
  assert.equal(permission.phase, "permission")
  assert.equal(permission.title, "Camera access denied")
  assert.equal(permission.hint, "Permission denied opening camera")
  assert.equal(Camera.classifyError("Not authorized"), "permission")
  assert.equal(Camera.classifyError("Access denied"), "permission")

  const generic = Camera.errorPlan("Could not start capture")
  assert.equal(generic.action, "release")
  assert.equal(generic.phase, "error")
  assert.equal(generic.title, "Camera error")
  assert.equal(generic.hint, "Could not start capture")

  const empty = Camera.errorPlan("")
  assert.equal(empty.phase, "error")
  assert.equal(empty.hint, "The camera reported an error.")
})

test("noFramesPlan reports a busy camera without scheduling a retry", () => {
  const plan = Camera.noFramesPlan("/dev/video0")
  assert.equal(plan.action, "release")
  assert.equal(plan.phase, "busy")
  assert.equal(plan.title, "Camera is busy")
  assert.match(plan.hint, /\/dev\/video0/)
  assert.match(plan.hint, /No video frames arrived/)
  assert.equal(plan.autoRetry, false)
})

test("mirror toggle is display-only and never changes capture input", () => {
  const pageQml = fs.readFileSync(path.join(__dirname, "..", "MirrorPage.qml"), "utf8")
  const srcQml = fs.readFileSync(path.join(__dirname, "..", "CameraSource.qml"), "utf8")
  assert.match(pageQml, /property alias mirror: src\.mirror/)
  assert.match(pageQml, /onClicked: page\.mirror = !page\.mirror/)
  assert.doesNotMatch(pageQml, /cameraDevice|CaptureSession|videoSink/)
  assert.match(srcQml, /mirrored: src\.mirror/)
  assert.doesNotMatch(srcQml, /onMirrorChanged/)
})

test("liveStatus reports the device and measured frame size", () => {
  const status = Camera.liveStatus("FaceTime HD Camera", "/dev/video0", 1760, 1328)
  assert.equal(status.title, "FaceTime HD Camera")
  assert.equal(status.hint, "/dev/video0 \u00b7 1760 \u00d7 1328")
  assert.equal(Camera.liveStatus("", "/dev/video10", 0, 0).title, "/dev/video10")
  assert.equal(Camera.liveStatus("", "/dev/video10", 0, 0).hint, "/dev/video10")
})

test("mirror page fits the utility page area and starts inactive", () => {
  const qml = fs.readFileSync(path.join(__dirname, "..", "MirrorPage.qml"), "utf8")
  assert.match(qml, /property bool active: false/)
  assert.match(qml, /property bool fullscreen: false/)
  assert.match(qml, /signal closeRequested\(\)/)
  assert.match(qml, /function count\(\)/)
  assert.match(qml, /function heightFor\(/)
  assert.match(qml, /property alias mirror: src\.mirror/)
  const contentHeight = 28 + 8 + 272 + 8 + 20
  assert.equal(contentHeight, 336)
  assert.ok(contentHeight <= 420 - Layout.utility.headerH - Layout.utility.bottomPad)
  assert.doesNotMatch(qml, /imageCapture|recorder|grabToImage/)
})

test("camera source uses argv process, dynamic objects, and display-only mirroring", () => {
  const qml = fs.readFileSync(path.join(__dirname, "..", "CameraSource.qml"), "utf8")
  assert.match(qml, /command: \["omarchy-capture-webcam-list"\]/)
  assert.doesNotMatch(qml, /bash|sh -c|omarchy-capture-webcam-list --/)
  assert.match(qml, /videoComponent\.createObject/)
  assert.match(qml, /cameraComponent\.createObject/)
  assert.match(qml, /sessionComponent\.createObject/)
  assert.match(qml, /session\.destroy\(\)/)
  assert.match(qml, /cam\.destroy\(\)/)
  assert.match(qml, /output\.destroy\(\)/)
  assert.match(qml, /mirrored: src\.mirror/)
  assert.match(qml, /videoFrameChanged\.connect/)
  assert.match(qml, /videoSizeChanged\.connect/)
  assert.doesNotMatch(qml, /grabToImage|imageCapture|recorder/)
  assert.doesNotMatch(qml, /onMirrorChanged/)
})

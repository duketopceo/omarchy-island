// Pure camera enumeration, device mapping, and lifecycle rules for the mirror
// page. ES5, no Qt types; QML imports it and node tests require() it.

var PHASES = {
  off: "off",
  enumerating: "enumerating",
  starting: "starting",
  live: "live",
  paused: "paused",
  unavailable: "unavailable",
  busy: "busy",
  permission: "permission",
  error: "error"
}

var VIDEO_ID = /^\/dev\/video[0-9]+$/

function trim(value) {
  if (value === null || value === undefined) {
    return ""
  }
  return String(value).replace(/^\s+|\s+$/g, "")
}

function isVideoId(value) {
  return typeof value === "string" && VIDEO_ID.test(value)
}

function statusPlan(action, phase, title, hint, deviceId, deviceName, inputId) {
  return {
    action: action,
    phase: phase,
    title: title,
    hint: hint,
    deviceId: deviceId || "",
    deviceName: deviceName || "",
    inputId: inputId || "",
    autoRetry: false
  }
}

function shouldRun(ctx) {
  var c = ctx || {}
  return c.active === true && c.visible !== false && c.fullscreen !== true
}

function parseDeviceList(text) {
  var lines = String(text === null || text === undefined ? "" : text).split(/\r?\n/)
  var devices = []
  var seen = {}
  var malformed = 0
  for (var i = 0; i < lines.length; i++) {
    var line = trim(lines[i])
    if (line === "") {
      continue
    }
    var match = /^(\/dev\/video[0-9]+)\s+(.+)$/.exec(line)
    if (!match) {
      malformed++
      continue
    }
    var id = match[1]
    var name = trim(match[2])
    if (!isVideoId(id) || name === "") {
      malformed++
      continue
    }
    if (seen[id] === true) {
      continue
    }
    seen[id] = true
    devices.push({ id: id, name: name })
  }
  return { devices: devices, malformed: malformed }
}

function findExactInput(inputs, id) {
  if (!isVideoId(id) || !inputs) {
    return null
  }
  for (var i = 0; i < inputs.length; i++) {
    var input = inputs[i]
    if (!input || input.id === null || input.id === undefined) {
      continue
    }
    if (String(input.id) === id) {
      return input
    }
  }
  return null
}

function resolveDevice(devices, inputs, defaultId) {
  var listed = Array.isArray(devices) ? devices : []
  if (listed.length === 0) {
    return { ok: false, reason: "no-devices", device: null, input: null, deviceId: "", inputId: "", name: "", matched: 0 }
  }
  var matched = []
  for (var i = 0; i < listed.length; i++) {
    var device = listed[i]
    if (!device || !isVideoId(device.id)) {
      continue
    }
    var input = findExactInput(inputs, device.id)
    if (input) {
      matched.push({ device: device, input: input })
    }
  }
  if (matched.length === 0) {
    return {
      ok: false,
      reason: "no-matching-input",
      device: listed[0],
      input: null,
      deviceId: "",
      inputId: "",
      name: "",
      matched: 0
    }
  }
  var picked = matched[0]
  var wanted = defaultId === null || defaultId === undefined ? "" : String(defaultId)
  if (isVideoId(wanted)) {
    for (var j = 0; j < matched.length; j++) {
      if (matched[j].device.id === wanted) {
        picked = matched[j]
        break
      }
    }
  }
  return {
    ok: true,
    reason: "ok",
    device: picked.device,
    input: picked.input,
    deviceId: picked.device.id,
    inputId: picked.device.id,
    name: picked.device.name,
    matched: matched.length
  }
}

function entryPlan(ctx) {
  var c = ctx || {}
  if (c.active !== true) {
    return statusPlan("release", PHASES.off, "Camera off", "Camera preview starts when the camera page opens.")
  }
  if (c.fullscreen === true) {
    return statusPlan("release", PHASES.paused, "Camera paused", "Preview stops while Island is fullscreen.")
  }
  if (c.visible === false) {
    return statusPlan("release", PHASES.off, "Camera off", "Camera preview is hidden.")
  }
  if (c.listFailed === true) {
    var why = "Could not run omarchy-capture-webcam-list."
    if (c.listTimedOut === true) {
      why = "Camera listing timed out."
    } else if (trim(c.listError) !== "") {
      why = trim(c.listError)
    } else if (c.listExit) {
      why = "Could not list cameras (exit " + c.listExit + ")."
    }
    return statusPlan("release", PHASES.unavailable, "Camera unavailable", why)
  }
  var parsed = parseDeviceList(c.listText)
  if (parsed.devices.length === 0) {
    var emptyHint = parsed.malformed > 0
      ? "The camera list could not be read."
      : "No camera is available on this device."
    return statusPlan("release", PHASES.unavailable, "Camera unavailable", emptyHint)
  }
  var resolved = resolveDevice(parsed.devices, c.inputs, c.defaultId)
  if (!resolved.ok) {
    var first = parsed.devices[0]
    return statusPlan(
      "release",
      PHASES.unavailable,
      "Camera unavailable",
      first.id + " is listed but not available to the preview backend.",
      first.id,
      first.name,
      resolved.inputId
    )
  }
  var plan = statusPlan(
    "capture",
    PHASES.starting,
    "Starting camera",
    "Opening " + resolved.deviceId + ".",
    resolved.deviceId,
    resolved.name,
    resolved.inputId
  )
  plan.input = resolved.input
  return plan
}

function removalPlan(deviceId) {
  var id = trim(deviceId)
  var hint = id !== "" ? "Camera " + id + " is no longer connected." : "The camera is no longer connected."
  return statusPlan("release", PHASES.unavailable, "Camera unavailable", hint, id)
}

function inputsPlan(currentId, inputs) {
  var id = trim(currentId)
  if (!isVideoId(id)) {
    return { action: "keep", phase: "", title: "", hint: "", deviceId: "", deviceName: "", inputId: "", autoRetry: false }
  }
  if (findExactInput(inputs, id)) {
    return { action: "keep", phase: "", title: "", hint: "", deviceId: id, deviceName: "", inputId: id, autoRetry: false }
  }
  return removalPlan(id)
}

function classifyError(message) {
  var text = trim(message).toLowerCase()
  if (text === "") {
    return "error"
  }
  if (/busy|in use|in-use|already in use|being used|resource busy|exclusive/.test(text)) {
    return "busy"
  }
  if (/permission|access denied|not authorized|unauthori[sz]ed|denied|eacces|not permitted|forbidden|privacy/.test(text)) {
    return "permission"
  }
  return "error"
}

function errorPlan(message) {
  var raw = trim(message)
  var kind = classifyError(raw)
  if (kind === "busy") {
    var busyHint = raw !== "" ? raw : "Another application is using the camera."
    return statusPlan("release", PHASES.busy, "Camera is busy", busyHint)
  }
  if (kind === "permission") {
    var permissionHint = raw !== "" ? raw : "Camera access was denied for this session."
    return statusPlan("release", PHASES.permission, "Camera access denied", permissionHint)
  }
  var hint = raw !== "" ? raw : "The camera reported an error."
  return statusPlan("release", PHASES.error, "Camera error", hint)
}

function noFramesPlan(deviceId) {
  var id = trim(deviceId)
  var hint = id !== ""
    ? "No video frames arrived from " + id + ". Another application may be using it."
    : "No video frames arrived. Another application may be using the camera."
  return statusPlan("release", PHASES.busy, "Camera is busy", hint, id)
}

function liveStatus(deviceName, deviceId, width, height) {
  var name = trim(deviceName)
  var id = trim(deviceId)
  var title = name !== "" ? name : (id !== "" ? id : "Camera")
  var parts = []
  if (id !== "") {
    parts.push(id)
  }
  if (typeof width === "number" && typeof height === "number" && width > 0 && height > 0) {
    parts.push(width + " \u00d7 " + height)
  }
  return { title: title, hint: parts.join(" \u00b7 ") }
}

if (typeof module !== "undefined") {
  module.exports = {
    PHASES: PHASES,
    statusPlan: statusPlan,
    shouldRun: shouldRun,
    parseDeviceList: parseDeviceList,
    findExactInput: findExactInput,
    resolveDevice: resolveDevice,
    entryPlan: entryPlan,
    removalPlan: removalPlan,
    inputsPlan: inputsPlan,
    classifyError: classifyError,
    errorPlan: errorPlan,
    noFramesPlan: noFramesPlan,
    liveStatus: liveStatus
  }
}

import QtQuick 6.11
import Quickshell
import Quickshell.Io
import QtMultimedia
import "Camera.js" as CameraRules

// Owns the camera preview lifecycle. Capture objects are created only after an
// explicit page entry, an exact device-id mapping, and a successful device
// enumeration; they are destroyed on every stop so another app can open the
// device immediately. Frames are rendered only and never retained.
Scope {
  id: src

  property bool active: false
  property bool pageVisible: true
  property bool fullscreen: false
  property var videoParent: null
  property bool mirror: true

  readonly property bool shouldRun: CameraRules.shouldRun({
    active: src.active,
    visible: src.pageVisible,
    fullscreen: src.fullscreen
  })

  property string phase: "off"
  property string title: "Camera off"
  property string hint: "Camera preview starts when the camera page opens."
  property string deviceId: ""
  property string deviceName: ""
  property string selectedInputId: ""
  property int frameCount: 0
  property int videoWidth: 0
  property int videoHeight: 0
  property bool hasCapture: false

  property var captureSession: null
  property var captureCamera: null
  property var captureOutput: null

  property bool _enumActive: false
  property bool _enumPendingRestart: false
  property bool _releasing: false
  property string _enumText: ""
  property string _enumError: ""

  Component.onCompleted: {
    if (src.shouldRun) src.enter()
  }

  Component.onDestruction: {
    src._enumActive = false
    src._enumPendingRestart = false
    enumTimeout.stop()
    if (enumProc.running) enumProc.signal(9)
    src.releaseCapture()
  }

  onShouldRunChanged: {
    if (src.shouldRun) src.enter()
    else src.stop()
  }

  function enter() {
    if (!src.shouldRun) return
    if (enumProc.running) {
      src._enumPendingRestart = true
      return
    }
    src.startEnum()
  }

  function startEnum() {
    src.releaseCapture()
    src._enumActive = true
    src._enumPendingRestart = false
    src._enumText = ""
    src._enumError = ""
    src.phase = "enumerating"
    src.title = "Checking cameras"
    src.hint = "Looking for local capture devices."
    src.deviceId = ""
    src.deviceName = ""
    src.selectedInputId = ""
    enumTimeout.restart()
    enumProc.running = true
  }

  function cancelEnum() {
    src._enumActive = false
    src._enumPendingRestart = false
    enumTimeout.stop()
    if (enumProc.running) enumProc.signal(9)
  }

  function stop() {
    src.cancelEnum()
    src.releaseCapture()
    var plan = CameraRules.entryPlan({
      active: src.active,
      visible: src.pageVisible,
      fullscreen: src.fullscreen
    })
    src.setEntryPlan(plan)
  }

  function setEntryPlan(plan) {
    src.phase = plan.phase
    src.title = plan.title
    src.hint = plan.hint
    src.deviceId = plan.deviceId || ""
    src.deviceName = plan.deviceName || ""
    src.selectedInputId = plan.inputId || ""
    src.frameCount = 0
    src.videoWidth = 0
    src.videoHeight = 0
  }

  function enumExited(code) {
    if (!src._enumActive) {
      if (src._enumPendingRestart) {
        src._enumPendingRestart = false
        if (src.shouldRun) src.startEnum()
      }
      return
    }
    src._enumActive = false
    enumTimeout.stop()
    var ok = code === 0
    var plan = CameraRules.entryPlan({
      active: src.active,
      visible: src.pageVisible,
      fullscreen: src.fullscreen,
      listFailed: !ok,
      listExit: code,
      listError: src._enumError,
      listText: ok ? src._enumText : "",
      inputs: md.videoInputs,
      defaultId: md.defaultVideoInput ? String(md.defaultVideoInput.id) : ""
    })
    if (!ok) src._enumText = ""
    if (plan.action === "capture") src.startCapture(plan)
    else src.setEntryPlan(plan)
  }

  function failInternal(message) {
    src.releaseCapture()
    src.setCaptureStatus(CameraRules.statusPlan(
      "release",
      "error",
      "Camera error",
      message
    ))
  }

  function setCaptureStatus(plan) {
    src.phase = plan.phase
    src.title = plan.title
    src.hint = plan.hint
    if (plan.deviceId) src.deviceId = plan.deviceId
    if (plan.deviceName) src.deviceName = plan.deviceName
    src.selectedInputId = ""
  }

  function startCapture(plan) {
    src.releaseCapture()
    src.frameCount = 0
    src.videoWidth = 0
    src.videoHeight = 0
    src.deviceId = plan.deviceId || ""
    src.deviceName = plan.deviceName || ""
    src.selectedInputId = plan.inputId || ""
    src.phase = "starting"
    src.title = plan.title
    src.hint = plan.hint

    if (!src.videoParent) {
      src.failInternal("No preview surface is available.")
      return
    }
    var output = videoComponent.createObject(src.videoParent)
    if (!output) {
      src.failInternal("Could not create the video output.")
      return
    }
    src.captureOutput = output
    var sink = output.videoSink
    if (!sink) {
      src.releaseCapture()
      src.setCaptureStatus(CameraRules.statusPlan(
        "release",
        "error",
        "Camera error",
        "The video output did not expose a video sink."
      ))
      return
    }
    sink.videoFrameChanged.connect(function(frame) { src.videoFrame() })
    sink.videoSizeChanged.connect(function() { src.readSize() })

    var cam = cameraComponent.createObject(src)
    if (!cam) {
      src.releaseCapture()
      src.setCaptureStatus(CameraRules.statusPlan(
        "release",
        "error",
        "Camera error",
        "Could not create the camera."
      ))
      return
    }
    src.captureCamera = cam

    var session = sessionComponent.createObject(src)
    if (!session) {
      src.releaseCapture()
      src.setCaptureStatus(CameraRules.statusPlan(
        "release",
        "error",
        "Camera error",
        "Could not create the capture session."
      ))
      return
    }
    src.captureSession = session
    session.videoOutput = output
    session.camera = cam
    src.hasCapture = true
    cam.cameraDevice = plan.input
    cam.active = true
    if (src.hasCapture) startTimer.restart()
  }

  function releaseCapture() {
    startTimer.stop()
    var session = src.captureSession
    var cam = src.captureCamera
    var output = src.captureOutput
    if (!session && !cam && !output) {
      src.hasCapture = false
      src.selectedInputId = ""
      src.frameCount = 0
      src.videoWidth = 0
      src.videoHeight = 0
      return
    }
    src._releasing = true
    src.captureSession = null
    src.captureCamera = null
    src.captureOutput = null
    if (cam) {
      try { cam.active = false } catch (e) {}
    }
    if (session) {
      try {
        if (session.videoOutput) session.videoOutput = null
      } catch (e) {}
    }
    if (session) {
      try { session.destroy() } catch (e) {}
    }
    if (cam) {
      try { cam.destroy() } catch (e) {}
    }
    if (output) {
      try { output.destroy() } catch (e) {}
    }
    src._releasing = false
    src.hasCapture = false
    src.selectedInputId = ""
    src.frameCount = 0
    src.videoWidth = 0
    src.videoHeight = 0
  }

  function cameraError(message) {
    if (src._releasing || !src.hasCapture) return
    var plan = CameraRules.errorPlan(message)
    src.releaseCapture()
    src.setCaptureStatus(plan)
  }

  function inputsChanged() {
    if (src._releasing) return
    if (!src.hasCapture) {
      if (!src.shouldRun || src._enumActive) return
      if (src.phase !== "unavailable" || src._enumText === "") return
      var remap = CameraRules.entryPlan({
        active: src.active,
        visible: src.pageVisible,
        fullscreen: src.fullscreen,
        listText: src._enumText,
        inputs: md.videoInputs,
        defaultId: md.defaultVideoInput ? String(md.defaultVideoInput.id) : ""
      })
      if (remap.action === "capture") src.startCapture(remap)
      return
    }
    var plan = CameraRules.inputsPlan(src.selectedInputId, md.videoInputs)
    if (plan.action !== "release") return
    var removedId = src.selectedInputId
    var removedName = src.deviceName
    src.releaseCapture()
    src.deviceId = removedId
    src.deviceName = removedName
    src.selectedInputId = ""
    src.phase = plan.phase
    src.title = plan.title
    src.hint = plan.hint
  }

  function videoFrame() {
    if (src._releasing || !src.hasCapture || !src.captureSession) return
    src.frameCount += 1
    if (src.phase === "starting") {
      startTimer.stop()
      src.phase = "live"
      src.updateLiveText()
    }
    src.readSize()
  }

  function readSize() {
    if (!src.captureOutput) return
    var sink = src.captureOutput.videoSink
    if (!sink) return
    var size = sink.videoSize
    if (!size || size.width <= 0 || size.height <= 0) return
    if (src.videoWidth === size.width && src.videoHeight === size.height) return
    src.videoWidth = size.width
    src.videoHeight = size.height
    if (src.phase === "live") src.updateLiveText()
  }

  function updateLiveText() {
    var status = CameraRules.liveStatus(src.deviceName, src.deviceId, src.videoWidth, src.videoHeight)
    src.title = status.title
    src.hint = status.hint
  }

  MediaDevices {
    id: md
    onVideoInputsChanged: src.inputsChanged()
  }

  Process {
    id: enumProc
    command: ["omarchy-capture-webcam-list"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: src._enumText = String(text || "")
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var errText = String(text || "").trim()
        if (errText.length > 240) errText = errText.slice(0, 240)
        src._enumError = errText
      }
    }
    onExited: function(exitCode, exitStatus) { src.enumExited(exitCode) }
  }

  Timer {
    id: enumTimeout
    interval: 4000
    repeat: false
    onTriggered: {
      if (!src._enumActive) return
      src._enumActive = false
      src._enumPendingRestart = false
      src._enumText = ""
      if (enumProc.running) enumProc.signal(9)
      src.setEntryPlan(CameraRules.entryPlan({
        active: true,
        listFailed: true,
        listTimedOut: true
      }))
    }
  }

  Timer {
    id: startTimer
    interval: 8000
    repeat: false
    onTriggered: {
      if (src.phase !== "starting" || !src.captureSession) return
      var plan = CameraRules.noFramesPlan(src.deviceId)
      src.releaseCapture()
      src.setCaptureStatus(plan)
    }
  }

  Component {
    id: videoComponent
    VideoOutput {
      anchors.fill: parent
      fillMode: VideoOutput.PreserveAspectFit
      mirrored: src.mirror
      visible: src.phase === "live"
      objectName: "mirrorVideoOutput"
    }
  }

  Component {
    id: cameraComponent
    Camera {
      onErrorChanged: {
        if (error !== 0) src.cameraError(errorString)
      }
    }
  }

  Component {
    id: sessionComponent
    CaptureSession {}
  }
}

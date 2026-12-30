import QtQuick 6.11
import Quickshell
import Quickshell.Io
import "Drives.js" as Drives
import "SystemControls.js" as Controls

// Removable-drive page source. The parent supplies `active`: Island keeps an
// enabled global watcher running with the shell even when System is closed;
// with activity off, an active page gets a single --once snapshot and no
// watcher. Leaving the surface stops action processes. Mount/unmount/eject are
// explicit row actions executed through bin/island-disks and followed by an
// authoritative read-only re-read. No action is ever automatic and no --force
// is used.
Scope {
  id: src

  property bool enabled: false
  property bool active: false
  readonly property string helperPath: decodeURIComponent(
    Qt.resolvedUrl("bin/island-disks").toString().replace("file://", ""))

  property var devices: []
  property string error: ""
  property bool loaded: false
  property var model: Drives.initial()

  property string busyPath: ""
  property string busyAction: ""
  property string actionError: ""
  property string actionPath: ""

  // Internal run state.
  property int watchToken: 0
  property int watchRunToken: 0
  property int watchExit: 0
  property string watchStderr: ""
  property int onceToken: 0
  property int onceRunToken: 0
  property int onceExit: 0
  property string onceStdout: ""
  property string onceStderr: ""
  property bool pendingOnce: false
  property int actionToken: 0
  property int actionRunToken: 0
  property int actionExit: 0
  property string actionStdout: ""
  property string actionStderr: ""
  property var actionSteps: []
  property string actionDrivePath: ""

  readonly property bool watching: watchProc.running
  readonly property bool onceRunning: onceProc.running
  readonly property bool actionRunning: actionProc.running
  readonly property var activity: src.enabled ? Drives.activity(src.devices) : Drives.activity([])
  readonly property bool ejectAvailable: !!src.model && src.model.seen === true

  function refresh() {
    if (!src.active) return
    if (src.enabled) {
      if (watchProc.running) src.refreshOnce()
      else {
        src.error = ""
        src.startWatch()
      }
    } else {
      src.refreshOnce()
    }
  }

  function startWatch() {
    if (!src.active || !src.enabled || watchProc.running) return
    src.error = ""
    src.watchStderr = ""
    src.watchToken += 1
    src.watchRunToken = src.watchToken
    src.onceToken += 1
    onceStall.stop()
    onceFinish.stop()
    src.pendingOnce = false
    if (onceProc.running) onceProc.running = false
    watchProc.command = [src.helperPath, "--watch"]
    watchProc.running = true
  }

  function stopWatch() {
    src.watchToken += 1
    if (watchProc.running) watchProc.running = false
  }

  function stopOnce() {
    src.onceToken += 1
    onceStall.stop()
    onceFinish.stop()
    src.pendingOnce = false
    if (onceProc.running) onceProc.running = false
  }

  function refreshOnce() {
    if (!src.active) return
    if (onceProc.running) { src.pendingOnce = true; return }
    src.onceToken += 1
    src.onceRunToken = src.onceToken
    src.onceExit = 0
    src.onceStdout = ""
    src.onceStderr = ""
    onceProc.command = [src.helperPath, "--once"]
    onceProc.running = true
    onceStall.restart()
  }

  function ingestLine(line) {
    if (typeof line !== "string") return
    var text = line.replace(/^\s+|\s+$/g, "")
    if (text === "") return
    var parsed = Drives.parseSnapshot(text)
    if (!parsed.ok) {
      src.error = parsed.error || "Drive snapshot unreadable"
      return
    }
    var stepped = Drives.step(src.model, parsed)
    src.model = stepped.model
    src.devices = parsed.devices
    src.error = ""
    src.loaded = true
  }

  function finishOnce() {
    var again = src.pendingOnce
    src.pendingOnce = false
    var out = src.onceStdout
    var err = src.onceStderr
    var code = src.onceExit
    if (out.replace(/\s+/g, "") !== "") {
      src.ingestLine(out)
    } else if (code === 0) {
      src.error = "Drive snapshot was empty"
    }
    if (code !== 0 && src.error === "") {
      src.error = Controls.errorText(err, out, code, "Drive snapshot failed")
    }
    if (src.error !== "" && err.replace(/\s+/g, "") !== "" && src.error === "invalid snapshot JSON") {
      src.error = Controls.errorText(err, out, code, "Drive snapshot failed")
    }
    if (again && src.active && !onceProc.running) src.refreshOnce()
  }

  function sync() {
    if (src.active && src.enabled) {
      src.startWatch()
      return
    }
    if (src.active) {
      src.stopWatch()
      src.refreshOnce()
      return
    }
    src.stopWatch()
    src.stopOnce()
    src.stopActions()
  }

  // ---- Explicit actions ----

  function _eligibleTargets(drive, wantMounted) {
    var out = []
    if (!drive || !Array.isArray(drive.targets)) return out
    for (var i = 0; i < drive.targets.length; i++) {
      var t = drive.targets[i]
      if (!t || t.swap === true || !Drives.isDevicePath(t.path)) continue
      if (wantMounted) {
        if (t.mounted === true && Array.isArray(t.mountpoints) && t.mountpoints.length > 0) {
          out.push({ action: "unmount", path: t.path })
        }
      } else if (t.mounted !== true) {
        out.push({ action: "mount", path: t.path })
      }
    }
    return out
  }

  function mountDrive(drive) {
    if (!src.active || src.busyPath !== "" || !drive || !Drives.isDevicePath(drive.path)) return false
    var steps = src._eligibleTargets(drive, false)
    if (steps.length === 0) {
      src.actionError = "No unmounted targets on " + drive.path
      src.actionPath = drive.path
      return false
    }
    return src._beginAction("mount", drive.path, steps)
  }

  function unmountDrive(drive) {
    if (!src.active || src.busyPath !== "" || !drive || !Drives.isDevicePath(drive.path)) return false
    var steps = src._eligibleTargets(drive, true)
    if (steps.length === 0) {
      src.actionError = "No mounted targets on " + drive.path
      src.actionPath = drive.path
      return false
    }
    return src._beginAction("unmount", drive.path, steps)
  }

  function ejectDrive(drive) {
    if (!src.active || src.busyPath !== "" || !drive || !Drives.isDevicePath(drive.path)) return false
    var plan = Drives.ejectPlan(drive)
    if (!plan.ok) {
      src.actionError = plan.error || "Cannot eject drive"
      src.actionPath = drive.path
      return false
    }
    return src._beginAction("eject", drive.path, [{ action: "eject", path: drive.path }])
  }

  function _beginAction(action, drivePath, steps) {
    src.actionError = ""
    src.actionPath = ""
    src.busyPath = drivePath
    src.busyAction = action
    src.actionDrivePath = drivePath
    src.actionSteps = steps.slice()
    src.runNextAction()
    return true
  }

  function runNextAction() {
    if (!src.active) {
      src.stopActions()
      return
    }
    if (src.actionSteps.length === 0) {
      src.busyPath = ""
      src.busyAction = ""
      src.actionDrivePath = ""
      if (src.active) src.refreshOnce()
      return
    }
    var step = src.actionSteps.shift()
    src._currentStep = step
    src.actionToken += 1
    src.actionRunToken = src.actionToken
    src.actionExit = 0
    src.actionStdout = ""
    src.actionStderr = ""
    actionProc.command = [src.helperPath, "--action", step.action, "--device", step.path]
    actionProc.running = true
    actionStall.restart()
  }

  property var _currentStep: null

  function finishAction() {
    actionStall.stop()
    var out = src.actionStdout
    var err = src.actionStderr
    var code = src.actionExit
    var parsed = null
    try { parsed = JSON.parse(out) } catch (e) { parsed = null }
    var ok = code === 0 && parsed && typeof parsed === "object" && parsed.ok === true
    if (!ok) {
      if (parsed && typeof parsed === "object" && typeof parsed.error === "string" && parsed.error !== "") {
        src.actionError = parsed.error
      } else {
        src.actionError = Controls.errorText(err, out, code, "Drive action failed")
      }
      src.actionPath = src.actionDrivePath
      src.actionSteps = []
      src.busyPath = ""
      src.busyAction = ""
      src.actionDrivePath = ""
      if (src.active) src.refreshOnce()
      return
    }
    if (src.actionSteps.length > 0) {
      src.runNextAction()
      return
    }
    src.busyPath = ""
    src.busyAction = ""
    src.actionDrivePath = ""
    if (src.active) src.refreshOnce()
  }

  function stopActions() {
    src.actionToken += 1
    actionStall.stop()
    actionFinish.stop()
    if (actionProc.running) actionProc.running = false
    src.actionSteps = []
    src.busyPath = ""
    src.busyAction = ""
    src.actionDrivePath = ""
    src._currentStep = null
  }

  property bool ready: false
  onActiveChanged: if (src.ready) src.sync()
  onEnabledChanged: if (src.ready) src.sync()
  Component.onCompleted: {
    src.ready = true
    src.sync()
  }

  Timer {
    id: onceStall
    interval: 8000
    repeat: false
    onTriggered: {
      if (onceProc.running) {
        src.error = "Drive snapshot timed out"
        src.pendingOnce = false
        src.onceToken += 1
        onceProc.signal(9)
        onceProc.running = false
      }
    }
  }

  Timer {
    id: onceFinish
    interval: 0
    repeat: false
    onTriggered: if (src.active) src.finishOnce()
  }

  Timer {
    id: actionStall
    interval: 12000
    repeat: false
    onTriggered: {
      if (actionProc.running) {
        src.actionError = "Drive action timed out"
        src.actionPath = src.actionDrivePath
        src.actionSteps = []
        src.busyPath = ""
        src.busyAction = ""
        src.actionToken += 1
        src.actionDrivePath = ""
        actionProc.signal(9)
        actionProc.running = false
        if (src.active) src.refreshOnce()
      }
    }
  }

  Timer {
    id: actionFinish
    interval: 0
    repeat: false
    onTriggered: if (src.active) src.finishAction()
  }

  Process {
    id: watchProc
    command: []
    stdout: SplitParser {
      onRead: function(line) {
        if (src.active && src.enabled && src.watchRunToken === src.watchToken) src.ingestLine(line)
      }
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.watchStderr = String(text || "")
    }
    onExited: function(exitCode, exitStatus) {
      if (!src.active || !src.enabled || src.watchRunToken !== src.watchToken) return
      src.watchExit = exitCode
      if (src.error === "") {
        src.error = Controls.errorText(src.watchStderr, "", exitCode, "Drive watch stopped")
      }
    }
  }

  Process {
    id: onceProc
    command: []
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.onceStdout = String(text || "")
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.onceStderr = String(text || "")
    }
    onExited: function(exitCode, exitStatus) {
      if (!src.active || src.onceRunToken !== src.onceToken) return
      onceStall.stop()
      src.onceExit = exitCode
      onceFinish.restart()
    }
  }

  Process {
    id: actionProc
    command: []
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.actionStdout = String(text || "")
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.actionStderr = String(text || "")
    }
    onExited: function(exitCode, exitStatus) {
      if (!src.active || src.actionRunToken !== src.actionToken) return
      src.actionExit = exitCode
      actionFinish.restart()
    }
  }
}

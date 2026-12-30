import QtQuick 6.11
import Quickshell
import Quickshell.Io
import "Vpn.js" as Vpn
import "SystemControls.js" as Controls

// VPN page source. Background status polling runs at the fixed low Vpn.POLL_MS
// rate only while VPN activity is enabled, independent of the page. While
// enabled, page entry refreshes once; when VPN activity is disabled there is no
// automatic read or poll timer, the page requires an explicit Refresh, and
// leaving the page releases all state. Connect/Disconnect call
// bin/island-vpn and always re-read status afterward. No auth, exit-node, or
// account operations.
Scope {
  id: src

  property bool enabled: false
  property bool active: false
  // Fixed low default (Vpn.POLL_MS = 30s); exposed only for deterministic tests.
  property int interval: Vpn.POLL_MS
  // Timeout contract: bin/island-vpn enforces one overall
  // ACTION_DEADLINE_SECONDS = 45 deadline for a whole action (pre-action status
  // reads, the action itself and post-action status reads), strictly below
  // this QML watchdog. If the helper ever stalls past that, SIGTERM is sent
  // first and SIGKILL only after actionKillGraceMs so the helper can kill its
  // own child process group (start_new_session=True) before exiting.
  property int actionTimeoutMs: 55000
  property int actionKillGraceMs: 5000
  readonly property string helperPath: decodeURIComponent(
    Qt.resolvedUrl("bin/island-vpn").toString().replace("file://", ""))

  property var providers: []
  property var errors: []
  property bool loaded: false
  property string actionError: ""
  property string busyProvider: ""
  property string busyAction: ""

  // Internal run state.
  property int statusToken: 0
  property int statusRunToken: 0
  property int statusExit: 0
  property string statusStdout: ""
  property string statusStderr: ""
  property bool pendingStatus: false
  property int actionToken: 0
  property int actionRunToken: 0
  property int actionExit: 0
  property string actionStdout: ""
  property string actionStderr: ""

  readonly property bool polling: pollTimer.running
  readonly property bool statusRunning: statusProc.running
  readonly property bool actionRunning: actionProc.running
  readonly property bool hasErrors: Array.isArray(src.errors) && src.errors.length > 0

  function refresh() {
    if (!src.active || src.busyProvider !== "") return
    if (statusProc.running) { src.pendingStatus = true; return }
    src.startStatus()
  }

  function startStatus() {
    if (!src.active) return
    src.statusToken += 1
    src.statusRunToken = src.statusToken
    src.statusExit = 0
    src.statusStdout = ""
    src.statusStderr = ""
    statusProc.command = [src.helperPath, "status"]
    statusProc.running = true
    statusStall.restart()
  }

  function stopStatus() {
    src.statusToken += 1
    statusStall.stop()
    statusFinish.stop()
    src.pendingStatus = false
    if (statusProc.running) statusProc.running = false
  }

  function stopAll() {
    src.stopStatus()
    src.actionToken += 1
    actionStall.stop()
    actionKill.stop()
    actionFinish.stop()
    if (actionProc.running) actionProc.running = false
    src.busyProvider = ""
    src.busyAction = ""
  }

  function finishStatus() {
    var again = src.pendingStatus
    src.pendingStatus = false
    var out = src.statusStdout
    var err = src.statusStderr
    var code = src.statusExit
    var parsed = Vpn.parseStatus(out)
    var parsedErrors = Array.isArray(parsed.errors) ? parsed.errors.slice() : []
    var parsedProviders = Array.isArray(parsed.providers) ? parsed.providers : []
    var trimmed = out.replace(/\s+/g, "")
    if (trimmed === "") {
      if (code !== 0 || err.replace(/\s+/g, "") !== "") {
        parsedProviders = []
        parsedErrors = [{
          provider: "",
          code: code === 0 ? "malformed" : "exit",
          message: Controls.errorText(err, out, code, "VPN status failed")
        }]
      } else {
        parsedProviders = []
        parsedErrors = [{ provider: "", code: "malformed", message: "VPN status was not readable" }]
      }
    } else if (code !== 0) {
      var errText = Controls.errorText(err, out, code, "VPN status failed")
      var found = false
      for (var i = 0; i < parsedErrors.length; i++) {
        if (parsedErrors[i].message === errText) found = true
      }
      if (!found) parsedErrors.push({ provider: "", code: "exit", message: errText })
    }
    src.providers = parsedProviders
    src.errors = parsedErrors
    src.loaded = true
    if (again && src.active && !statusProc.running) src.startStatus()
  }

  function perform(action, providerId) {
    if (!src.active || src.busyProvider !== "") return false
    if (action !== "connect" && action !== "disconnect") return false
    if (typeof providerId !== "string" || !Vpn.NAMES.hasOwnProperty(providerId)) return false
    var row = null
    for (var i = 0; i < src.providers.length; i++) {
      if (src.providers[i].id === providerId) { row = src.providers[i]; break }
    }
    if (!row) return false
    if (action === "connect" && !Vpn.canConnect(row)) return false
    if (action === "disconnect" && !Vpn.canDisconnect(row)) return false
    src.actionError = ""
    src.busyProvider = providerId
    src.busyAction = action
    src.actionToken += 1
    src.actionRunToken = src.actionToken
    src.actionExit = 0
    src.actionStdout = ""
    src.actionStderr = ""
    actionProc.command = [src.helperPath, action, providerId]
    actionProc.running = true
    actionKill.stop()
    actionStall.restart()
    return true
  }

  function connect(providerId) { return src.perform("connect", providerId) }
  function disconnect(providerId) { return src.perform("disconnect", providerId) }

  function finishAction() {
    actionStall.stop()
    actionKill.stop()
    var out = src.actionStdout
    var err = src.actionStderr
    var code = src.actionExit
    var parsed = Vpn.parseAction(out)
    var malformed = parsed.action === "" || parsed.provider === ""
    if (malformed) {
      if (code !== 0 || err.replace(/\s+/g, "") !== "") {
        src.actionError = Controls.errorText(err, out, code, parsed.error || "VPN action failed")
      } else {
        src.actionError = parsed.error || "VPN response was not readable"
      }
    } else {
      src.providers = parsed.snapshot.providers
      src.errors = parsed.snapshot.errors
      src.loaded = true
      if (parsed.ok !== true || code !== 0) {
        if (typeof parsed.error === "string" && parsed.error !== "") src.actionError = parsed.error
        else src.actionError = Controls.errorText(err, out, code, "VPN action failed")
      }
    }
    src.busyProvider = ""
    src.busyAction = ""
    if (src.active) src.refresh()
  }

  onActiveChanged: {
    if (src.active) {
      // Page entry refreshes once only while the activity setting is enabled.
      // With VPN activity disabled, SystemPage requires an explicit Refresh.
      if (src.enabled) src.refresh()
    } else {
      src.stopAll()
      src.providers = []
      src.errors = []
      src.loaded = false
      src.actionError = ""
    }
  }

  onEnabledChanged: {
    if (!src.active) return
    if (src.enabled) {
      src.refresh()
    } else {
      src.stopStatus()
    }
  }

  Component.onCompleted: {
    if (src.active && src.enabled && !src.loaded && !statusProc.running && !src.pendingStatus) src.refresh()
  }

  Timer {
    id: pollTimer
    interval: Math.max(20, src.interval)
    repeat: true
    running: src.enabled && src.active
    onTriggered: {
      if (src.busyProvider === "" && !statusProc.running) src.refresh()
    }
  }

  Timer {
    id: statusStall
    interval: 10000
    repeat: false
    onTriggered: {
      if (statusProc.running) {
        src.statusToken += 1
        src.pendingStatus = false
        src.providers = []
        src.errors = [{ provider: "", code: "timeout", message: "VPN status timed out" }]
        src.loaded = true
        statusProc.signal(9)
        statusProc.running = false
      }
    }
  }

  Timer {
    id: statusFinish
    interval: 0
    repeat: false
    onTriggered: if (src.active) src.finishStatus()
  }

  Timer {
    id: actionStall
    interval: src.actionTimeoutMs
    repeat: false
    onTriggered: {
      if (actionProc.running) {
        src.actionError = (src.busyAction || "VPN action") + " timed out"
        src.actionToken += 1
        src.busyProvider = ""
        src.busyAction = ""
        actionProc.signal(15)
        actionKill.restart()
        if (src.active) src.refresh()
      }
    }
  }

  Timer {
    id: actionKill
    interval: src.actionKillGraceMs
    repeat: false
    onTriggered: {
      if (actionProc.running) {
        actionProc.signal(9)
        actionProc.running = false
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
    id: statusProc
    command: []
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.statusStdout = String(text || "")
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.statusStderr = String(text || "")
    }
    onExited: function(exitCode, exitStatus) {
      if (!src.active || src.statusRunToken !== src.statusToken) return
      statusStall.stop()
      src.statusExit = exitCode
      statusFinish.restart()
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
      actionKill.stop()
      if (!src.active || src.actionRunToken !== src.actionToken) return
      actionStall.stop()
      src.actionExit = exitCode
      actionFinish.restart()
    }
  }
}

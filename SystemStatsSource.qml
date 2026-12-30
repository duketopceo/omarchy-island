import QtQuick 6.11
import Quickshell
import Quickshell.Io
import "SystemStats.js" as SystemStats
import "SystemControls.js" as Controls

// System stats page source. The helper runs only while `active` (the page is
// visible on the stats section): entry discards the CPU baseline with --reset,
// leaving stops the helper and the poll timer, and the graph series lives only
// in memory and resets on every leave. Power profile switches are offered only
// when the helper reports a switchable backend; setting one re-reads the helper.
Scope {
  id: src

  property bool active: false
  property int interval: 2000
  readonly property string helperPath: decodeURIComponent(
    Qt.resolvedUrl("bin/island-system-stats").toString().replace("file://", ""))

  property var snapshot: null
  property var series: SystemStats.initialSeries()
  property string error: ""
  property bool pending: false
  property bool switching: false
  property string powerError: ""

  // Internal run state, kept on the Scope so loaders/inactive resets can clear it.
  property bool firstRun: true
  property int generation: 0
  property int procRunToken: 0
  property int exitCode: 0
  property string stdoutText: ""
  property string stderrText: ""
  property int switchToken: 0
  property int switchRunToken: 0
  property int switchExit: 0
  property string switchStderr: ""
  property string switchStdout: ""

  readonly property var cpuUsage: src.snapshot && src.snapshot.cpu ? src.snapshot.cpu.usage : null
  readonly property bool cpuAvailable: !!src.cpuUsage && src.cpuUsage.available === true &&
    typeof src.cpuUsage.value === "number" && isFinite(src.cpuUsage.value)
  readonly property string cpuText: {
    if (!src.snapshot) return ""
    if (src.cpuAvailable) return SystemStats.formatPercent(src.cpuUsage.value)
    var state = src.snapshot.cpu && typeof src.snapshot.cpu.state === "string" ? src.snapshot.cpu.state : ""
    var reason = src.cpuUsage && typeof src.cpuUsage.reason === "string" ? src.cpuUsage.reason : ""
    if (state === "warming" || reason === "baseline" || reason === "warming" || reason === "state") return "Warming up"
    return "Unavailable"
  }

  readonly property var memoryFields: src.snapshot && src.snapshot.memory && src.snapshot.memory.fields
    ? src.snapshot.memory.fields : null
  readonly property bool memoryPercentAvailable: !!src.memoryFields && !!src.memoryFields.percent &&
    src.memoryFields.percent.available === true && typeof src.memoryFields.percent.value === "number" &&
    isFinite(src.memoryFields.percent.value)
  readonly property string memoryText: {
    if (!src.snapshot) return ""
    if (src.memoryPercentAvailable) return SystemStats.formatPercent(src.memoryFields.percent.value)
    return "Unavailable"
  }
  readonly property string memoryDetail: {
    if (!src.memoryFields) return ""
    var used = src.memoryFields.used
    var total = src.memoryFields.total
    if (used && used.available === true && typeof used.value === "number" &&
        total && total.available === true && typeof total.value === "number") {
      return SystemStats.formatBytes(used.value) + " of " + SystemStats.formatBytes(total.value)
    }
    return ""
  }

  readonly property var batteryRows: SystemStats.batteryRows(src.snapshot ? src.snapshot.battery : null)
  readonly property var powerModel: SystemStats.powerProfileModel(src.snapshot ? src.snapshot.powerProfiles : null)
  readonly property bool powerVisible: src.powerModel.available || src.powerModel.currentText !== "" ||
    src.powerModel.showSwitches

  function profileLabel(name) {
    if (typeof name !== "string" || name === "") return ""
    var parts = name.replace(/_/g, "-").split("-")
    var out = []
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === "") continue
      out.push(parts[i].charAt(0).toUpperCase() + parts[i].slice(1))
    }
    return out.join(" ")
  }

  function refresh() {
    if (!src.active || src.switching) return
    if (proc.running) { src.pending = true; return }
    src.startRun()
  }

  function startRun() {
    if (!src.active || src.switching) return
    src.generation += 1
    src.procRunToken = src.generation
    src.exitCode = 0
    src.stdoutText = ""
    src.stderrText = ""
    var args = [src.helperPath]
    if (src.firstRun) {
      args.push("--reset")
      src.firstRun = false
    }
    proc.command = args
    proc.running = true
    stall.restart()
  }

  function stopRun() {
    stall.stop()
    switchStall.stop()
    finishTimer.stop()
    if (proc.running) proc.running = false
    switchFinish.stop()
    if (switchProc.running) switchProc.running = false
    src.pending = false
    src.switching = false
    src.generation += 1
    src.switchToken += 1
  }

  function finishRun() {
    var again = src.pending
    src.pending = false
    var out = src.stdoutText
    var err = src.stderrText
    var code = src.exitCode
    var parsed = null
    try { parsed = JSON.parse(out) } catch (e) { parsed = null }
    if (code !== 0) {
      src.error = Controls.errorText(err, out, code, "System stats helper failed")
    } else if (!parsed || typeof parsed !== "object" || parsed.schema !== 1) {
      src.error = "System stats output was not readable"
    } else if (typeof parsed.error === "string" && parsed.error !== "") {
      src.error = "System stats helper error: " + parsed.error
    } else {
      src.error = ""
      src.snapshot = parsed
      src.series = SystemStats.appendSample(src.series, parsed)
    }
    if (again && src.active && !src.switching && !proc.running) src.startRun()
  }

  function setPowerProfile(name) {
    if (!src.active || src.switching) return false
    if (!src.powerModel.showSwitches) {
      src.powerError = "Power profile switching is not available"
      return false
    }
    if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name) ||
        src.powerModel.profiles.indexOf(name) < 0) {
      src.powerError = "Unknown power profile"
      return false
    }
    if (name === src.powerModel.current) {
      src.powerError = ""
      return false
    }
    src.powerError = ""
    src.switching = true
    src.switchToken += 1
    src.switchRunToken = src.switchToken
    src.switchExit = 0
    src.switchStderr = ""
    src.switchStdout = ""
    switchProc.command = ["powerprofilesctl", "set", name]
    switchProc.running = true
    switchStall.restart()
    return true
  }

  function finishSwitch() {
    src.switching = false
    if (src.switchExit !== 0) {
      src.powerError = Controls.errorText(src.switchStderr, src.switchStdout,
        src.switchExit, "Could not set power profile")
    }
    if (src.active) src.refresh()
  }

  onActiveChanged: {
    if (src.active) {
      src.snapshot = null
      src.series = SystemStats.resetSeries(src.series)
      src.error = ""
      src.powerError = ""
      src.pending = false
      src.switching = false
      src.firstRun = true
      src.refresh()
    } else {
      src.stopRun()
      src.snapshot = null
      src.series = SystemStats.resetSeries(src.series)
      src.error = ""
      src.powerError = ""
      src.firstRun = true
    }
  }

  Timer {
    id: pollTimer
    interval: Math.max(20, src.interval)
    repeat: true
    running: src.active
    onTriggered: {
      if (!src.switching && !proc.running) src.refresh()
    }
  }

  Timer {
    id: stall
    interval: 8000
    repeat: false
    onTriggered: {
      if (proc.running) {
        src.error = "System stats helper timed out"
        src.pending = false
        src.generation += 1
        proc.signal(9)
        proc.running = false
      }
    }
  }

  Timer {
    id: finishTimer
    interval: 0
    repeat: false
    onTriggered: if (src.active) src.finishRun()
  }

  Timer {
    id: switchFinish
    interval: 0
    repeat: false
    onTriggered: if (src.active) src.finishSwitch()
  }

  Timer {
    id: switchStall
    interval: 8000
    repeat: false
    onTriggered: {
      if (switchProc.running) {
        src.powerError = "Power profile switch timed out"
        src.switching = false
        src.switchToken += 1
        switchProc.signal(9)
        switchProc.running = false
        if (src.active) src.refresh()
      }
    }
  }

  Process {
    id: proc
    command: []
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.stdoutText = String(text || "")
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.stderrText = String(text || "")
    }
    onExited: function(exitCode, exitStatus) {
      if (!src.active || src.procRunToken !== src.generation) return
      stall.stop()
      src.exitCode = exitCode
      finishTimer.restart()
    }
  }

  Process {
    id: switchProc
    command: []
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.switchStdout = String(text || "")
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.switchStderr = String(text || "")
    }
    onExited: function(exitCode, exitStatus) {
      if (!src.active || src.switchRunToken !== src.switchToken) return
      switchStall.stop()
      src.switchExit = exitCode
      switchFinish.restart()
    }
  }
}

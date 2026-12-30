import QtQuick 6.11
import Quickshell
import Quickshell.Io
import "Alert.js" as Alert
import "SystemControls.js" as Controls

// Omarchy Do Not Disturb state (KTD6, R2). Reads are authoritative:
// `omarchy-shell notifications isDnd` (argv array, no shell). The notification
// service's owned quiet.json is only a change trigger: when it changes we
// reconcile through the service again, never parse the file as truth. Writes
// go through the same service (`setDnd on|off`) and are always followed by an
// authoritative read-back; a failed write keeps the previous reported state
// and exposes the error. Reads never block; a source-local generation ignores
// a stale result that lands after a newer refresh.
Scope {
  id: src

  property bool enabled: true
  property bool on: false
  property bool known: false
  readonly property bool available: src.enabled && src.known
  property string reason: ""
  // Last write failure, cleared when a new write starts. A successful
  // read-back after a failed write keeps this so the user still sees it.
  property string error: ""
  property bool writePending: false
  property bool writeTimedOut: false
  property int writeToken: 0
  property int writeRunToken: 0
  property string writeOut: ""
  property string writeErr: ""

  property int generation: 0
  property int startedGen: -1
  property bool inFlight: false
  property string outText: ""
  property bool timedOut: false
  // Callers that need the reconciled answer before acting (automatic alert
  // suppression) wait here. All waiters settle together once the newest
  // generation is answered, times out, or the source is disabled.
  property var waiters: []

  readonly property string quietPath: Quickshell.env("HOME") + "/.local/state/omarchy/notifications/quiet.json"

  onEnabledChanged: {
    if (src.enabled) src.refresh()
    else {
      src.on = false
      src.known = false
      src.reason = "Omarchy notification service unavailable"
      src.error = ""
      src.writePending = false
      src.writeTimedOut = false
      src.writeToken += 1
      writeTimeout.stop()
      if (writeProc.running) writeProc.running = false
      src.settle()
    }
  }
  Component.onCompleted: if (src.enabled) src.refresh()

  // Each request increments the source's own generation. If a process is
  // already running, the newest request is served next; its stale result is
  // ignored when it finishes.
  function refresh(cb) {
    if (!src.enabled) {
      if (typeof cb === "function") cb(src.on)
      return
    }
    src.generation = src.generation + 1
    if (typeof cb === "function") src.waiters.push(cb)
    if (src.inFlight) return
    src.begin()
  }

  function settle() {
    var list = src.waiters
    src.waiters = []
    for (var i = 0; i < list.length; i++) {
      try { list[i](src.on) } catch (e) { console.warn("island dnd:", e) }
    }
  }

  function begin() {
    if (!src.enabled) return
    src.inFlight = true
    src.timedOut = false
    src.outText = ""
    src.startedGen = src.generation
    timeout.restart()
    proc.running = true
  }

  function complete(text, ok) {
    if (!src.inFlight) return
    src.inFlight = false
    timeout.stop()
    if (!src.enabled) return
    var gen = src.startedGen
    // A newer refresh arrived while this read was in flight: this answer is
    // stale and ignored; reconcile again for the latest generation.
    if (gen !== src.generation) {
      if (!src.inFlight) src.begin()
      return
    }
    var v = ok ? Alert.parseDnd(text) : null
    if (v !== null) {
      src.on = v
      src.known = true
      src.reason = ""
    } else if (!src.known) {
      src.on = false
      src.known = false
      src.reason = ok ? "Unrecognized DND state" : "Omarchy notification service unavailable"
    }
    src.settle()
  }

  // ---- DND write path ----
  // A write is only attempted when the service has answered a read and no
  // write is already pending. The reported state changes only after the
  // service answers (or the read-back reconciles), never optimistically.
  function setDnd(active) {
    return src.write(active === true)
  }

  function toggle() {
    return src.write(!(src.on === true))
  }

  function write(target) {
    if (!src.enabled || !src.available || src.writePending) return false
    if (target === (src.on === true)) return false
    src.error = ""
    src.writePending = true
    src.writeTimedOut = false
    src.writeOut = ""
    src.writeErr = ""
    src.writeToken += 1
    src.writeRunToken = src.writeToken
    writeProc.command = Controls.dndArgv(target === true)
    writeProc.running = true
    writeTimeout.restart()
    return true
  }

  function finishWrite(exitCode) {
    if (!src.writePending || src.writeRunToken !== src.writeToken) return
    src.writePending = false
    writeTimeout.stop()
    if (src.writeTimedOut) return
    var out = src.writeOut
    var err = src.writeErr
    if (exitCode !== 0) {
      src.error = Controls.errorText(err, out, exitCode, "DND change failed")
      // Reconcile the actual state; the previous reported state stays unless
      // the service now reports something else.
      src.refresh()
      return
    }
    var returned = Controls.parseDnd(out)
    if (returned.ok) {
      src.on = returned.active
      src.known = true
      src.reason = ""
    }
    // Always read back the real state after a write.
    src.refresh()
  }

  Process {
    id: proc
    command: ["omarchy-shell", "notifications", "isDnd"]
    stdout: StdioCollector {
      onStreamFinished: src.outText = String(text)
    }
    stderr: StdioCollector {}
    onExited: function(exitCode) {
      src.complete(src.outText, exitCode === 0)
    }
  }

  Process {
    id: writeProc
    command: []
    stdout: StdioCollector {
      onStreamFinished: src.writeOut = String(text || "")
    }
    stderr: StdioCollector {
      onStreamFinished: src.writeErr = String(text || "")
    }
    onExited: function(exitCode) {
      src.finishWrite(exitCode)
    }
  }

  // A service call that hangs never stalls future reads: kill the owned
  // process and treat the answer as unavailable.
  Timer {
    id: timeout
    interval: 2500
    repeat: false
    onTriggered: {
      if (!src.inFlight) return
      src.timedOut = true
      src.inFlight = false
      if (proc.running) proc.running = false
      if (src.enabled) {
        if (!src.known) {
          src.on = false
          src.reason = "Omarchy notification service timed out"
        }
        // Waiters cannot be held indefinitely by a hung service: settle with
        // the last reconciled answer, then pick up the newest request.
        src.settle()
        if (src.startedGen !== src.generation) src.begin()
      }
    }
  }

  Timer {
    id: writeTimeout
    interval: 4000
    repeat: false
    onTriggered: {
      if (!src.writePending) return
      src.writeTimedOut = true
      src.writePending = false
      src.writeToken += 1
      if (writeProc.running) writeProc.running = false
      src.error = "DND change timed out"
      src.refresh()
    }
  }

  // Owned by Omarchy's notification service; watched only as a change signal.
  // A missing file is normal before the service has written anything.
  FileView {
    id: quietFile
    path: src.enabled ? src.quietPath : ""
    watchChanges: true
    printErrors: false
    onFileChanged: src.refresh()
    onLoaded: if (src.generation === 0) src.refresh()
  }
}

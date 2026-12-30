import QtQuick 6.11
import Quickshell
import Quickshell.Io
import "Shelf.js" as Shelf

// The file shelf: dropped local file URIs, newest first, one-hour TTL, cap 30.
//
// Pure ordering/expiry/selection rules live in Shelf.js. Durable state lives
// in bin/island-shelf (KTD5): this object loads it at startup when
// persistEnabled is on, serializes every mutation through the helper, and
// only adopts a new model after the helper exits 0 with a valid answer. A
// failed operation leaves the visible model untouched and exposes the helper's
// error on `error`; `busy`/`loading` cover in-flight work. With persistence off
// a fresh shell starts empty and writes nothing.
//
// `reverseOrder` changes presentation and drag order only; stored timestamps
// and insertion order never change.
Scope {
  id: src

  property bool enabled: false
  // Injected from settings (safe defaults: memory-only, newest first).
  property bool persistEnabled: false
  property bool reverseOrder: false

  property var model: Shelf.initial()
  property real clock: Date.now()
  property bool busy: false
  property bool loading: false
  property bool loaded: false
  property string error: ""
  // path -> true/false from stat; paths not yet checked are treated as live.
  property var exists: ({})

  // Internal serialized helper queue.
  property var queue: []
  property bool procActive: false
  property bool cancelPending: false
  property string procKind: ""
  property string procOut: ""
  property string procErr: ""
  property string pendingPayload: ""
  property bool started: false

  readonly property string helperPath: decodeURIComponent(
    Qt.resolvedUrl("bin/island-shelf").toString().replace("file://", ""))

  readonly property var viewModel: Shelf.prune(src.model, src.clock)
  readonly property var liveRows: Shelf.rows(src.model, src.clock, src.reverseOrder)
  readonly property var rows: {
    var out = []
    var ex = src.exists
    for (var i = 0; i < src.liveRows.length; i++) {
      var r = src.liveRows[i]
      if (ex[r.path] !== false) out.push(r)
    }
    return out
  }
  readonly property bool live: src.enabled && src.liveRows.length > 0
  readonly property var activity: src.enabled ? Shelf.activity(src.viewModel) : null

  Component.onCompleted: {
    src.started = true
    if (!src.enabled) return
    if (src.persistEnabled) src.enqueue({ kind: "load" })
    else src.checkExists()
  }

  onEnabledChanged: {
    if (!src.started) return
    if (!src.enabled) {
      src.cancelStore()
      src.model = Shelf.initial()
      src.clock = Date.now()
      src.exists = ({})
      src.loaded = false
      src.error = ""
      src.arm()
    } else {
      if (src.persistEnabled) src.enqueue({ kind: "load" })
      else { src.loaded = true; src.checkExists() }
      src.arm()
    }
  }

  onPersistEnabledChanged: {
    if (!src.started) return
    if (!src.persistEnabled) {
      src.cancelStore()
      src.loaded = true
    } else if (src.enabled) {
      src.enqueue({ kind: "load" })
    }
  }

  onModelChanged: {
    src.arm()
    existsTimer.restart()
  }

  // ---- public actions (called by Island.qml) ----

  // Returns { accepted, rejected } synchronously for the drop alert. With
  // persistence on the model is adopted only after the helper save succeeds.
  function drop(urls) {
    if (!src.enabled) return { accepted: 0, rejected: 0 }
    var list = []
    for (var i = 0; urls && i < urls.length; i++) list.push(String(urls[i]))
    var now = Date.now()
    var preview = Shelf.add(src.model, list, now)
    if (preview.accepted === 0) return { accepted: 0, rejected: preview.rejected }
    if (!src.persistEnabled) {
      src.model = preview.model
      src.clock = now
    } else {
      src.enqueue({ kind: "drop", urls: list })
    }
    return { accepted: preview.accepted, rejected: preview.rejected }
  }

  function remove(path) { return src.removeMany([path]) }

  function removeMany(paths) {
    if (!src.enabled) return "off"
    var list = []
    if (Array.isArray(paths)) {
      for (var i = 0; i < paths.length; i++)
        if (typeof paths[i] === "string") list.push(paths[i])
    }
    if (list.length === 0) return "noop"
    if (!src.persistEnabled) {
      var next = Shelf.removeMany(src.model, list)
      if (next === src.model) return "noop"
      src.model = next
      src.clock = Date.now()
      return "ok"
    }
    src.enqueue({ kind: "removeMany", paths: list })
    return "queued"
  }

  // Empties memory and the persisted store, including when the store is
  // already absent (the helper's clear succeeds in that case).
  function clearAll() {
    if (!src.enabled) return "off"
    if (!src.persistEnabled) {
      if (src.model.items.length === 0) return "noop"
      src.model = Shelf.initial()
      src.clock = Date.now()
      return "ok"
    }
    src.enqueue({ kind: "clear" })
    return "queued"
  }

  // Reloads from the helper (revalidates expiry/existence via load). With
  // persistence off it only re-checks file existence.
  function reload() {
    if (!src.enabled) return "off"
    if (!src.persistEnabled) { src.checkExists(); return "ok" }
    src.enqueue({ kind: "load" })
    return "queued"
  }

  function refresh() { return src.reload() }

  function open(path) { return src.openMany([path]) }

  function openMany(paths) {
    if (!src.enabled) return "off"
    var targets = src.pathsInRows(paths)
    for (var i = 0; i < targets.length; i++)
      Quickshell.execDetached(["xdg-open", targets[i]])
    return targets.length > 0 ? "ok" : "noop"
  }

  function showInFolder(path) {
    if (!src.enabled) return "off"
    var list = src.rows
    for (var i = 0; i < list.length; i++) {
      if (list[i].path === path) {
        Quickshell.execDetached(["xdg-open", list[i].dir])
        return "ok"
      }
    }
    return "noop"
  }

  function copyPath(path) { return src.copyPaths([path]) }

  function copyPaths(paths) {
    if (!src.enabled) return "off"
    var targets = src.pathsInRows(paths)
    if (targets.length === 0) return "noop"
    Quickshell.execDetached(["wl-copy", "--", targets.join("\n")])
    return "ok"
  }

  // Filter requested paths to live, existing rows; returns them in visible
  // order (never a stale or arbitrary path).
  function pathsInRows(paths) {
    var want = {}
    var list = Array.isArray(paths) ? paths : [paths]
    for (var i = 0; i < list.length; i++)
      if (typeof list[i] === "string") want[list[i]] = true
    var out = []
    var visible = src.rows
    for (var j = 0; j < visible.length; j++)
      if (want[visible[j].path] === true) out.push(visible[j].path)
    return out
  }

  // ---- serialized helper operations ----

  function enqueue(op) {
    if (!src.enabled) return
    src.queue = src.queue.concat([op])
    src.pump()
  }

  function pump() {
    if (src.procActive) { src.busy = true; return }
    while (src.queue.length > 0) {
      var op = src.queue[0]
      src.queue = src.queue.slice(1)
      if (src.startOp(op)) { src.busy = true; return }
    }
    src.busy = false
  }

  function startOp(op) {
    if (!op) return false
    if (op.kind === "load") {
      if (!src.persistEnabled) return false
      if (!src.loading) src.error = ""
      src.loading = true
      src.runHelper("load", "")
      return true
    }
    if (op.kind === "clear") {
      if (!src.persistEnabled) {
        src.model = Shelf.initial()
        src.clock = Date.now()
        return false
      }
      if (!src.loading) src.error = ""
      src.runHelper("clear", "")
      return true
    }
    if (op.kind === "prune") {
      if (!src.persistEnabled) {
        src.model = Shelf.prune(src.model, op.now || Date.now())
        src.clock = Date.now()
        return false
      }
      if (!src.loading) src.error = ""
      src.runHelper("prune", "")
      return true
    }
    if (op.kind === "drop") {
      var now = Date.now()
      var list = op.urls || []
      if (!src.persistEnabled) {
        var r0 = Shelf.add(src.model, list, now)
        src.model = r0.model
        src.clock = now
        return false
      }
      var r = Shelf.add(src.model, list, now)
      if (r.accepted === 0) return false
      if (!src.loading) src.error = ""
      src.runHelper("save", JSON.stringify({ items: r.model.items }))
      return true
    }
    if (op.kind === "saveModel") {
      var next = op.model || src.model
      if (!src.persistEnabled) return false
      if (!src.loading) src.error = ""
      src.runHelper("save", JSON.stringify({ items: next.items }))
      return true
    }
    if (op.kind === "removeMany") {
      var paths = op.paths || []
      if (!src.persistEnabled) {
        src.model = Shelf.removeMany(src.model, paths)
        src.clock = Date.now()
        return false
      }
      var target = Shelf.removeMany(src.model, paths)
      if (target === src.model) return false
      if (!src.loading) src.error = ""
      src.runHelper("save", JSON.stringify({ items: target.items }))
      return true
    }
    return false
  }

  function runHelper(kind, payload) {
    src.procActive = true
    src.procKind = kind
    src.procOut = ""
    src.procErr = ""
    src.pendingPayload = payload || ""
    storeDeadline.restart()
    storeProc.stdinEnabled = src.pendingPayload !== ""
    storeProc.command = [src.helperPath, kind]
    storeProc.running = true
  }

  function storeExited(exitCode) {
    if (!src.procActive) return
    src.procActive = false
    storeDeadline.stop()
    var kind = src.procKind
    src.procKind = ""
    src.pendingPayload = ""
    if (src.cancelPending) {
      src.cancelPending = false
      src.loading = false
      src.busy = false
      src.pump()
      return
    }
    var ok = exitCode === 0
    var errText = String(src.procErr || "").trim()
    if (ok) {
      var parsed = Shelf.decodeItems(String(src.procOut || ""))
      if (parsed.ok) {
        src.error = ""
        src.model = { items: parsed.items }
        src.clock = Date.now()
        src.markLive(parsed.items)
        src.loaded = true
      } else {
        src.error = parsed.error || "Shelf store returned an invalid answer"
      }
    } else {
      src.error = errText !== "" ? errText : ("Shelf store failed (exit " + exitCode + ")")
    }
    if (kind === "load") src.loading = false
    src.loaded = true
    src.pump()
  }

  function cancelStore() {
    src.queue = []
    if (src.procActive) {
      // Let the in-flight helper finish so an atomic write is never cut off;
      // its answer is ignored below.
      src.cancelPending = true
    } else {
      src.busy = false
    }
    src.loading = false
  }

  // Keys and values equal? Used to avoid replacing `exists` with an identical
  // fresh object on every poll; a needless assignment rebuilds `rows` and can
  // destroy ShelfPage delegates mid-interaction.
  function sameExists(a, b) {
    if (a === b) return true
    var ka = Object.keys(a || {})
    var kb = Object.keys(b || {})
    if (ka.length !== kb.length) return false
    for (var i = 0; i < ka.length; i++) {
      var k = ka[i]
      if (a[k] !== b[k]) return false
    }
    return true
  }

  function assignExists(next) {
    if (src.sameExists(src.exists, next)) return false
    src.exists = next
    return true
  }

  function markLive(items) {
    var ex = {}
    for (var i = 0; i < items.length; i++) ex[items[i].path] = true
    src.assignExists(ex)
  }

  // ---- existence revalidation/stat ----

  function checkExists() {
    if (!src.enabled) { src.exists = ({}); return }
    var items = src.model.items
    if (items.length === 0) {
      if (Object.keys(src.exists).length > 0) src.exists = ({})
      return
    }
    if (statProc.running) { src.statPending = true; return }
    var paths = []
    for (var i = 0; i < items.length; i++) paths.push(items[i].path)
    src.statPaths = paths
    src.statActive = true
    src.statOut = ""
    statDeadline.restart()
    statProc.command = ["/usr/bin/stat", "--printf=%n\\0", "--"].concat(paths)
    statProc.running = true
  }

  property bool statActive: false
  property bool statPending: false
  property string statOut: ""
  // Paths requested by the in-flight stat run. A file dropped after that
  // request is absent from its output; only requested paths may be judged
  // missing here, and anything newer is treated as live until rechecked.
  property var statPaths: []

  function statDone(code) {
    if (!src.statActive) return
    src.statActive = false
    statDeadline.stop()
    var requestedPaths = src.statPaths
    src.statPaths = []
    var out = String(src.statOut || "")
    src.statOut = ""
    if (code === 0 || code === 1) {
      var found = {}
      var parts = out.split("\u0000")
      for (var i = 0; i < parts.length; i++)
        if (parts[i] !== "") found[parts[i]] = true
      var requested = {}
      for (var r = 0; r < requestedPaths.length; r++)
        requested[requestedPaths[r]] = true
      var ex = {}
      var missing = []
      var items = src.model.items
      for (var j = 0; j < items.length; j++) {
        var p = items[j].path
        if (requested[p] !== true) { ex[p] = true; continue }
        if (found[p] === true) ex[p] = true
        else { ex[p] = false; missing.push(p) }
      }
      src.assignExists(ex)
      if (missing.length > 0) {
        // With persistence on, the helper prune prunes missing paths from the
        // store and returns the adopted model. Until it succeeds, `exists`
        // already hides the missing rows without optimistically editing memory.
        if (src.persistEnabled) {
          src.enqueue({ kind: "prune" })
        } else {
          src.model = Shelf.removeMany(src.model, missing)
          src.clock = Date.now()
        }
      }
    } else if (src.error === "") {
      src.error = "Could not verify shelf files"
    }
    if (src.statPending) { src.statPending = false; src.checkExists() }
  }

  // ---- expiry ----

  function arm() {
    var now = Date.now()
    var liveModel = Shelf.prune(src.model, now)
    var wait = Shelf.nextExpiryMs(liveModel, now)
    if (src.enabled && wait > 0) {
      expiry.interval = Math.max(1, wait)
      expiry.restart()
    } else {
      expiry.stop()
    }
  }

  Timer {
    id: expiry
    repeat: false
    onTriggered: {
      var now = Date.now()
      src.clock = now
      if (!src.enabled) return
      if (src.persistEnabled) src.enqueue({ kind: "prune" })
      else src.model = Shelf.prune(src.model, now)
      src.arm()
    }
  }

  Timer {
    id: existsTimer
    interval: 80
    repeat: false
    onTriggered: src.checkExists()
  }

  Timer {
    id: existencePoll
    interval: 15000
    repeat: true
    running: src.enabled && src.model.items.length > 0
    onTriggered: src.checkExists()
  }

  Timer {
    id: storeDeadline
    interval: 15000
    repeat: false
    onTriggered: if (storeProc.running) storeProc.signal(9)
  }

  Timer {
    id: statDeadline
    interval: 5000
    repeat: false
    onTriggered: {
      if (statProc.running) statProc.running = false
      src.statDone(-1)
    }
  }

  Process {
    id: storeProc
    command: []
    stdinEnabled: false
    stdout: StdioCollector { onStreamFinished: src.procOut = text }
    stderr: StdioCollector { onStreamFinished: src.procErr = text }
    onStarted: {
      if (src.pendingPayload !== "") {
        storeProc.write(src.pendingPayload)
        src.pendingPayload = ""
        storeProc.stdinEnabled = false
      } else if (storeProc.stdinEnabled) {
        storeProc.stdinEnabled = false
      }
    }
    onExited: function(exitCode, exitStatus) { src.storeExited(exitCode) }
    onRunningChanged: {
      if (!storeProc.running && src.procActive) Qt.callLater(function() {
        if (!storeProc.running && src.procActive) src.storeExited(-1)
      })
    }
  }

  Process {
    id: statProc
    command: []
    stdout: StdioCollector { onStreamFinished: src.statOut = text }
    stderr: StdioCollector {}
    onExited: function(exitCode, exitStatus) { src.statDone(exitCode) }
    onRunningChanged: {
      if (!statProc.running && src.statActive) Qt.callLater(function() {
        if (!statProc.running && src.statActive) src.statDone(-1)
      })
    }
  }
}

import QtQuick 6.11
import Quickshell
import Quickshell.Io
import "Calendar.js" as Calendar

// Calendar events for the Island and the calendar pages. Runs
// bin/island-calendar (read-only) for an explicit 4-week range centred on
// weekOffset, replacing stale events on every answer. Navigation lives here so
// Home, the full calendar page and the alert share one browse state; the
// parent resets it on close so activity always reflects the current week.
Scope {
  id: src

  property bool enabled: false
  // Injected from settings; 0 Sunday, 1 Monday.
  property int weekStart: 1
  // Whole weeks away from the current week. 0 is the current 4-week window.
  property int weekOffset: 0
  property int weekCount: 4
  // Tests freeze the clock instead of waiting for a real week boundary.
  property bool frozen: false

  // The helper's last answer: { source, events }.
  property string source: ""
  property var events: []
  property real now: Date.now()
  property bool loaded: false
  property bool loading: false
  property string error: ""
  property string lastStderr: ""

  // Not readonly so tests can point the source at a fake executable.
  property string helperPath: decodeURIComponent(Qt.resolvedUrl("bin/island-calendar").toString().replace("file://", ""))

  // Latest-request-wins single-flight bookkeeping.
  property int requestSeq: 0
  property int runSeq: 0
  property bool queued: false
  property string requestedKey: ""

  // Reassigned only when what it shows changes, so an idle poll or tick does
  // not rebuild the Island's activity list.
  property var activity: Calendar.activity([], Date.now())

  readonly property real anchor: Calendar.addDays(Calendar.startOfDay(src.now), src.weekOffset * 7)
  readonly property var range: Calendar.range(src.anchor, src.weekStart, src.weekCount)
  readonly property var weeks: Calendar.weeks(src.anchor, src.weekStart, src.weekCount)

  signal dismissRequested(string key)
  // Emitted once per event key when the next timed event enters the alert
  // lead window (Calendar.alertDue: within Calendar.SOON_MS of starting, or
  // already under way and not ended). Island turns this into the automatic
  // alert through its DND-gated pushAlert path.
  signal eventAlert(var event)
  property var alertedKeys: ({})

  function checkAlert() {
    var due = Calendar.alertDue(src.events, src.now)
    if (!due) return
    var key = Calendar.eventKey(due)
    if (key === "" || src.alertedKeys[key] === true) return
    var nextKeys = {}
    for (var k in src.alertedKeys) {
      if (Object.prototype.hasOwnProperty.call(src.alertedKeys, k)) nextKeys[k] = true
    }
    nextKeys[key] = true
    src.alertedKeys = nextKeys
    src.eventAlert(due)
  }

  function refreshActivity() {
    var next = Calendar.activity(src.events, src.now)
    if (JSON.stringify(next) !== JSON.stringify(src.activity)) src.activity = next
    src.checkAlert()
  }

  function refreshNow() {
    if (!src.frozen) src.now = Date.now()
  }

  onEventsChanged: src.refreshActivity()
  onNowChanged: {
    src.refreshActivity()
    if (!src.enabled) return
    var key = src._rangeKeyForNow()
    if (key !== src.requestedKey) src.request()
  }
  onWeekOffsetChanged: if (src.enabled) src.request()
  onWeekStartChanged: if (src.enabled) src.request()

  onEnabledChanged: {
    if (!src.enabled) {
      src.requestSeq++
      src.queued = false
      src.requestedKey = ""
      src.events = []
      src.source = ""
      src.loaded = false
      src.loading = false
      src.error = ""
      if (proc.running) proc.running = false
    }
  }

  function _currentRange() {
    return Calendar.range(Calendar.addDays(Calendar.startOfDay(src.now), src.weekOffset * 7), src.weekStart, src.weekCount)
  }

  function _rangeKeyForNow() {
    var r = src._currentRange()
    return String(r.start) + ":" + String(r.end)
  }

  function refresh() {
    return src.request()
  }

  // Launches the helper for the current range. A newer range request while the
  // helper is running is queued once; out-of-order answers are discarded.
  function request() {
    if (!src.enabled) return "off"
    var key = src._rangeKeyForNow()
    if (proc.running) {
      if (key === src.requestedKey) return "running"
      src.requestSeq++
      src.queued = true
      return "queued"
    }
    src.requestSeq++
    src._launch(src.requestSeq)
    return "started"
  }

  function _launch(gen) {
    if (!src.enabled) return
    var r = src._currentRange()
    src.runSeq = gen
    src.requestedKey = String(r.start) + ":" + String(r.end)
    src.loading = true
    src.queued = false
    proc.command = [src.helperPath, "--start", String(r.start), "--end", String(r.end)]
    proc.running = true
  }

  function poll() {
    if (src.enabled) return src.request()
    return "off"
  }

  function goWeek(delta) {
    var d = Math.round(Number(delta) || 0)
    if (d === 0) return src.weekOffset
    src.weekOffset = src.weekOffset + d
    return src.weekOffset
  }

  function goToday() {
    if (src.weekOffset !== 0) src.weekOffset = 0
    return src.weekOffset
  }

  function reset() {
    if (src.weekOffset !== 0) src.weekOffset = 0
    return src.weekOffset
  }

  // Opens an event's meeting link (default: the active activity's link).
  // Calendar.js only keeps an https allowlisted host; it goes to xdg-open as
  // one argument, no shell and no custom Jitsi host.
  function join(target) {
    if (!src.enabled) return "off"
    var t = target === undefined || target === null ? src.activity : target
    var argv = Calendar.joinArgv(t)
    if (!argv) return "invalid"
    Quickshell.execDetached(argv)
    return "ok"
  }

  // Emits a validated event key; the parent alert/event store decides what
  // dismissal means. Never mutates calendar data.
  function dismiss(key) {
    var k = typeof key === "string" ? key.trim() : ""
    if (k === "" || k.length > 200 || /[\u0000-\u001f\u007f]/.test(k)) return "invalid"
    src.dismissRequested(k)
    return "ok"
  }

  Process {
    id: proc
    command: []
    stderr: StdioCollector {
      onStreamFinished: src.lastStderr = String(text || "")
    }
    stdout: StdioCollector {
      onStreamFinished: {
        var gen = src.runSeq
        var r = null
        try { r = JSON.parse(String(text || "")) } catch (e) { r = null }
        // A request that finishes after the setting went off or after a newer
        // range request must not refill stale data.
        if (!src.enabled || gen !== src.requestSeq) return
        if (!r || typeof r !== "object" || !Array.isArray(r.events)) {
          src.source = ""
          src.events = []
          src.loaded = false
          src.loading = false
          src.error = "Calendar helper returned invalid data"
          return
        }
        src.source = String(r.source || "")
        src.events = Calendar.normalizeEvents(r.events)
        src.error = typeof r.error === "string" ? r.error : ""
        src.loaded = true
        src.loading = false
      }
    }
    onExited: function(exitCode) {
      if (src.enabled && src.queued) {
        src.queued = false
        src._launch(src.requestSeq)
        return
      }
      if (src.runSeq === src.requestSeq) src.loading = false
    }
  }

  // Poll: once a minute, every 10 minutes while no source exists (KTD3).
  Timer {
    interval: src.source === "none" ? 600000 : 60000
    running: src.enabled
    repeat: true
    triggeredOnStart: true
    onTriggered: {
      src.refreshNow()
      src.request()
    }
  }

  // Countdown redraw between polls while an event is coming up.
  Timer {
    interval: 30000
    running: src.enabled && src.events.length > 0
    repeat: true
    onTriggered: src.refreshNow()
  }
}

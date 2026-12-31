import QtQuick 6.11
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import "Settings.js" as Settings
import "Entry.js" as Entry
import "Screens.js" as Screens
import "Fullscreen.js" as Fullscreen
import "Hud.js" as Hud
import "Alert.js" as Alert
import "Pages.js" as Pages
import "More.js" as More
import "Calendar.js" as Calendar
import "Timer.js" as TimerLogic
import "Record.js" as Record
import "Audio.js" as Audio
import "DisplayState.js" as DisplayState
import "Activity.js" as Activity
import "SystemControls.js" as SystemControls

// The Island's service (the plugin's only entry point): loads settings and the
// capability probe, creates one IslandWindow per screen (the notch body, live
// activities, card and alerts), watches fullscreen state, and owns the single
// "island" IPC target. The notch is anchored at the true screen center, flush
// with the top edge, so it sits on the camera cutout. The expanded card keeps
// Home (media controls, opt-in lyrics, calendar column, shortcuts), Blip
// Messages, Shelf, Settings, plus the Calendar and Reminders subpages.
Item {
  id: root

  property var shell: null
  property var manifest: null
  // One root display state owns the card, keyboard focus, and transient
  // targets. These read-only values derive from the owner window.
  property var displayState: DisplayState.initial([])
  property int windowsRevision: 0
  readonly property var ownerWindow: {
    root.windowsRevision
    return root.windowFor(DisplayState.ownerOf(root.displayState))
  }
  readonly property bool opened: !!root.ownerWindow && root.ownerWindow.cardShown &&
    !root.ownerWindow.destroying && !root.ownerWindow.fullscreenNow
  readonly property var openPages: root.opened ? [root.ownerWindow.page] : []
  function pageOpen(id) { return root.openPages.indexOf(id) >= 0 }
  readonly property bool systemViewLive: root.opened && root.ownerWindow.page === "system"
  readonly property string systemSection: root.ownerWindow ? String(root.ownerWindow.systemSection || "controls") : "controls"
  readonly property string promoted: DisplayState.promotedOf(root.displayState)
  property string ipcTargetName: ""
  function promotedId() { return root.promoted }
  function ipcSelected(name) { return name !== "" && root.ipcTargetName === name }

  readonly property string pluginId: manifest && manifest.id ? String(manifest.id) : "io.github.duketopceo.island"

  // ---- clock, re-armed to each minute boundary ----
  property date now: new Date()
  function msToNextMinute() {
    var d = new Date()
    return 60000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50
  }
  Timer {
    id: clock
    interval: 60000
    repeat: false
    running: true
    onTriggered: {
      root.now = new Date()
      clock.interval = root.msToNextMinute()
      clock.restart()
    }
  }
  Component.onCompleted: {
    clock.interval = root.msToNextMinute()
    clock.restart()
    root.reconcileScreens()
    root.updateFocused()
    root.updatePointer()
    Hyprland.refreshToplevels()
    hyprSettle.restart()
  }

  // ---- settings: read through a file watch, written through updateEntryInline ----
  property string shellText: ""
  readonly property var resolved: Settings.resolve(root.shellText, root.pluginId)
  readonly property var settings: root.resolved.settings
  // A primitive, so an unrelated shell.json edit does not re-run each window's geometry.
  readonly property int cameraWidth: root.settings ? (root.settings.cameraWidth || 0) : 0
  readonly property bool entryExists: root.resolved.entryExists

  FileView {
    id: shellFile
    path: Quickshell.env("HOME") + "/.config/omarchy/shell.json"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: root.shellText = shellFile.text()
    onLoadFailed: root.shellText = ""
  }

  // "saved" | "unchanged" | "noentry". Writes only this plugin's own entry
  // (the shell's updateEntryInline replaces exactly that entry).
  function saveSettings(edit) {
    var current = Entry.find(root.shellText, root.pluginId)
    if (!current) return "noentry"
    var merged = Settings.merge(current, edit, root.pluginId)
    if (!Settings.changed(current, merged)) return "unchanged"
    var ok = false
    try { ok = root.shell.updateEntryInline(root.pluginId, merged) === true } catch (e) { ok = false }
    return ok ? "saved" : "noentry"
  }

  // ---- capability probe, once at load ----
  property var probe: ({})
  // Automatic alerts wait for the probe, so DND is reconciled against the
  // real notification service instead of an unavailable default.
  property bool probeLoaded: false
  readonly property string probePath: decodeURIComponent(Qt.resolvedUrl("bin/island-probe").toString().replace("file://", ""))
  readonly property string helperDir: decodeURIComponent(Qt.resolvedUrl("bin").toString().replace("file://", ""))

  Process {
    id: probeProc
    command: [root.probePath]
    running: true
    stdout: StdioCollector {
      onStreamFinished: {
        try { root.probe = JSON.parse(text) } catch (e) { root.probe = ({}) }
        root.probeLoaded = true
        if (root.alertReconcile) dnd.refresh(function() { root.flushAutomaticAlerts() })
      }
    }
  }

  // ---- live activities ----
  readonly property var tools: root.probe && root.probe.tools ? root.probe.tools : ({})
  readonly property var power: root.probe && root.probe.power ? root.probe.power : ({})

  // Omarchy Do Not Disturb, reconciled through its notification service (KTD6).
  // The quiet file only triggers a re-read; it is never parsed as truth.
  DndSource {
    id: dnd
    enabled: root.tools["omarchy-shell"] === true
  }
  readonly property bool dndOn: dnd.on
  readonly property bool dndKnown: dnd.known
  readonly property bool dndAvailable: dnd.available
  readonly property string dndReason: dnd.reason
  readonly property string dndError: dnd.error
  function toggleDnd() { return dnd.toggle() }
  function refreshDnd(cb) { return dnd.refresh(cb) }
  // Persistent Focus activity while reported DND is on. One object, tied to
  // the reconciled service state so closing a page never drops it.
  readonly property var focusActivity: SystemControls.focusActivity(root.dndKnown === true && root.dndOn === true)

  MediaSource {
    id: media
    enabled: root.settings.media === true
    webArt: root.settings.webArt === true
    lyricsEnabled: root.settings.lyrics === true
    cardShown: root.opened
  }

  ChargingSource {
    id: charging
    enabled: root.settings.charging === true
    battery: root.power.batteries && root.power.batteries.length > 0 ? String(root.power.batteries[0]) : ""
    onCharged: function(m) {
      root.pushAlert(Alert.charging(m.capacity, m.timeToFull),
                     "charging:" + String(m.until || Date.now()), { automatic: true })
    }
  }

  BluetoothSource {
    id: bluetooth
    enabled: root.settings.bluetooth === true
    onConnected: function(e) {
      root.pushAlert(Alert.bluetooth(e.name, e.battery),
                     "bluetooth:" + String(e.address || e.name || "") + ":" + Date.now(),
                     { automatic: true })
    }
  }

  CalendarSource {
    id: calendar
    enabled: root.settings.calendar === true
    weekStart: Number(root.settings.weekStart) === 0 ? 0 : 1
    onEventAlert: function(event) {
      var key = Calendar.eventKey(event)
      var payload = Calendar.eventAlert(event)
      if (!payload || key === "") return
      root.pushAlert(payload, key, { automatic: true })
    }
    onDismissRequested: function(key) {
      root.alertModel = Alert.dismiss(root.alertModel, String(key), Date.now())
    }
  }

  // Pending omarchy-reminder countdown and count; read-only source. The
  // Reminders entries mirror source count and page refreshes from the same CLI.
  ReminderSource {
    id: reminder
    enabled: root.settings.reminders === true && root.tools["omarchy-reminder"] === true
  }
  Connections {
    target: reminder
    function onCountChanged() { root.setReminderCount(reminder.count) }
  }
  property int reminderCount: 0
  function setReminderCount(n) {
    var v = Math.max(0, Math.min(999, Math.round(Number(n) || 0)))
    if (v !== root.reminderCount) root.reminderCount = v
    return root.reminderCount
  }
  function reminderRefresh() {
    reminder.refresh()
    return reminder.enabled ? "ok" : "off"
  }

  // ---- indicators: mic and camera in use ----
  PrivacySource {
    id: privacy
    enabled: root.settings.privacy === true
    // Omarchy's OSD already shows mic mute unless the owner handed it over.
    watchMute: root.hudEffective && root.settings.alerts === true
    onMicMuteFlipped: function(muted) {
      root.pushAlert(Alert.mic(muted),
                     "mic:" + (muted ? "muted" : "unmuted") + ":" + Date.now(),
                     { automatic: true })
    }
  }
  readonly property bool micInUse: privacy.micInUse
  readonly property bool cameraInUse: privacy.cameraInUse

  // ---- file shelf: files dropped on the pill, persisted by bin/island-shelf ----
  ShelfSource {
    id: shelf
    enabled: root.settings.shelf === true
    persistEnabled: root.settings.shelfPersist === true
    reverseOrder: root.settings.shelfReverse === true
  }
  readonly property var mediaSource: media
  readonly property var calendarSource: calendar
  readonly property var reminderSource: reminder
  readonly property var shelfSource: shelf
  readonly property bool shelfBusy: shelf.busy
  readonly property bool shelfLoading: shelf.loading
  readonly property bool shelfLoaded: shelf.loaded
  readonly property string shelfError: shelf.error
  function shelfDrop(urls) {
    if (!shelf.enabled) return "off"
    var r = shelf.drop(urls)
    root.pushAlert(r.accepted > 0 ? Alert.shelfAdded() : Alert.filesOnly(),
                   "shelf:" + Date.now() + ":" + r.accepted, { automatic: true })
    return r.accepted > 0 ? "ok" : "files-only"
  }
  readonly property var shelfRows: shelf.rows
  function shelfOpen(path) { return shelf.open(path) }
  function shelfOpenMany(paths) { return shelf.openMany(paths) }
  function shelfShow(path) { return shelf.showInFolder(path) }
  function shelfCopy(path) { return shelf.copyPath(path) }
  function shelfCopyPaths(paths) { return shelf.copyPaths(paths) }
  function shelfRemove(path) { return shelf.remove(path) }
  function shelfRemoveMany(paths) { return shelf.removeMany(paths) }
  function shelfClear() { return shelf.clearAll() }
  function shelfReload() { return shelf.reload() }
  function shelfRefresh() { return shelf.refresh() }
  function shelfPathsInRows(rows) { return shelf.pathsInRows(rows) }

  // ---- transient alerts ----
  property var alertModel: Alert.initial()
  // Automatic alerts wait for the service reconciliation that their push
  // requested, so a just-changed DND state is never judged from the previous
  // read. A burst shares one reconciliation and preserves arrival order.
  property var pendingAlerts: []
  property bool alertReconcile: false
  function flushAutomaticAlerts() {
    var list = root.pendingAlerts
    root.pendingAlerts = []
    root.alertReconcile = false
    if (root.settings.alerts !== true) return
    for (var i = 0; i < list.length; i++) {
      root.alertModel = Alert.push(root.alertModel, list[i].alert, Date.now(), {
        key: list[i].key,
        dnd: root.dndOn === true,
        automatic: true
      })
    }
    root.syncAlertState()
  }
  // Automatic transient alerts are queued by event identity and suppressed
  // while Omarchy DND is on; suppression records the event key as consumed so
  // clearing DND later never replays an old alert. User-triggered previews are
  // not automatic and always show.
  function pushAlert(a, key, opts) {
    if (root.settings.alerts !== true || !a) return
    var o = opts || {}
    var automatic = o.automatic !== undefined ? o.automatic === true : a.automatic !== false
    var eventKey = key !== undefined && key !== null ? String(key) : (a.key !== undefined && a.key !== null ? String(a.key) : "")
    if (automatic) {
      root.pendingAlerts.push({ alert: a, key: eventKey })
      if (!root.alertReconcile) {
        root.alertReconcile = true
        if (root.probeLoaded) dnd.refresh(function() { root.flushAutomaticAlerts() })
      }
      return
    }
    root.alertModel = Alert.push(root.alertModel, a, Date.now(), {
      key: eventKey,
      dnd: false,
      automatic: false
    })
    root.updateFocused()
    root.syncAlertState()
  }
  // Sample alerts for live checks and previews: `preview charging`.
  function previewAlert(kind) {
    var samples = {
      charging: Alert.charging(62, 4320),
      bluetooth: Alert.bluetooth("Headphones", 0.8), mic: Alert.mic(true)
    }
    if (!samples[kind]) return "unknown"
    root.pushAlert(samples[kind], "preview:" + kind + ":" + Date.now(), { automatic: false })
    return root.settings.alerts === true ? "ok" : "off"
  }

  readonly property bool hudEffective: Hud.effective(root.settings, root.shellText)
  readonly property string backlightName: root.power.backlights && root.power.backlights.length > 0 ? String(root.power.backlights[0]) : ""
  readonly property bool brightnessToolOk: root.tools.brightnessctl === true
  HudSource {
    id: hud
    effective: root.hudEffective
    backlight: root.backlightName
    volumeWritable: root.tools.wpctl === true
    brightnessWritable: root.brightnessToolOk && root.backlightName !== ""
  }
  // Shared handles for the System page and the compact HUD controls.
  readonly property var hudSource: hud
  // Cloned omarchy.osd bridge entry points (IslandOsdBridge.qml).
  readonly property bool nativeOsdOpen: !!(root.hudSource && root.hudSource.nativeOsdOpen === true)
  function showNativeOsd(payloadJson) {
    return root.hudSource ? root.hudSource.showNativeOsd(payloadJson) === true : false
  }
  function closeNativeOsd() {
    if (root.hudSource) root.hudSource.closeNativeOsd()
  }

  // Global drives watcher / VPN poller owned by Island, not by the page.
  // Wait for shell.json to load so disabled preferences never start a helper
  // from the default settings during startup. With activity enabled they run
  // with the shell even when System is closed; with it disabled drives take
  // one --once snapshot on page entry and VPN performs no read until Refresh.
  DrivesSource {
    id: drivesGlobal
    enabled: root.entryExists && root.settings.driveActivity === true
    active: root.entryExists && (root.settings.driveActivity === true ||
            (root.systemViewLive && root.systemSection === "drives"))
  }
  VpnSource {
    id: vpnGlobal
    enabled: root.entryExists && root.settings.vpnActivity === true
    active: root.entryExists && (root.settings.vpnActivity === true ||
            (root.systemViewLive && root.systemSection === "vpn"))
  }
  readonly property var drivesSource: drivesGlobal
  readonly property var vpnSource: vpnGlobal

  // ---- pages: Home, Blip Messages, Shelf, Settings and calendar subpages ----
  readonly property bool calendarOn: root.settings.calendar === true
  // Home's calendar column reads the same poll as the timed alert.
  readonly property var calendarEvents: root.calendarOn ? calendar.events : []
  // The next calendar event in the current source window, used to focus the
  // Calendar page when its activity opens it.
  function calendarFocusEvent() {
    var a = calendar.activity
    if (!a || a.active !== true || !a.key) return null
    var list = calendar.events || []
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === a.key) return list[i]
    }
    return null
  }

  // Home header battery, from the real sysfs reading. Hidden until seen.
  readonly property bool batteryKnown: charging.live && charging.known
  readonly property int batteryPercent: charging.model.capacity
  readonly property string batteryStatus: charging.model.status

  // ---- Blip (iMessage) integration ----
  property string blipText: ""
  FileView {
    id: blipFile
    path: root.settings.messages === true ? Quickshell.env("HOME") + "/.local/state/blip/state.json" : ""
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: root.blipText = blipFile.text()
    onLoadFailed: root.blipText = ""
  }
  readonly property var messages: More.messages(root.settings.messages === true ? root.blipText : "")
  function openBlip() { Quickshell.execDetached(["omarchy-shell", "shell", "toggle", "nixfred.blip"]) }
  readonly property string omarchyShellRoot: "/usr/share/omarchy/shell"
  // Opens one chat in Blip through Blip's own `notified` IPC, as an argv list.
  // An id Blip would not accept opens Blip itself instead.
  function openBlipChat(chat) {
    var argv = More.blipChatArgv(chat, root.omarchyShellRoot)
    if (argv.length === 0) root.openBlip()
    else Quickshell.execDetached(argv)
  }

  // The media activity whichever slot it holds, or null when nothing plays:
  // Home and the window's art tint read it.
  readonly property var mediaActivity: media.activity !== null && media.activity.active === true ? media.activity : null

  // ---- local timer: wall-clock countdown with real controls ----
  property var timerState: TimerLogic.initial()
  property real timerNow: Date.now()
  property bool timerClockRunning: timerState.phase === "running" || recordingState.active
  Timer {
    id: timerClock
    interval: 200
    repeat: true
    running: root.timerClockRunning
    onTriggered: root.timerStep()
  }
  function timerStep() {
    var now = Date.now()
    root.timerNow = now
    var next = TimerLogic.tick(root.timerState, now)
    if (next.phase === "finished" && root.timerState.phase !== "finished") root.timerFinished()
    else if (next !== root.timerState) root.timerState = next
    root.activityClock = now
  }
  function timerStart(seconds) {
    var now = Date.now()
    root.timerNow = now
    root.timerState = TimerLogic.start(root.timerState, seconds, now)
    root.activityClock = now
    return root.timerState.phase === "running" ? "ok" : "invalid"
  }
  function timerToggle() {
    var now = Date.now()
    root.timerNow = now
    if (root.timerState.phase === "running") root.timerState = TimerLogic.pause(root.timerState, now)
    else if (root.timerState.phase === "paused") root.timerState = TimerLogic.resume(root.timerState, now)
    else if (root.timerState.phase === "finished") root.timerState = TimerLogic.initial()
    root.activityClock = now
    return "ok"
  }
  function timerStop() {
    root.timerState = TimerLogic.stop()
    root.timerNow = Date.now()
    root.activityClock = root.timerNow
    return "ok"
  }
  function timerFinished() {
    var now = Date.now()
    root.timerState = TimerLogic.tick(root.timerState, now)
    root.timerNow = now
    root.activityClock = now
    Quickshell.execDetached(["omarchy-notification-send", "--app-name", "Island", "-g", "timer", "-u", "critical", "Timer", "Time's up"])
    Quickshell.execDetached(["paplay", "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga"])
  }
  function timerActivity() {
    var s = root.timerState
    if (!s || s.phase === "idle") return null
    var sec = TimerLogic.remainingSec(s, root.timerNow)
    return { id: "timer", active: true, priority: 58, text: s.phase === "finished" ? "Time's up" : TimerLogic.compact(sec),
             card: s.phase === "finished" ? "Time's up" : "Timer", timerPhase: s.phase,
             timerSeconds: sec, timerTotal: s.total, timerHours: s.total >= 3600 }
  }

  // ---- screen recording: reads Omarchy's real recording pid/status ----
  property var recordingState: ({ active: false, pid: 0, since: 0 })
  readonly property bool recordingActive: recordingState.active === true
  function refreshRecording() {
    if (recordProc.running) return
    recordProc.running = true
  }
  function recordDone(text) {
    var prev = root.recordingState
    var next = Record.parse(text)
    if (next.active && next.since <= 0) next.since = prev.active && prev.since > 0 ? prev.since : Date.now()
    root.recordingState = next
    root.activityClock = Date.now()
  }
  function startRecording() {
    if (root.recordingActive) return "active"
    if (root.tools["omarchy-capture-screenrecording"] !== true) return "unavailable"
    Quickshell.execDetached(["omarchy-capture-screenrecording"])
    return "ok"
  }
  function stopRecording() {
    if (!root.recordingActive) return "inactive"
    recordStopProc.running = true
    return "ok"
  }
  Timer {
    id: recordPoll
    interval: 1000
    repeat: true
    running: true
    onTriggered: root.refreshRecording()
  }
  Process {
    id: recordProc
    command: [root.helperDir + "/island-record"]
    stdout: StdioCollector { onStreamFinished: root.recordDone(text) }
  }
  Process {
    id: recordStopProc
    command: [root.helperDir + "/island-record", "--stop"]
    stderr: StdioCollector { onStreamFinished: if (text !== "") console.warn("island record:", text.trim()) }
    onExited: { recordPoll.restart(); root.refreshRecording() }
  }
  function recordingActivity() {
    if (!root.recordingActive) return null
    return { id: "screenrecording", active: true, priority: 95, text: "REC", card: "Screen Recording",
             recordingMs: Record.elapsedMs(root.recordingState, root.timerNow, root.recordingState.since) }
  }

  // ---- audio output: real PipeWire default sink selection ----
  property var audioSinks: []
  property string audioDefault: ""
  function refreshAudio() {
    if (audioProc.running) return "reading"
    audioProc.running = true
    return "ok"
  }
  function audioDone(text) {
    var obj = {}
    try { obj = JSON.parse(String(text || "{}")) } catch (e) { obj = {} }
    root.audioDefault = String(obj.default || "")
    root.audioSinks = Audio.parseSinks(JSON.stringify(obj.sinks || []), root.audioDefault)
  }
  function setAudioSink(name) {
    var known = false
    for (var i = 0; i < root.audioSinks.length; i++) if (root.audioSinks[i].name === name) known = true
    if (!known) return "unknown"
    root.audioDefault = String(name)
    var updated = []
    for (var j = 0; j < root.audioSinks.length; j++) {
      var s = root.audioSinks[j]
      updated.push({
        name: s.name, label: s.label, icon: s.icon, outputKind: s.outputKind,
        current: s.name === name, effect: s.effect
      })
    }
    root.audioSinks = updated
    audioSetProc.command = [root.helperDir + "/island-audio", "--set", String(name)]
    audioSetProc.running = true
    return "ok"
  }
  Process {
    id: audioProc
    command: [root.helperDir + "/island-audio"]
    stdout: StdioCollector { onStreamFinished: root.audioDone(text) }
  }
  Process {
    id: audioSetProc
    command: []
    stderr: StdioCollector { onStreamFinished: if (text !== "") console.warn("island audio:", text.trim()) }
    onExited: audioRetry.restart()
  }
  Timer {
    id: audioRetry
    interval: 180
    onTriggered: root.refreshAudio()
  }

  readonly property var pageAvail: ({
    music: root.settings.media === true,
    messages: root.settings.messages === true && root.messages.ok,
    shelf: root.settings.shelf === true,
    calendar: root.settings.calendar === true,
    reminders: root.settings.reminders === true,
    recording: root.recordingActive,
    system: true
  })
  readonly property var pageLive: ({
    messages: root.messages.live,
    shelf: shelf.live,
    system: root.systemViewLive
  })
  onDisplayStateChanged: root.windowsRevision++

  onOpenedChanged: {
    reminder.refresh()
    dnd.refresh()
    if (root.opened) {
      if (root.displayState.bubble.active) root.displayState = DisplayState.clearBubble(root.displayState, "")
      if (shelf.enabled) shelf.refresh()
      if (calendar.enabled) calendar.refresh()
    } else {
      // Browsed weeks are card-local; never leak them into the activity.
      calendar.reset()
      root.syncBubbleState()
    }
  }

  // Every source's activity in one list; Activity.js lays it out per window.
  readonly property var activities: [hud.activity, root.recordingActivity(), media.activity,
                                     root.timerActivity(), charging.activity,
                                     bluetooth.activity, calendar.activity,
                                     reminder.activity, shelf.activity,
                                     drivesGlobal.activity, root.focusActivity]
  property real activityClock: Date.now()
  onActivitiesChanged: {
    root.syncHudState()
    root.syncBubbleState()
    root.activityClock = Date.now()
  }
  property string hudKey: ""
  property string bubbleKey: ""
  function syncHudState() {
    var a = hud.activity
    var key = a && a.active === true ? String(a.kind || "") + ":" + String(a.until || 0) + ":" + String(a.text || "") : ""
    if (!DisplayState.needsTransientSync(root.displayState, "hud", key, root.hudKey)) return
    root.hudKey = key
    root.displayState = key === "" ? DisplayState.clearHud(root.displayState, "")
      : DisplayState.showHud(root.displayState, key)
  }
  function syncBubbleState() {
    if (root.opened) {
      if (root.displayState.bubble.active) root.displayState = DisplayState.clearBubble(root.displayState, "")
      return
    }
    var lay = Activity.layout(root.activities, [], false, root.activityClock, root.promoted)
    var a = lay && lay.second ? lay.second : null
    var key = a && a.id ? String(a.id) + ":" + String(a.until || a.timerSeconds || a.text || "") : ""
    if (!DisplayState.needsTransientSync(root.displayState, "bubble", key, root.bubbleKey)) return
    root.bubbleKey = key
    root.displayState = key === "" ? DisplayState.clearBubble(root.displayState, "")
      : DisplayState.showBubble(root.displayState, key)
  }
  function activitiesFor(screen) {
    var list = root.activities
    if (root.hudKey === "" || DisplayState.hudFor(root.displayState, screen)) return list
    var out = []
    for (var i = 0; i < list.length; i++) {
      var a = list[i]
      if (a && a.id === "hud" && a.active === true) {
        out.push({ id: "hud", active: false, priority: a.priority, text: "", card: "",
                   kind: "", until: 0, native: false, icon: "", message: "" })
      } else out.push(a)
    }
    return out
  }
  function bubbleFor(screen) { return DisplayState.bubbleFor(root.displayState, screen) }
  function promoteBubble(screen, id) {
    root.displayState = DisplayState.promote(root.displayState, String(id || ""))
    root.windowsRevision++
  }
  function clearPromotion() {
    root.displayState = DisplayState.clearPromotion(root.displayState)
    root.windowsRevision++
  }

  // One entry point for card controls and IPC. Returns "ok" or "unknown".
  function act(id, action, value) {
    // Actions reconcile DND against the authoritative notification service.
    if (root.tools["omarchy-shell"] === true) dnd.refresh()
    if (id === "media") {
      if (action === "toggle" || action === "next" || action === "previous" ||
          action === "seek" || action === "shuffle" || action === "loop" || action === "rate") {
        return media.act(action, value) === true ? "ok" : "invalid"
      }
    }
    if (id === "calendar" && action === "join") {
      var target = typeof value === "string" && value !== "" ? value : undefined
      return calendar.join(target) === "invalid" ? "invalid" : "ok"
    }
    if (id === "calendar" && action === "dismiss") {
      if (typeof value !== "string" || value === "") return "invalid"
      return calendar.dismiss(value)
    }
    if (id === "timer") {
      if (action === "toggle") return root.timerToggle()
      if (action === "stop") return root.timerStop()
      if (action === "start") return root.timerStart(Number(value))
      if (action === "reset") { root.timerStop(); return "ok" }
    }
    if (id === "screenrecording" && action === "stop") return root.stopRecording()
    if (id === "audio" && action === "set") return root.setAudioSink(String(value || ""))
    return "unknown"
  }

  function activitiesJson() {
    var out = []
    var list = root.activities
    for (var i = 0; i < list.length; i++) {
      var a = list[i]
      if (a && a.active) out.push({ id: a.id, priority: a.priority, text: a.text, card: a.card,
                                    timerPhase: a.timerPhase, timerSeconds: a.timerSeconds,
                                    kind: a.kind, level: a.level, page: a.page, section: a.section,
                                    action: a.action })
    }
    return out
  }

  // ---- the pointer position, read on demand ----
  property var cursorWaiters: []
  function readCursor(cb) {
    root.cursorWaiters.push(cb)
    if (!cursorProc.running) cursorProc.running = true
  }
  function cursorDone(text) {
    var pos = Screens.parseCursor(text)
    var waiters = root.cursorWaiters
    root.cursorWaiters = []
    for (var i = 0; i < waiters.length; i++) waiters[i](pos)
  }
  Process {
    id: cursorProc
    command: ["hyprctl", "cursorpos", "-j"]
    stdout: StdioCollector { onStreamFinished: root.cursorDone(text) }
    onExited: if (root.cursorWaiters.length > 0) cursorProc.running = true
  }

  // ---- fullscreen watcher ----
  property int hyprRevision: 0
  function fullscreenOn(screen) {
    var monitor = screen ? Hyprland.monitorFor(screen) : null
    var workspace = monitor ? monitor.activeWorkspace : null
    if (!workspace || !workspace.hasFullscreen) return false
    var list = workspace.toplevels ? workspace.toplevels.values : []
    var ipcs = []
    for (var i = 0; i < list.length; i++) ipcs.push(list[i].lastIpcObject || ({}))
    return Fullscreen.isReal(workspace.hasFullscreen, ipcs)
  }
  Connections {
    target: Hyprland
    function onRawEvent(event) {
      if (Fullscreen.isRefreshEvent(event.name)) hyprRefresh.restart()
      var n = String(event && event.name || "")
      if (n.indexOf("monitor") === 0 || n.indexOf("focusedmon") === 0) {
        root.reconcileScreens()
        root.updateFocused()
        root.updatePointer()
      }
    }
  }
  // Debounce a fullscreen burst (100 ms), then let Hyprland's IPC answer land
  // (250 ms) before re-reading.
  Timer {
    id: hyprRefresh
    interval: 100
    onTriggered: { Hyprland.refreshToplevels(); hyprSettle.restart() }
  }
  Timer {
    id: hyprSettle
    interval: 250
    onTriggered: root.hyprRevision++
  }

  // ---- one window per screen ----
  Variants {
    id: windows
    model: Quickshell.screens

    IslandWindow {
      island: root
    }
  }

  function refreshOpened() { root.windowsRevision++ }
  function screenNames() {
    var out = []
    for (var i = 0; i < Quickshell.screens.length; i++)
      out.push(String(Quickshell.screens[i].name || ""))
    return out
  }
  function reconcileScreens() {
    root.displayState = DisplayState.reconcile(root.displayState, root.screenNames())
    root.windowsRevision++
  }
  function windowName(win) {
    if (!win) return ""
    if (win.stableScreenName) return String(win.stableScreenName)
    if (win.screenName) return String(win.screenName)
    return win.screen ? String(win.screen.name || "") : ""
  }
  function registerWindow(win) {
    var name = root.windowName(win)
    if (name !== "") root.displayState = DisplayState.registerScreen(root.displayState, name)
    root.windowsRevision++
    root.updateFocused()
    root.syncAlertState()
    root.syncHudState()
    root.syncBubbleState()
  }
  function unregisterWindow(win) {
    var name = root.windowName(win)
    if (name !== "") root.displayState = DisplayState.unregisterScreen(root.displayState, name)
    root.windowsRevision++
  }
  function claimCard(win) {
    var name = root.windowName(win)
    if (name === "") return
    if (root.displayState.owner && root.displayState.owner !== name) {
      var old = root.windowFor(root.displayState.owner)
      if (old && old !== win) old.send("ipcClose")
    }
    root.updateFocused()
    root.displayState = DisplayState.claimOwner(root.displayState, name)
    root.windowsRevision++
  }
  function releaseCard(win) {
    var name = root.windowName(win)
    if (root.displayState.owner !== name) return
    root.displayState = DisplayState.releaseOwner(root.displayState, name)
    root.windowsRevision++
  }
  function geometryChanged(name) {
    root.displayState = DisplayState.geometryChanged(root.displayState, name)
    root.windowsRevision++
  }
  function setFullscreen(name, on) {
    root.displayState = DisplayState.setFullscreen(root.displayState, name, on === true)
    root.windowsRevision++
  }
  function isOwner(name) { return DisplayState.isOwner(root.displayState, name) }
  function isTarget(name) { return DisplayState.isTarget(root.displayState, name) }
  function alertFor(name) { return DisplayState.alertFor(root.displayState, name) }
  function updateFocused() {
    var m = Hyprland.focusedMonitor
    var name = m ? String(m.name || "") : ""
    if (name !== root.displayState.focused) {
      root.displayState = DisplayState.setFocusedMonitor(root.displayState, name)
    }
  }
  function updatePointer() {
    root.readCursor(function(pos) {
      var focused = Hyprland.focusedMonitor
      var name = Screens.pick(root.screenRects(), pos, focused ? String(focused.name) : "")
      if (name !== root.displayState.pointer) {
        root.displayState = DisplayState.setPointerMonitor(root.displayState, name)
      }
      root.syncAlertState()
    })
  }
  property bool syncingAlert: false
  Timer {
    id: alertRootTimer
    interval: 100
    repeat: false
    onTriggered: root.syncAlertState()
  }
  function syncAlertState() {
    if (root.syncingAlert) return
    root.syncingAlert = true
    root.updateFocused()
    var now = Date.now()
    var a = Alert.current(root.alertModel, now)
    var st = root.displayState
    if (!a) {
      if (st.alert.active) st = DisplayState.clearAlert(st, "")
      var wait = 0
      var items = root.alertModel && root.alertModel.items ? root.alertModel.items : []
      for (var i = 0; i < items.length; i++) {
        if (items[i].at > now && (wait === 0 || items[i].at - now < wait)) wait = items[i].at - now
      }
      if (wait > 0) { alertRootTimer.interval = Math.max(1, wait + 20); alertRootTimer.restart() }
    } else {
      var key = String(a.key || "") !== "" ? String(a.key) : "id:" + String(a.id)
      if (!st.alert.active || st.alert.id !== key) {
        if (st.alert.active) st = DisplayState.clearAlert(st, "")
        if (!DisplayState.isAlertConsumed(st, key)) st = DisplayState.showAlert(st, key)
      }
      var target = st.alert.active ? root.windowFor(st.alert.screen) : null
      if (target && (target.cardShown || target.fullscreenNow)) st = DisplayState.clearAlert(st, key)
      alertRootTimer.interval = Math.max(1, a.until - now + 20)
      alertRootTimer.restart()
    }
    if (st !== root.displayState) root.displayState = st
    root.syncingAlert = false
  }
  function windowFor(name) {
    var list = windows.instances
    for (var i = 0; i < list.length; i++) if (list[i].screen && list[i].screen.name === name) return list[i]
    return null
  }

  function screenRects() {
    var out = []
    for (var i = 0; i < Quickshell.screens.length; i++) {
      var s = Quickshell.screens[i]
      out.push({ name: String(s.name), x: s.x, y: s.y, width: s.width, height: s.height })
    }
    return out
  }

  // Runs fn(window) on the screen under the pointer; the focused monitor only
  // when the pointer position cannot be read.
  function withTarget(fn) {
    root.readCursor(function(pos) {
      var focused = Hyprland.focusedMonitor
      var name = Screens.pick(root.screenRects(), pos, focused ? String(focused.name) : "")
      root.ipcTargetName = name
      var win = name ? root.windowFor(name) : null
      if (win) fn(win)
    })
  }

  function pageOf(payload) {
    var page = ""
    try {
      var obj = JSON.parse(payload)
      page = obj && typeof obj === "object" ? String(obj.page || "") : String(obj || "")
    } catch (e) {
      page = String(payload || "")
    }
    return Pages.normalize(page)
  }

  function openPage(page) {
    root.withTarget(function(win) { win.summon(page) })
  }

  // A named page that does not exist opens the first available page; no page
  // keeps the current one.
  function requestedPage(payload) {
    var p = root.pageOf(payload)
    return p === "" && String(payload || "").replace(/^\s+|\s+$/g, "") !== "" ? "music" : p
  }
  function open(payload) { root.openPage(root.requestedPage(payload)) }

  function close() {
    var list = windows.instances
    for (var i = 0; i < list.length; i++) list[i].closeByIpc()
  }

  function toggle() {
    root.withTarget(function(win) {
      if (win.cardShown) win.closeByIpc()
      else win.summon("")
    })
  }

  function focusCard() {
    root.withTarget(function(win) { win.focusCard() })
  }

  function stateJson() {
    var out = []
    var list = windows.instances
    var activities = root.activitiesJson()
    var indicators = { mic: root.micInUse, camera: root.cameraInUse, unread: root.messages.unread }
    for (var i = 0; i < list.length; i++) {
      var s = list[i].snapshot()
      s.activities = activities
      s.indicators = indicators
      s.timer = { phase: root.timerState.phase, seconds: TimerLogic.remainingSec(root.timerState, root.timerNow) }
      s.recording = { active: root.recordingActive, since: root.recordingState.since }
      s.audio = { default: root.audioDefault, sinks: root.audioSinks }
      s.battery = { known: root.batteryKnown, percent: root.batteryPercent, status: root.batteryStatus }
      s.calendar = { events: root.calendarEvents.length, weekStart: calendar.weekStart,
                     weekOffset: calendar.weekOffset, loading: calendar.loading,
                     error: calendar.error }
      s.reminder = { count: root.reminderCount, activity: reminder.activity ? reminder.activity.active === true : false }
      s.shelf = { rows: root.shelfRows.length, busy: root.shelfBusy, loading: root.shelfLoading,
                  loaded: root.shelfLoaded, error: root.shelfError,
                  persist: root.settings.shelfPersist === true,
                  reverse: root.settings.shelfReverse === true }
      s.dnd = { on: root.dndOn, known: root.dndKnown, reason: root.dndReason,
                available: root.dndAvailable, error: root.dndError }
      s.system = { available: root.pageAvail.system === true, live: root.systemViewLive,
                   section: root.systemSection,
                   drivesEnabled: root.settings.driveActivity === true,
                   vpnEnabled: root.settings.vpnActivity === true,
                   drivesActive: drivesGlobal.active, drivesWatching: drivesGlobal.watching,
                   vpnActive: vpnGlobal.active, vpnPolling: vpnGlobal.polling }
      s.alertQueue = root.alertModel && root.alertModel.items ? root.alertModel.items.length : 0
      s.alertDismissed = root.alertModel && root.alertModel.dismissed ? Object.keys(root.alertModel.dismissed).length : 0
      out.push(s)
    }
    return JSON.stringify(out)
  }

  IpcHandler {
    target: "island"

    function toggle(): void { root.toggle() }
    function open(page: string): void { root.openPage(root.requestedPage(page)) }
    function close(): void { root.close() }
    function focus(): void { root.focusCard() }
    function state(): string { return root.stateJson() }
    // Same actions as the card's controls, e.g. `act media toggle`.
    // Seeking needs a position, which this call has no argument for, so it is
    // card-only (a 0 here would silently rewind the track).
    function act(id: string, action: string): string {
      if (action === "seek") return "unknown"
      return root.act(id, action, 0)
    }
    // Shows a sample alert: charging, bluetooth or mic.
    function preview(kind: string): string {
      if (kind === "timer") {
        root.timerStart(90)
        return "ok"
      }
      if (kind === "timer-hour") { root.timerStart(5400); return "ok" }
      return root.previewAlert(kind)
    }
  }
}

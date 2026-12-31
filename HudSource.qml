import QtQuick 6.11
import Quickshell
import Quickshell.Io
import Quickshell.Services.Pipewire
import "Audio.js" as Audio
import "Hud.js" as Hud
import "Osd.js" as Osd
import "SystemControls.js" as Controls

// Opt-in volume/brightness HUD for the Island (KTD8). Readers live in a Loader
// that is active only while the HUD is effective (the `hud` setting is on and
// the owner disabled `omarchy.osd`), so nothing runs otherwise. Volume reads
// come from PipeWire's default sink; brightness is re-read from sysfs on each
// udev backlight change event. Interactive writes are explicit page actions:
// wpctl / brightnessctl, followed by an authoritative readback. One write per
// kind is in flight at a time and rapid drags merge to the latest target.
Scope {
  id: src

  property bool effective: false
  // From the probe's power.backlights, e.g. "apple-panel-bl"; empty skips brightness.
  property string backlight: ""
  // Parent capability gates (probe tool availability); false hides controls.
  property bool volumeWritable: true
  property bool brightnessWritable: true
  // Interactive helper commands must finish within this deadline; a stalled
  // process is terminated (SIGTERM, then SIGKILL after killGrace) and its
  // readback fails so later writes are not blocked behind it.
  property int commandTimeout: 4000
  property int killGrace: 1000

  property var model: Hud.initial()
  property real now: Date.now()

  // The default output is tracked even while the local HUD is off, because
  // native Omarchy OSD volume feedback still needs its output type. PipeWire
  // device metadata distinguishes speakers, headphones, headsets and docks.
  readonly property var defaultSink: Pipewire.defaultAudioSink
  readonly property string defaultSinkName: String(src.defaultSink && src.defaultSink.name || "")
  readonly property string defaultOutputKind: {
    var sink = src.defaultSink
    var props = sink && sink.properties ? sink.properties : ({})
    return Audio.outputKind(src.defaultSinkName, {
      icon: String(props["device.icon_name"] || ""),
      label: String(props["device.description"] || (sink && sink.description) || ""),
      profile: String(props["device.profile.description"] || props["device.profile.name"] || ""),
      nick: String(props["node.nick"] || props["media.name"] || ""),
      formFactor: String(props["device.form_factor"] || "")
    })
  }
  readonly property string nativeSinkName: src.model && src.model.native
    ? String(src.model.native.audioSink || "") : ""
  readonly property string volumeOutputKind: src.nativeSinkName !== "" &&
    src.nativeSinkName !== src.defaultSinkName
    ? Audio.outputKind(src.nativeSinkName, ({}))
    : src.defaultOutputKind
  readonly property var outputIcon: Audio.outputIcon(src.volumeOutputKind)
  readonly property var activity: Hud.activity(src.model, src.now, src.outputIcon)
  readonly property bool nativeOsdOpen: !!(src.model && src.model.nativeShowing === true &&
    src.model.native && src.now < src.model.native.until)

  property var controls: Controls.initialHud()
  readonly property bool volumeAvailable: src.effective && src.volumeWritable &&
    Controls.available(src.controls, "volume")
  readonly property bool brightnessAvailable: src.effective && src.brightnessWritable &&
    src.backlight !== "" && Controls.available(src.controls, "brightness")
  readonly property int volumePct: Controls.displayPct(src.controls, "volume")
  readonly property bool volumeMuted: Controls.displayMuted(src.controls)
  readonly property string volumeError: src.controls.volume.error
  readonly property bool volumeBusy: Controls.busy(src.controls, "volume")
  readonly property int brightnessPct: Controls.displayPct(src.controls, "brightness")
  readonly property string brightnessError: src.controls.brightness.error
  readonly property bool brightnessBusy: Controls.busy(src.controls, "brightness")

  property var reader: readerLoader.item
  property bool expectBrightnessReadback: false

  // Tokens invalidate a late exit/readback after cancel, replaced backlight, or
  // an inactive page. Internal, kept on the Scope so loaders can reset them.
  property int _volumeToken: 0
  property int _brightnessToken: 0
  property int volumeWriteToken: 0
  property int volumeReadToken: 0
  property int brightnessWriteToken: 0
  property int brightnessReadToken: 0
  property int volumeWriteExit: 0
  property int volumeReadExit: 0
  property int brightnessWriteExit: 0
  property string volumeWriteOutText: ""
  property string volumeWriteErrText: ""
  property string volumeReadOutText: ""
  property string volumeReadErrText: ""
  property string brightnessWriteOutText: ""
  property string brightnessWriteErrText: ""
  property var volumeCommand: []
  property var brightnessCommand: []

  function applyConfirmed(reading) {
    var t = Date.now()
    src.model = Hud.step(src.model, reading, t)
    src.now = t
    src.armExpiry()
  }

  function ingest(reading) {
    var t = Date.now()
    var result = Controls.ingestReading(src.controls, reading, t)
    if (!result.accepted) return
    src.controls = result.model
    src.model = Hud.step(src.model, reading, t)
    src.now = t
    src.armExpiry()
  }

  function activeUntil() {
    if (src.model.nativeShowing && src.model.native)
      return src.now < src.model.native.until ? src.model.native.until : 0
    if (src.model.kind && src.now < src.model.until) return src.model.until
    return 0
  }

  function armExpiry() {
    var until = src.activeUntil()
    if (!until || until >= Number.MAX_SAFE_INTEGER) {
      expire.stop()
      return
    }
    expire.interval = Math.max(50, Math.min(2147483647, until - src.now + 20))
    expire.restart()
  }

  // Native OSD clone bridge: accepts Omarchy's osd JSON payload. Native
  // feedback displays even when the local interactive HUD setting is off.
  function showNativeOsd(payloadJson) {
    var t = Date.now()
    var parsed = Osd.parse(String(payloadJson || "{}"), t)
    if (!parsed) return false
    src.model = Hud.showNative(src.model, parsed, t)
    src.now = t
    src.armExpiry()
    return true
  }

  function closeNativeOsd() {
    var t = Date.now()
    src.model = Hud.closeNative(src.model)
    src.now = t
    src.armExpiry()
  }

  function dismissNativeForManual() {
    if (!src.model.nativeShowing) return
    var t = Date.now()
    src.model = Hud.dismissNative(src.model, t)
    src.now = t
    src.armExpiry()
  }

  // ---- Interactive requests: merge to newest, schedule a single write ----

  function requestVolume(fraction) {
    if (!src.effective || !src.volumeAvailable) return
    src.controls = Controls.requestVolume(src.controls, fraction, Date.now())
    src.dismissNativeForManual()
    src.scheduleVolume()
  }

  function requestVolumeBy(direction) {
    if (!src.effective || !src.volumeAvailable) return
    src.controls = Controls.stepVolume(src.controls, direction, Date.now())
    src.dismissNativeForManual()
    src.scheduleVolume()
  }

  function toggleMute() {
    if (!src.effective || !src.volumeAvailable) return
    src.controls = Controls.toggleMute(src.controls, Date.now())
    src.dismissNativeForManual()
    src.scheduleVolume()
  }

  function requestBrightness(fraction) {
    if (!src.effective || !src.brightnessAvailable) return
    src.controls = Controls.requestBrightness(src.controls, fraction, Date.now())
    src.dismissNativeForManual()
    src.scheduleBrightness()
  }

  function requestBrightnessBy(direction) {
    if (!src.effective || !src.brightnessAvailable) return
    src.controls = Controls.stepBrightness(src.controls, direction, Date.now())
    src.dismissNativeForManual()
    src.scheduleBrightness()
  }

  function failStalledProcess(kind, message, proc, killTimer) {
    var now = Date.now()
    if (kind === "volume") {
      src._volumeToken += 1
      src.controls = Controls.failReadback(src.controls, "volume", message, now)
    } else {
      src._brightnessToken += 1
      src.expectBrightnessReadback = false
      src.controls = Controls.failReadback(src.controls, "brightness", message, now)
    }
    if (proc.running) proc.running = false
    killTimer.restart()
  }

  function cancelRequest(kind) {
    if (kind === "volume") {
      src._volumeToken += 1
      volumeDue.stop()
      volumeWriteStall.stop()
      volumeReadStall.stop()
      if (volumeWriteProc.running) {
        volumeWriteProc.running = false
        volumeWriteKill.restart()
      }
      if (volumeReadProc.running) {
        volumeReadProc.running = false
        volumeReadKill.restart()
      }
      src.controls = Controls.cancel(src.controls, "volume")
      if (src.effective && src.volumeWritable && Controls.available(src.controls, "volume") &&
          src.reader && src.reader.audioReady()) {
        src.beginVolumeReadback()
      }
      return
    }
    if (kind === "brightness") {
      src._brightnessToken += 1
      src.expectBrightnessReadback = false
      brightnessDue.stop()
      brightnessWriteStall.stop()
      if (brightnessWriteProc.running) {
        brightnessWriteProc.running = false
        brightnessWriteKill.restart()
      }
      src.controls = Controls.cancel(src.controls, "brightness")
      if (src.effective && src.brightnessWritable && src.backlight !== "" && src.reader) {
        src.beginBrightnessReadback()
      }
    }
  }

  function scheduleVolume() {
    volumeDue.stop()
    if (!src.effective || !src.volumeWritable) return
    if (volumeWriteProc.running || volumeReadProc.running) return
    var delay = Controls.dueDelay(src.controls, "volume", Date.now())
    if (delay < 0) return
    volumeDue.interval = delay
    volumeDue.restart()
  }

  function pumpVolume() {
    if (!src.effective || !src.volumeWritable) return
    if (volumeWriteProc.running || volumeReadProc.running) return
    if (Controls.dueDelay(src.controls, "volume", Date.now()) !== 0) return
    var result = Controls.beginWrite(src.controls, "volume", Date.now())
    src.controls = result.model
    var write = result.write
    if (!write) return
    src._volumeToken += 1
    src.volumeWriteToken = src._volumeToken
    if (write.op === "volume") src.volumeCommand = Controls.volumeWriteArgv(write.pct)
    else src.volumeCommand = Controls.muteWriteArgv(write.muted)
    volumeWriteKill.stop()
    volumeWriteProc.running = true
    volumeWriteStall.restart()
  }

  function finishVolumeWrite() {
    if (src.volumeWriteToken !== src._volumeToken) {
      src.scheduleVolume()
      return
    }
    var exitCode = src.volumeWriteExit
    var out = src.volumeWriteOutText
    var err = src.volumeWriteErrText
    var ok = exitCode === 0
    var message = ok ? "" : Controls.errorText(err, out, exitCode, "Volume write failed")
    src.controls = Controls.completeWrite(src.controls, "volume", ok, message, Date.now())
    src.beginVolumeReadback()
  }

  function beginVolumeReadback() {
    src._volumeToken += 1
    src.volumeReadToken = src._volumeToken
    volumeReadKill.stop()
    volumeReadProc.running = true
    volumeReadStall.restart()
  }

  function finishVolumeReadback() {
    if (src.volumeReadToken !== src._volumeToken) {
      src.scheduleVolume()
      return
    }
    var exitCode = src.volumeReadExit
    var out = src.volumeReadOutText
    var err = src.volumeReadErrText
    if (exitCode === 0) {
      var parsed = Controls.parseWpctlVolume(out)
      if (parsed.ok) {
        var reading = { kind: "volume", value: parsed.value, muted: parsed.muted }
        var result = Controls.finishReadback(src.controls, "volume", reading, Date.now())
        src.controls = result.model
        if (result.ok) src.applyConfirmed(reading)
        src.scheduleVolume()
        return
      }
      src.controls = Controls.failReadback(src.controls, "volume",
        parsed.error, Date.now())
    } else {
      src.controls = Controls.failReadback(src.controls, "volume",
        Controls.errorText(err, out, exitCode, "Could not read back volume"), Date.now())
    }
    src.scheduleVolume()
  }

  function scheduleBrightness() {
    brightnessDue.stop()
    if (!src.effective || !src.brightnessWritable || src.backlight === "") return
    if (brightnessWriteProc.running || src.expectBrightnessReadback) return
    var delay = Controls.dueDelay(src.controls, "brightness", Date.now())
    if (delay < 0) return
    brightnessDue.interval = delay
    brightnessDue.restart()
  }

  function pumpBrightness() {
    if (!src.effective || !src.brightnessWritable || src.backlight === "") return
    if (brightnessWriteProc.running || src.expectBrightnessReadback) return
    if (Controls.dueDelay(src.controls, "brightness", Date.now()) !== 0) return
    var result = Controls.beginWrite(src.controls, "brightness", Date.now())
    src.controls = result.model
    var write = result.write
    if (!write) return
    var argv = Controls.brightnessWriteArgv(src.backlight, write.pct)
    if (argv.length === 0) {
      src.controls = Controls.failReadback(src.controls, "brightness",
        "Invalid backlight name", Date.now())
      return
    }
    src._brightnessToken += 1
    src.brightnessWriteToken = src._brightnessToken
    src.brightnessCommand = argv
    brightnessWriteKill.stop()
    brightnessWriteProc.running = true
    brightnessWriteStall.restart()
  }

  function finishBrightnessWrite() {
    if (src.brightnessWriteToken !== src._brightnessToken) {
      src.scheduleBrightness()
      return
    }
    var exitCode = src.brightnessWriteExit
    var out = src.brightnessWriteOutText
    var err = src.brightnessWriteErrText
    var ok = exitCode === 0
    var message = ok ? "" : Controls.errorText(err, out, exitCode, "Brightness write failed")
    src.controls = Controls.completeWrite(src.controls, "brightness", ok, message, Date.now())
    src.beginBrightnessReadback()
  }

  function beginBrightnessReadback() {
    src._brightnessToken += 1
    src.brightnessReadToken = src._brightnessToken
    src.expectBrightnessReadback = true
    if (!src.reader || !src.reader.reloadBrightness()) {
      src.expectBrightnessReadback = false
      src.controls = Controls.failReadback(src.controls, "brightness",
        "Brightness could not be read back", Date.now())
      src.scheduleBrightness()
    }
  }

  function finishBrightnessReadback(value, max) {
    if (!src.expectBrightnessReadback) return
    src.expectBrightnessReadback = false
    var reading = { kind: "brightness", value: value, max: max }
    var result = Controls.finishReadback(src.controls, "brightness", reading, Date.now())
    src.controls = result.model
    if (result.ok) src.applyConfirmed(reading)
    src.scheduleBrightness()
  }

  function failBrightnessReadback(message) {
    if (!src.expectBrightnessReadback) return
    src.expectBrightnessReadback = false
    src.controls = Controls.failReadback(src.controls, "brightness", message, Date.now())
    src.scheduleBrightness()
  }

  function stopWrites() {
    src._volumeToken += 1
    src._brightnessToken += 1
    src.expectBrightnessReadback = false
    volumeDue.stop()
    brightnessDue.stop()
    volumeWriteDone.stop()
    volumeReadDone.stop()
    brightnessWriteDone.stop()
    volumeWriteStall.stop()
    volumeReadStall.stop()
    brightnessWriteStall.stop()
    if (volumeWriteProc.running) {
      volumeWriteProc.running = false
      volumeWriteKill.restart()
    }
    if (volumeReadProc.running) {
      volumeReadProc.running = false
      volumeReadKill.restart()
    }
    if (brightnessWriteProc.running) {
      brightnessWriteProc.running = false
      brightnessWriteKill.restart()
    }
  }

  onEffectiveChanged: {
    if (!src.effective) {
      src.stopWrites()
      src.controls = Controls.initialHud()
      if (src.nativeOsdOpen) src.armExpiry()
      else {
        expire.stop()
        src.model = Hud.initial()
      }
    }
  }

  onBacklightChanged: {
    src._brightnessToken += 1
    src.expectBrightnessReadback = false
    brightnessDue.stop()
    brightnessWriteStall.stop()
    if (brightnessWriteProc.running) {
      brightnessWriteProc.running = false
      brightnessWriteKill.restart()
    }
    var fresh = Controls.initialHud()
    fresh.volume = src.controls.volume
    src.controls = fresh
    if (src.effective && src.brightnessWritable && src.backlight !== "") {
      src.scheduleBrightness()
    }
  }

  PwObjectTracker { objects: src.defaultSink ? [src.defaultSink] : [] }

  // Redraw once the active local flash or native OSD has run out.
  Timer {
    id: expire
    repeat: false
    onTriggered: {
      var t = Date.now()
      src.now = t
      if (src.model.nativeShowing && src.model.native && !(t < src.model.native.until))
        src.model = Hud.closeNative(src.model)
      src.armExpiry()
    }
  }

  // ---- Interactive writers/readback (only run on explicit requests) ----

  Timer {
    id: volumeDue
    repeat: false
    onTriggered: src.pumpVolume()
  }
  Timer {
    id: brightnessDue
    repeat: false
    onTriggered: src.pumpBrightness()
  }
  Timer { id: volumeWriteDone; interval: 0; onTriggered: src.finishVolumeWrite() }
  Timer { id: volumeReadDone; interval: 0; onTriggered: src.finishVolumeReadback() }
  Timer { id: brightnessWriteDone; interval: 0; onTriggered: src.finishBrightnessWrite() }

  Timer {
    id: volumeWriteStall
    interval: Math.max(100, src.commandTimeout)
    onTriggered: {
      if (volumeWriteProc.running && src.volumeWriteToken === src._volumeToken)
        src.failStalledProcess("volume", "Volume write timed out", volumeWriteProc, volumeWriteKill)
    }
  }
  Timer { id: volumeWriteKill; interval: Math.max(50, src.killGrace); onTriggered: if (volumeWriteProc.running) volumeWriteProc.signal(9) }
  Timer {
    id: volumeReadStall
    interval: Math.max(100, src.commandTimeout)
    onTriggered: {
      if (volumeReadProc.running && src.volumeReadToken === src._volumeToken)
        src.failStalledProcess("volume", "Volume readback timed out", volumeReadProc, volumeReadKill)
    }
  }
  Timer { id: volumeReadKill; interval: Math.max(50, src.killGrace); onTriggered: if (volumeReadProc.running) volumeReadProc.signal(9) }
  Timer {
    id: brightnessWriteStall
    interval: Math.max(100, src.commandTimeout)
    onTriggered: {
      if (brightnessWriteProc.running && src.brightnessWriteToken === src._brightnessToken)
        src.failStalledProcess("brightness", "Brightness write timed out", brightnessWriteProc, brightnessWriteKill)
    }
  }
  Timer { id: brightnessWriteKill; interval: Math.max(50, src.killGrace); onTriggered: if (brightnessWriteProc.running) brightnessWriteProc.signal(9) }

  Process {
    id: volumeWriteProc
    command: src.volumeCommand
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.volumeWriteOutText = String(text || "")
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.volumeWriteErrText = String(text || "")
    }
    onExited: function(exitCode, exitStatus) {
      volumeWriteStall.stop()
      volumeWriteKill.stop()
      src.volumeWriteExit = exitCode
      volumeWriteDone.restart()
    }
  }
  Process {
    id: volumeReadProc
    command: Controls.volumeReadArgv()
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.volumeReadOutText = String(text || "")
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.volumeReadErrText = String(text || "")
    }
    onExited: function(exitCode, exitStatus) {
      volumeReadStall.stop()
      volumeReadKill.stop()
      src.volumeReadExit = exitCode
      volumeReadDone.restart()
    }
  }
  Process {
    id: brightnessWriteProc
    command: src.brightnessCommand
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.brightnessWriteOutText = String(text || "")
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: src.brightnessWriteErrText = String(text || "")
    }
    onExited: function(exitCode, exitStatus) {
      brightnessWriteStall.stop()
      brightnessWriteKill.stop()
      src.brightnessWriteExit = exitCode
      brightnessWriteDone.restart()
    }
  }

  Loader {
    id: readerLoader
    active: src.effective

    sourceComponent: Item {
      id: readers

      readonly property var sink: Pipewire.defaultAudioSink
      readonly property var audio: readers.sink && readers.sink.audio ? readers.sink.audio : null

      function audioReady() {
        return readers.audio !== null && readers.sink !== null && readers.sink.ready === true
      }

      function readVolume() {
        if (!readers.audio || !readers.sink.ready) return
        src.ingest({ kind: "volume", value: Number(readers.audio.volume), muted: readers.audio.muted === true })
      }

      Connections {
        target: readers.audio
        function onVolumeChanged() { readers.readVolume() }
        function onMutedChanged() { readers.readVolume() }
      }
      Connections {
        target: readers.sink
        function onReadyChanged() { readers.readVolume() }
      }
      Component.onCompleted: readers.readVolume()

      // ---- backlight ----
      readonly property string base: src.backlight !== "" ? "/sys/class/backlight/" + src.backlight + "/" : ""

      // FileView.reload() loads asynchronously, so the value is read in
      // onLoaded; reading text() right after reload() returns the previous
      // contents (seen live: every level lagged one change behind). The first
      // load is the baseline (Hud.js never flashes the first reading).
      // max_brightness never changes, so it is loaded once.
      function ingestBrightness() {
        var v = parseInt(brightFile.text(), 10)
        var m = parseInt(maxFile.text(), 10)
        if (isFinite(v) && isFinite(m) && m > 0) src.ingest({ kind: "brightness", value: v, max: m })
      }

      function reloadBrightness() {
        if (readers.base === "") return false
        brightFile.reload()
        return true
      }

      function acceptBrightnessReadback() {
        var v = parseInt(brightFile.text(), 10)
        var m = parseInt(maxFile.text(), 10)
        if (isFinite(v) && isFinite(m) && m > 0) src.finishBrightnessReadback(v, m)
        else src.failBrightnessReadback("Brightness could not be read back")
      }

      FileView { id: maxFile; path: readers.base !== "" ? readers.base + "max_brightness" : ""; blockLoading: true; printErrors: false }
      FileView {
        id: brightFile
        path: readers.base !== "" ? readers.base + "brightness" : ""
        printErrors: false
        onLoaded: {
          if (src.expectBrightnessReadback && src.brightnessReadToken === src._brightnessToken) {
            readers.acceptBrightnessReadback()
          } else {
            readers.ingestBrightness()
          }
        }
      }

      // A backlight write emits a udev "change" event on this hardware
      // (checked live on omarchy-max), so no polling is needed.
      Process {
        running: readers.base !== ""
        command: ["/usr/bin/udevadm", "monitor", "--udev", "--subsystem-match=backlight"]
        stdout: SplitParser {
          onRead: function(line) { if (line.indexOf(" change ") >= 0) brightFile.reload() }
        }
      }
    }
  }
}

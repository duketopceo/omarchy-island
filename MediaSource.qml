import QtQuick 6.11
import Quickshell
import Quickshell.Io
import Quickshell.Services.Mpris
import "Media.js" as Media
import "Lyrics.js" as Lyrics

// MPRIS media for the Island (KTD5). Maps Quickshell's MprisPlayer objects to
// plain records for Media.js, remembers when each player last played, writes
// transport/mode/seek actions to the real MPRIS player, and owns the opt-in
// lyrics lookup.
//
// Lyrics are requested only when lyricsEnabled is injected true, a track
// exists, and the card is shown. Lyrics and its memory cache live only in
// lyricsSession; nothing is written to disk. The helper is killed on hide,
// track change, disable, seek, and timeout; Lyrics.js generation checks
// discard stale responses.
Scope {
  id: src

  property bool enabled: false
  // The owner's "Load album art from the web" setting (Media.artUrl).
  property bool webArt: true
  // True while some window's card is shown; position is ticked only then and
  // lyrics lookups are cancelled while hidden.
  property bool cardShown: false
  // Injected opt-in preference (Settings.lyrics). Default false: no lookup.
  property bool lyricsEnabled: false

  // dbusName -> ms when last seen playing.
  property var lastPlayedAt: ({})
  // The player chosen last time, kept across refreshes (KTD5). Mutated in
  // place, never reassigned, so `chosen` does not depend on its own write.
  property var hold: ({ name: "" })
  property real now: Date.now()

  readonly property var mprisPlayers: Mpris.players ? Mpris.players.values : []
  readonly property var records: src.toRecords(src.mprisPlayers, src.now)
  readonly property var chosen: src.enabled ? Media.pick(src.records, src.hold.name, src.lastPlayedAt, src.now) : null
  property bool initialized: false
  onChosenChanged: if (src.initialized) src.handleChosen()

  // ---- position anchor (monotonic clock + rate-aware interpolation) ----
  property var clock: Media.createClock(Date.now())
  property real monoMs: 0
  property var anchor: null
  property var anchorState: ({ reportedMs: -1, pending: null })

  readonly property real positionSeconds: {
    var p = src.chosen
    if (!p) return 0
    var a = src.anchor
    if (!a || a.trackKey !== Media.anchorKey(p)) {
      var reported = Number(p.position)
      return isFinite(reported) && reported > 0 ? reported : 0
    }
    return Media.positionAt(a, src.monoMs, Media.durationMs(p.length)) / 1000
  }

  // ---- opt-in lyrics ----
  property var lyricsSession: Lyrics.createSession()
  property var lyricsRequest: null
  property var lyricsProc: null
  readonly property var lyricsMeta: src.chosen ? Lyrics.metaFromPlayer(src.chosen) : null
  readonly property string lyricsTrackKey: src.lyricsMeta ? Lyrics.trackKey(src.lyricsMeta) : ""
  readonly property bool hasLyricsTrack: src.chosen !== null && src.lyricsTrackKey !== ""
  readonly property int lyricsActiveIndex: Lyrics.activeIndex(src.lyricsSession.lyrics, Math.round(src.positionSeconds * 1000))
  readonly property var lyricsView: Media.lyricsView(src.lyricsEnabled, src.hasLyricsTrack, src.lyricsSession, src.lyricsActiveIndex)
  readonly property string lyricsState: src.lyricsView.state
  readonly property string lyricsHelperPath: decodeURIComponent(Qt.resolvedUrl("bin/island-lyrics").toString().replace("file://", ""))

  readonly property var activity: Media.activity(src.chosen, src.now, src.webArt, src.positionSeconds)

  Component.onCompleted: {
    src.clock = Media.createClock(Date.now())
    src.monoMs = 0
    src.initialized = true
    src.handleChosen()
  }
  onLyricsEnabledChanged: if (src.initialized) {
    if (src.lyricsEnabled) src.syncLyrics()
    else src.disableLyrics()
  }
  onCardShownChanged: if (src.initialized) {
    if (src.cardShown) {
      // Resume immediately after a hide: advance the monotonic clock and
      // resync both position and any interrupted lyrics lookup.
      src.touch()
      src.handleChosen()
    } else {
      src.syncLyrics()
    }
  }

  function touch() {
    var t = Date.now()
    src.now = t === src.now ? src.now + 0.001 : t
  }

  // Advance the monotonic clock. Wall-clock steps backwards never reduce monoMs.
  function monoNow() {
    var adv = Media.advanceClock(src.clock, Date.now())
    src.clock = adv.clock
    src.monoMs = adv.monoMs
    return adv.monoMs
  }

  // Reads each player's properties inside the `records` binding, so a play,
  // pause, track, mode, rate or seek change re-evaluates it. lastPlayedAt is
  // mutated in place, never reassigned, so the binding does not depend on its
  // own write.
  function toRecords(list, t) {
    var out = []
    var seen = src.lastPlayedAt
    for (var i = 0; i < list.length; i++) {
      var p = list[i]
      if (!p) continue
      var name = String(p.dbusName || "")
      if (p.isPlaying) seen[name] = t
      out.push({
        dbusName: name,
        identity: String(p.identity || ""),
        desktopEntry: String(p.desktopEntry || ""),
        album: String(p.trackAlbum || ""),
        title: String(p.trackTitle || ""),
        artist: String(p.trackArtist || ""),
        artUrl: String(p.trackArtUrl || ""),
        playing: p.isPlaying === true,
        length: Number(p.length) || 0,
        position: Number(p.position) || 0,
        canControl: p.canControl === true,
        canSeek: p.canSeek === true,
        canGoNext: p.canGoNext === true,
        canGoPrevious: p.canGoPrevious === true,
        canTogglePlaying: p.canTogglePlaying === true,
        shuffle: p.shuffle === true,
        shuffleSupported: p.shuffleSupported === true,
        loopState: Number(p.loopState),
        loopSupported: p.loopSupported === true,
        rate: Number(p.rate) || 1,
        minRate: Number(p.minRate),
        maxRate: Number(p.maxRate),
        positionSupported: p.positionSupported !== false
      })
    }
    return out
  }

  function player() {
    if (!src.chosen) return null
    var list = src.mprisPlayers
    for (var i = 0; i < list.length; i++) if (list[i] && String(list[i].dbusName) === src.chosen.dbusName) return list[i]
    return null
  }

  function handleChosen() {
    var p = src.chosen
    if (!p) {
      src.hold.name = ""
      src.anchor = null
      src.anchorState = { reportedMs: -1, pending: null }
      src.syncLyrics()
      return
    }
    src.hold.name = p.dbusName
    var now = src.monoNow()
    var res = Media.reconcileAnchor(src.anchor, p, now, src.anchorState)
    src.anchor = res.anchor
    src.anchorState = { reportedMs: res.reportedMs, pending: res.pending }
    src.syncLyrics()
  }

  // ---- real MPRIS writes ----
  // Unsupported actions return false before touching the player. Displayed
  // mode/rate state comes from the player's reported properties (refreshed by
  // touch), never from an optimistic local override, so a failed write leaves
  // the UI equal to what the player reports.

  function writeMedia(action, value) {
    if (!src.chosen) return false
    var plan = Media.writePlan(src.chosen, action, value)
    if (!plan) return false
    var p = src.player()
    if (!p) return false
    try {
      if (plan.field === "shuffle") p.shuffle = plan.value === true
      else if (plan.field === "loopState") p.loopState = plan.value
      else if (plan.field === "rate") p.rate = plan.value
      else if (plan.field === "transport") {
        if (plan.value === "toggle") p.togglePlaying()
        else if (plan.value === "next") p.next()
        else if (plan.value === "previous") p.previous()
      } else {
        return false
      }
    } catch (e) {
      return false
    }
    src.monoNow()
    src.touch()
    src.handleChosen()
    return true
  }

  function toggle() { return src.writeMedia("toggle") }
  function next() { return src.writeMedia("next") }
  function previous() { return src.writeMedia("previous") }
  function cycleShuffle() { return src.writeMedia("shuffle") }
  function setShuffle(value) { return src.writeMedia("shuffle", value) }
  function cycleLoop() { return src.writeMedia("loop") }
  function setLoop(value) { return src.writeMedia("loop", value) }
  function cycleRate() { return src.writeMedia("rate") }
  function setRate(value) { return src.writeMedia("rate", value) }

  // Absolute seek in seconds (clamped to [0, length]), matching Media.seekTarget
  // and the existing HomeView/Island callers.
  function seek(seconds) {
    if (!src.chosen) return false
    var plan = Media.writePlan(src.chosen, "seek", Number(seconds))
    if (!plan) return false
    var p = src.player()
    if (!p) return false
    var now = src.monoNow()
    var targetMs = plan.value * 1000
    var dur = Media.durationMs(src.chosen.length)
    var key = Media.anchorKey(src.chosen)
    var rate = Media.effectiveRate(src.chosen)
    var base = src.anchor && src.anchor.trackKey === key
      ? src.anchor
      : Media.createAnchor(key, targetMs, now, src.chosen.playing, rate, dur)
    try {
      p.position = plan.value
    } catch (e) {
      return false
    }
    src.anchor = Media.applyEvent(base, {
      type: "seek", trackKey: key, positionMs: targetMs,
      playing: src.chosen.playing, rate: rate
    }, now, dur)
    src.anchorState = {
      reportedMs: src.anchorState ? src.anchorState.reportedMs : -1,
      pending: { targetMs: targetMs, at: now }
    }
    try { p.positionChanged() } catch (e) {}
    src.touch()
    src.lyricsAfterSeek()
    return true
  }

  // Single action dispatch for parent wiring. shuffle/loop/rate cycle (their
  // value is ignored so a real-typed zero from onAct still means "next mode");
  // use setShuffle/setLoop/setRate for explicit values.
  function act(action, value) {
    var a = String(action)
    if (a === "toggle") return src.toggle()
    if (a === "next") return src.next()
    if (a === "previous") return src.previous()
    if (a === "seek") return src.seek(Number(value))
    if (a === "shuffle") return src.cycleShuffle()
    if (a === "loop") return src.cycleLoop()
    if (a === "rate") return src.cycleRate()
    return false
  }

  // ---- lyrics orchestration ----
  // Only one helper process exists at a time. Each request carries its
  // generation/trackKey; responses are delivered through Lyrics.accept, which
  // discards stale or disabled answers. No files are written.

  function disableLyrics() {
    src.killLyrics()
    var s = src.lyricsSession
    if (!s) return
    var hasCache = false
    if (s.cache) for (var k in s.cache) if (Object.prototype.hasOwnProperty.call(s.cache, k)) { hasCache = true; break }
    var desiredKey = src.lyricsMeta ? Lyrics.trackKey(src.lyricsMeta) : ""
    if (s.enabled || s.lyrics !== null || s.pending !== null || s.trackKey !== desiredKey || hasCache) {
      src.lyricsSession = Lyrics.configure(s, false, src.lyricsMeta).session
    }
  }

  function killLyrics() {
    lyricsTimeout.stop()
    lyricsTimeout.request = null
    var proc = src.lyricsProc
    src.lyricsProc = null
    src.lyricsRequest = null
    if (!proc) return
    proc.request = null
    proc.finished = true
    try {
      if (proc.running) {
        proc.signal(15)
        proc.running = false
      }
    } catch (e) {}
    proc.destroy()
  }

  function syncLyrics() {
    if (!src.lyricsEnabled) {
      src.disableLyrics()
      return
    }
    // Hidden card: cancel any in-flight helper. Keep already-answered track
    // lyrics in memory; if the track changed while hidden, invalidate the old
    // generation now and discard the request until the card is shown again.
    if (!src.cardShown) {
      src.killLyrics()
      var hs = src.lyricsSession
      if (!hs || !hs.enabled) return
      if (!src.hasLyricsTrack) {
        if (hs.trackKey !== "" || hs.lyrics !== null || hs.pending !== null) {
          src.lyricsSession = Lyrics.configure(hs, true, null).session
        }
        return
      }
      if (hs.trackKey !== src.lyricsTrackKey) {
        var hiddenRes = Lyrics.configure(hs, true, src.lyricsMeta)
        src.lyricsSession = hiddenRes.session
      }
      return
    }
    if (!src.hasLyricsTrack) {
      src.killLyrics()
      var es = src.lyricsSession
      if (es && (es.enabled || es.trackKey !== "" || es.lyrics !== null || es.pending !== null)) {
        src.lyricsSession = Lyrics.configure(es, true, null).session
      }
      return
    }
    var s = src.lyricsSession
    var key = src.lyricsTrackKey
    if (s.enabled && s.trackKey === key) {
      if (s.pending) {
        if (src.lyricsRequest && src.lyricsRequest.generation === s.pending.generation) return
        // Pending was cancelled by a hide; start a fresh generation (uses the
        // in-memory cache when this track was answered before).
        src.killLyrics()
        var resumed = Lyrics.seek(s, src.lyricsMeta)
        src.lyricsSession = resumed.session
        if (resumed.request) src.startLyrics(resumed.request)
        return
      }
      if (s.lyrics) return
      src.killLyrics()
      var retry = Lyrics.seek(s, src.lyricsMeta)
      src.lyricsSession = retry.session
      if (retry.request) src.startLyrics(retry.request)
      return
    }
    src.killLyrics()
    var res = Lyrics.configure(s, true, src.lyricsMeta)
    src.lyricsSession = res.session
    if (res.request) src.startLyrics(res.request)
  }

  function lyricsAfterSeek() {
    if (!src.lyricsEnabled || !src.cardShown || !src.hasLyricsTrack) {
      src.killLyrics()
      return
    }
    if (!src.lyricsSession.enabled) {
      src.syncLyrics()
      return
    }
    src.killLyrics()
    var res = Lyrics.seek(src.lyricsSession, src.lyricsMeta)
    src.lyricsSession = res.session
    if (res.request) src.startLyrics(res.request)
  }

  function startLyrics(req) {
    if (!req) return
    src.killLyrics()
    var proc = lyricsProcessComponent.createObject(src, {
      request: req,
      onDone: function(r, code, out) { src.lyricsProcessFinished(r, code, out) }
    })
    if (!proc) {
      src.deliverLyrics(req, { status: "unavailable", synced: false, lines: [], error: "helper-start" })
      return
    }
    proc.command = [src.lyricsHelperPath].concat(req.args)
    src.lyricsProc = proc
    src.lyricsRequest = req
    lyricsTimeout.interval = Number(req.timeoutMs) || Lyrics.LOOKUP_TIMEOUT_MS
    lyricsTimeout.request = req
    lyricsTimeout.restart()
    proc.running = true
  }

  function deliverLyrics(req, payload) {
    if (!req) return
    var res = Lyrics.accept(src.lyricsSession, req.generation, req.trackKey, payload)
    if (res.accepted) src.lyricsSession = res.session
  }

  function lyricsProcessFinished(req, exitCode, out) {
    if (src.lyricsRequest !== req) return
    src.lyricsProc = null
    src.lyricsRequest = null
    lyricsTimeout.stop()
    lyricsTimeout.request = null
    var payload = exitCode === 0
      ? out
      : ({ status: "unavailable", synced: false, lines: [], error: "helper-exit" })
    src.deliverLyrics(req, payload)
  }

  Timer {
    id: lyricsTimeout
    repeat: false
    interval: Lyrics.LOOKUP_TIMEOUT_MS
    property var request: null
    onTriggered: {
      var req = lyricsTimeout.request
      if (!req || src.lyricsRequest !== req) return
      src.killLyrics()
      src.deliverLyrics(req, { status: "unavailable", synced: false, lines: [], error: "timeout" })
    }
  }

  Component {
    id: lyricsProcessComponent
    Process {
      id: proc
      property var request: null
      property var onDone: null
      property string stdoutText: ""
      property bool stdoutDone: false
      property bool exited: false
      property int exitCode: -1
      property bool finished: false
      stdout: StdioCollector {
        waitForEnd: true
        onStreamFinished: {
          proc.stdoutText = text
          proc.stdoutDone = true
          proc.finishIfReady()
        }
      }
      stderr: StdioCollector { waitForEnd: true }
      onExited: function(exitCode) {
        proc.exitCode = exitCode
        proc.exited = true
        proc.finishIfReady()
      }
      function finishIfReady() {
        if (proc.finished || !proc.exited || !proc.stdoutDone) return
        proc.finished = true
        var req = proc.request
        var out = proc.stdoutText
        var code = proc.exitCode
        var done = proc.onDone
        proc.request = null
        proc.onDone = null
        proc.destroy()
        if (req && done) done(req, code, out)
      }
    }
  }

  // Quickshell does not emit position changes by itself: tick once a second
  // while a card is shown and the player plays. The paused-grace window is
  // re-checked by the slower tick below.
  Timer {
    interval: 1000
    running: src.enabled && src.cardShown && src.chosen !== null && src.chosen.playing
    repeat: true
    onTriggered: {
      var p = src.player()
      if (p) p.positionChanged()
      src.monoNow()
      src.touch()
      src.handleChosen()
    }
  }
  // With no players there is no paused-grace window to expire.
  Timer {
    interval: 30000
    running: src.enabled && src.mprisPlayers.length > 0
    repeat: true
    onTriggered: {
      src.monoNow()
      src.touch()
      src.handleChosen()
    }
  }
}

// Pure logic for the Island's media activity (MPRIS players).
// ES5, no Qt types: MediaSource.qml maps Mpris.players to plain objects and
// renders what activity() returns; node tests load it with require().
//
// A player is { dbusName, identity, title, artist, album, artUrl, playing,
// length, position, canControl, canSeek, canGoNext, canGoPrevious,
// canTogglePlaying, shuffle, shuffleSupported, loopState, loopSupported, rate,
// minRate, maxRate, positionSupported } with times in seconds. lastPlayedAt maps
// dbusName -> ms epoch when it was last seen playing.
//
// Controls are gated by what the player advertises: shuffle/loop/rate are
// exposed only when the matching capability is true. There is no favorite
// action because MPRIS has no interoperable favorite operation.

var PAUSE_GRACE_MS = 600000
var PRIORITY = 65

// Position anchor tolerances (milliseconds).
var ANCHOR_SAMPLE_TOLERANCE_MS = 400
var SEEK_SETTLE_MS = 3000
var SEEK_TOLERANCE_MS = 1200
var MAX_ANCHOR_RATE = 16

var RATE_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2]
var LOOP_CYCLE = ["none", "playlist", "track"]
var LOOP_VALUES = { none: 0, track: 1, playlist: 2 }
var LOOP_LABELS = { none: "Off", playlist: "Playlist", track: "Track" }

// Nerd Font Material Design glyphs (plane 15).
var GLYPHS = {
  play: cp(0xF040A),   // nf-md-play
  pause: cp(0xF03E4)   // nf-md-pause
}

function cp(n) {
  n -= 0x10000
  return String.fromCharCode(0xD800 + (n >> 10), 0xDC00 + (n & 0x3FF))
}

function eligible(p, lastPlayedAt, now) {
  if (p.playing) return true
  var t = lastPlayedAt && lastPlayedAt[p.dbusName]
  return typeof t === "number" && now - t <= PAUSE_GRACE_MS
}

// The player to show: held (while eligible), else a playing one, else the most
// recently paused one inside the grace window, else null.
function pick(players, heldName, lastPlayedAt, now) {
  var i, p
  players = players || []
  if (heldName) {
    for (i = 0; i < players.length; i++) {
      if (players[i].dbusName === heldName && eligible(players[i], lastPlayedAt, now)) return players[i]
    }
  }
  for (i = 0; i < players.length; i++) if (players[i].playing) return players[i]
  var best = null, bestAt = -1
  for (i = 0; i < players.length; i++) {
    p = players[i]
    if (!eligible(p, lastPlayedAt, now)) continue
    var t = lastPlayedAt[p.dbusName]
    if (t > bestAt) { best = p; bestAt = t }
  }
  return best
}

var ART_MAX = 2048

// Art URLs the card may load: local file: and data: always (scheme is
// case-insensitive); https: only when allowWeb is true, and never with
// credentials in the URL, an empty host, or a loopback or IP-literal host
// (art is for display, not for probing the local network).
function artUrl(url, allowWeb) {
  if (typeof url !== "string" || url === "" || url.length > ART_MAX) return ""
  if (/^(file|data):/i.test(url)) return url
  if (allowWeb !== true) return ""
  var m = /^https:\/\/([^\/?#]*)/i.exec(url)
  if (!m) return ""
  var auth = m[1]
  if (auth === "" || auth.indexOf("@") >= 0) return ""
  var host = auth.replace(/:\d*$/, "").toLowerCase()
  if (host === "" || host === "localhost" || host.charAt(0) === "[" || /^\d+(\.\d+){3}$/.test(host)) return ""
  return url
}

function fmt(seconds) {
  var s = Math.floor(Number(seconds))
  if (isNaN(s) || s < 0) s = 0
  var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  var ss = (sec < 10 ? "0" : "") + sec
  if (h > 0) return h + ":" + (m < 10 ? "0" : "") + m + ":" + ss
  return m + ":" + ss
}

// Time left as "-M:SS", or "" when the length is unknown.
function fmtRemaining(position, length) {
  var len = Number(length)
  if (!(len > 0)) return ""
  var left = Math.max(0, len - Math.max(0, Number(position) || 0))
  return "-" + fmt(left)
}

function seekTarget(fraction, length) {
  if (!(length > 0)) return 0
  return Math.min(length, Math.max(0, fraction * length))
}

// Clamp an absolute seek position in seconds to [0, length].
function seekSeconds(seconds, length) {
  var len = Number(length)
  var t = Number(seconds)
  if (!(len > 0) || !isFinite(t)) return 0
  return Math.min(len, Math.max(0, t))
}

function finite(v, fallback) {
  var n = Number(v)
  return isFinite(n) ? n : fallback
}

// ---- capabilities ----

// What the selected player lets the Island control. A player with
// canControl=false advertises nothing writable; each optional capability must
// be explicitly true. Rate control exists when the advertised range is a valid
// non-degenerate interval (MPRIS players without rate control report 1..1).
function capabilities(player) {
  var p = player && typeof player === "object" ? player : {}
  var controlled = p.canControl !== false
  var minRate = Number(p.minRate)
  var maxRate = Number(p.maxRate)
  var rateRange = isFinite(minRate) && isFinite(maxRate) && minRate > 0 && maxRate > minRate
  if (!isFinite(minRate) || minRate <= 0) minRate = 1
  if (!isFinite(maxRate) || maxRate <= 0) maxRate = 1
  return {
    canControl: controlled,
    canShuffle: controlled && p.shuffleSupported === true,
    canLoop: controlled && p.loopSupported === true,
    canRate: controlled && rateRange,
    minRate: minRate,
    maxRate: maxRate,
    canSeek: controlled && p.canSeek === true,
    canNext: controlled && p.canGoNext === true,
    canPrevious: controlled && p.canGoPrevious === true,
    canToggle: controlled && p.canTogglePlaying === true,
    positionSupported: p.positionSupported !== false
  }
}

// ---- shuffle / loop / rate values ----

function parseShuffle(value) {
  if (value === true || value === false) return value
  if (value === 1 || value === "1" || value === "true") return true
  if (value === 0 || value === "0" || value === "false") return false
  return null
}

function parseLoop(value) {
  if (typeof value === "number") {
    if (value === 0) return "none"
    if (value === 1) return "track"
    if (value === 2) return "playlist"
    return ""
  }
  if (typeof value === "string") {
    var s = value.toLowerCase()
    if (s === "track" || s === "one") return "track"
    if (s === "playlist" || s === "all") return "playlist"
    if (s === "none" || s === "off") return "none"
  }
  return ""
}

// Canonical loop mode name: "none" | "playlist" | "track".
function normalizeLoop(value) {
  var parsed = parseLoop(value)
  return parsed === "" ? "none" : parsed
}

// Quickshell MprisLoopState enum value (None=0, Track=1, Playlist=2).
function loopValue(name) {
  return LOOP_VALUES[normalizeLoop(name)]
}

function loopLabel(name) {
  return LOOP_LABELS[normalizeLoop(name)]
}

// Off -> playlist -> track -> off.
function nextLoop(current) {
  var c = normalizeLoop(current)
  var i = LOOP_CYCLE.indexOf(c)
  return LOOP_CYCLE[(i + 1) % LOOP_CYCLE.length]
}

function rateLabel(rate) {
  var r = Number(rate)
  if (!isFinite(r) || r <= 0) r = 1
  return String(Math.round(r * 100) / 100) + "\u00D7"
}

// Clamp a rate into the player's advertised range (or to 1 when the range is
// absent/invalid).
function normalizeRate(rate, minRate, maxRate) {
  var r = Number(rate)
  if (!isFinite(r) || r <= 0) r = 1
  var lo = Number(minRate)
  var hi = Number(maxRate)
  if (isFinite(lo) && isFinite(hi) && lo > 0 && hi > lo) {
    if (r < lo) r = lo
    if (r > hi) r = hi
  }
  return r
}

// The playback rate used for position interpolation. Unsupported rate control
// still means a rate of 1; an out-of-range reported rate is clamped.
function effectiveRate(player) {
  var p = player && typeof player === "object" ? player : {}
  return normalizeRate(p.rate, p.minRate, p.maxRate)
}

// The step choices offered for rate control, restricted to the player's
// advertised range; the current rate is kept when it is off the step grid.
function rateChoices(minRate, maxRate, current) {
  var lo = Number(minRate)
  var hi = Number(maxRate)
  var supported = isFinite(lo) && isFinite(hi) && lo > 0 && hi > lo
  var out = []
  if (!supported) {
    out.push(1)
    return out
  }
  var i
  // The advertised endpoints are always valid choices; without them a range
  // away from the common step grid could offer a single value that cycles to
  // itself (a control that does nothing).
  out.push(lo)
  if (hi !== lo) out.push(hi)
  for (i = 0; i < RATE_STEPS.length; i++) {
    var step = RATE_STEPS[i]
    if (step > lo + 1e-9 && step < hi - 1e-9) out.push(step)
  }
  var cur = Number(current)
  if (isFinite(cur) && cur > 0) {
    if (cur < lo) cur = lo
    if (cur > hi) cur = hi
    var found = false
    for (i = 0; i < out.length; i++) if (out[i] === cur) { found = true; break }
    if (!found) out.push(cur)
  }
  out.sort(function (a, b) { return a - b })
  var unique = []
  for (i = 0; i < out.length; i++) {
    if (i === 0 || Math.abs(out[i] - out[i - 1]) > 1e-9) unique.push(out[i])
  }
  return unique
}

function nextRate(current, minRate, maxRate) {
  var choices = rateChoices(minRate, maxRate, current)
  if (choices.length <= 1) return choices[0] || normalizeRate(current, minRate, maxRate)
  var cur = normalizeRate(current, minRate, maxRate)
  var idx = 0
  var best = Infinity
  for (var i = 0; i < choices.length; i++) {
    var diff = Math.abs(choices[i] - cur)
    if (diff < best) { best = diff; idx = i }
  }
  return choices[(idx + 1) % choices.length]
}

// ---- write planning ----
//
// A plan is what a control action would write to a real MPRIS player, or null
// when the player does not advertise that capability. MediaSource.qml applies
// the plan to the MprisPlayer; returning null makes unsupported actions
// impossible, not just hidden in the UI.

function writePlan(player, action, value) {
  var p = player && typeof player === "object" ? player : {}
  var caps = capabilities(p)
  if (action === "shuffle") {
    if (!caps.canShuffle) return null
    var sh = value === undefined || value === null ? !(p.shuffle === true) : parseShuffle(value)
    if (sh === null) return null
    return { field: "shuffle", value: sh }
  }
  if (action === "loop") {
    if (!caps.canLoop) return null
    var loop
    if (value === undefined || value === null || value === "") loop = nextLoop(p.loopState)
    else {
      loop = parseLoop(value)
      if (loop === "") return null
    }
    return { field: "loopState", value: LOOP_VALUES[loop], loopName: loop }
  }
  if (action === "rate") {
    if (!caps.canRate) return null
    var next
    if (value === undefined || value === null || value === "") {
      next = nextRate(effectiveRate(p), caps.minRate, caps.maxRate)
    } else {
      var v = Number(value)
      if (!isFinite(v) || v <= 0) return null
      if (v < caps.minRate - 1e-9 || v > caps.maxRate + 1e-9) return null
      next = v
    }
    return { field: "rate", value: next, rateLabel: rateLabel(next) }
  }
  if (action === "toggle") {
    return caps.canToggle ? { field: "transport", value: "toggle" } : null
  }
  if (action === "next") {
    return caps.canNext ? { field: "transport", value: "next" } : null
  }
  if (action === "previous") {
    return caps.canPrevious ? { field: "transport", value: "previous" } : null
  }
  if (action === "seek") {
    if (!caps.canSeek || !caps.positionSupported) return null
    var len = Number(p.length)
    if (!(len > 0)) return null
    var target = Number(value)
    if (!isFinite(target)) return null
    return { field: "position", value: seekSeconds(target, len) }
  }
  return null
}

// Displayed control state after a write settles. `reported` is what the player
// advertises. A successful write may show the attempted value until the next
// reported sample; a failed write restores the reported value rather than the
// optimistic attempt.
function applyWrite(reported, plan, ok) {
  var r = reported && typeof reported === "object" ? reported : {}
  var out = {
    shuffle: r.shuffle === true,
    loopState: normalizeLoop(r.loopState),
    rate: Number(r.rate) > 0 ? Number(r.rate) : 1
  }
  if (!plan || ok !== true) return out
  if (plan.field === "shuffle") out.shuffle = plan.value === true
  else if (plan.field === "loopState") out.loopState = normalizeLoop(plan.value)
  else if (plan.field === "rate") out.rate = Number(plan.value) > 0 ? Number(plan.value) : out.rate
  return out
}

// ---- controls view state ----

// Normalized control state for MediaControls.qml from an activity/player-like
// object. Caps are the booleans Media.activity() already gated.
function controls(activity) {
  var a = activity && typeof activity === "object" ? activity : {}
  var loop = normalizeLoop(a.loopState)
  var rate = Number(a.rate)
  if (!isFinite(rate) || rate <= 0) rate = 1
  return {
    hasMedia: a.active === true,
    canControl: a.canControl !== false,
    canShuffle: a.canShuffle === true,
    shuffle: a.shuffle === true,
    canLoop: a.canLoop === true,
    loopState: loop,
    loopLabel: loopLabel(loop),
    canRate: a.canRate === true,
    rate: rate,
    rateLabel: rateLabel(rate),
    canPrevious: a.canGoPrevious === true,
    canNext: a.canGoNext === true,
    canTogglePlaying: a.canTogglePlaying === true,
    playing: a.playing === true,
    canSeek: a.canSeek === true,
    positionSupported: a.positionSupported !== false,
    position: Math.max(0, Number(a.position) || 0),
    length: Math.max(0, Number(a.length) || 0)
  }
}

// allowWeb: the owner's "Load album art from the web" setting.
// positionOverride (optional, seconds): the anchor-derived position to display.
function activity(player, now, allowWeb, positionOverride) {
  if (!player) return { id: "media", active: false, priority: PRIORITY, text: "", glyph: "", card: "" }
  var caps = capabilities(player)
  var loop = normalizeLoop(player.loopState)
  var rate = effectiveRate(player)
  var pos = Number(positionOverride)
  if (positionOverride === undefined || positionOverride === null || !isFinite(pos) || pos < 0) {
    pos = Number(player.position)
    if (!isFinite(pos) || pos < 0) pos = 0
  }
  return {
    id: "media", active: true, priority: PRIORITY,
    text: player.title || player.identity || "",
    glyph: player.playing ? GLYPHS.play : GLYPHS.pause,
    card: player.title || "",
    artist: player.artist || "",
    subtitle: player.artist || player.album || "",
    identity: player.identity || "",
    desktopEntry: player.desktopEntry || "",
    art: artUrl(player.artUrl, allowWeb),
    playing: !!player.playing,
    position: pos, length: player.length,
    canControl: caps.canControl,
    canSeek: caps.canSeek,
    canGoNext: caps.canNext,
    canGoPrevious: caps.canPrevious,
    canTogglePlaying: caps.canToggle,
    positionSupported: caps.positionSupported,
    shuffle: player.shuffle === true,
    canShuffle: caps.canShuffle,
    shuffleSupported: player.shuffleSupported === true,
    loopState: loop,
    loopLabel: loopLabel(loop),
    canLoop: caps.canLoop,
    loopSupported: player.loopSupported === true,
    rate: rate,
    rateLabel: rateLabel(rate),
    minRate: caps.minRate,
    maxRate: caps.maxRate,
    canRate: caps.canRate,
    dbusName: player.dbusName
  }
}

// ---- monotonic clock ----

// Wall clocks can step backwards (NTP/manual changes); the position anchor
// uses a monotonic millisecond timestamp derived from clamped wall deltas.
function createClock(wallMs) {
  var wall = finite(wallMs, 0)
  return { wall: wall, monoMs: 0 }
}

function advanceClock(clock, wallMs) {
  var c = clock && typeof clock === "object" ? clock : createClock(wallMs)
  var prevWall = finite(c.wall, 0)
  var prevMono = finite(c.monoMs, 0)
  if (prevMono < 0) prevMono = 0
  var wall = finite(wallMs, prevWall)
  if (wall < prevWall) wall = prevWall
  var mono = prevMono + (wall - prevWall)
  return { clock: { wall: wall, monoMs: mono }, monoMs: mono }
}

// ---- position anchor ----

function validRate(rate) {
  var r = Number(rate)
  if (!isFinite(r) || r <= 0) return 1
  return Math.min(r, MAX_ANCHOR_RATE)
}

function clampPosition(pos, durationMs) {
  var p = finite(pos, 0)
  if (p < 0) p = 0
  var d = finite(durationMs, 0)
  if (d > 0 && p > d) p = d
  return p
}

function createAnchor(key, positionMs, nowMs, playing, rate, durationMs) {
  return {
    trackKey: typeof key === "string" ? key : "",
    positionMs: clampPosition(positionMs, durationMs),
    at: finite(nowMs, 0),
    playing: playing === true,
    rate: validRate(rate)
  }
}

// Interpolated position from the anchor, clamped to [0, durationMs] when the
// length is known.
function positionAt(anchor, nowMs, durationMs) {
  if (!anchor) return 0
  var pos = finite(anchor.positionMs, 0)
  if (anchor.playing === true) {
    var dt = Math.max(0, finite(nowMs, anchor.at) - finite(anchor.at, 0))
    pos += dt * validRate(anchor.rate)
  }
  return clampPosition(pos, durationMs)
}

// Event types:
//   sample  player-reported position (and optionally playing/rate) re-anchors
//   play / pause   re-anchor at the interpolated position with new state
//   rate    re-anchor at the interpolated position, then change rate
//   seek    user seek: discard interpolation and anchor at target immediately
//   track   track replacement: reset to the new track and position
function applyEvent(anchor, event, nowMs, durationMs) {
  var a = anchor || createAnchor("", 0, nowMs, false, 1, durationMs)
  var t = finite(nowMs, finite(a.at, 0))
  var e = event && typeof event === "object" ? event : {}
  var type = e.type
  var rate = e.rate !== undefined ? validRate(e.rate) : validRate(a.rate)
  var playing = e.playing !== undefined ? e.playing === true : a.playing === true
  var key = e.trackKey !== undefined ? String(e.trackKey) : a.trackKey
  if (type === "track" || type === "seek") {
    return createAnchor(key, e.positionMs !== undefined ? e.positionMs : 0, t, playing, rate, durationMs)
  }
  if (type === "sample") {
    var sampled = e.positionMs !== undefined ? e.positionMs : positionAt(a, t, durationMs)
    return createAnchor(key, sampled, t, playing, rate, durationMs)
  }
  var pos = e.positionMs !== undefined ? e.positionMs : positionAt(a, t, durationMs)
  if (type === "play") playing = true
  else if (type === "pause") playing = false
  return createAnchor(key, pos, t, playing, rate, durationMs)
}

// Identity for anchor resets: a different player, track, artist, or album is a
// different track. Duration is not part of the key because the length may
// arrive after the metadata.
function anchorKey(player) {
  if (!player) return ""
  return JSON.stringify([
    String(player.dbusName || ""),
    String(player.title || ""),
    String(player.artist || ""),
    String(player.album || "")
  ])
}

function durationMs(lengthSeconds) {
  var len = Number(lengthSeconds)
  return isFinite(len) && len > 0 ? len * 1000 : 0
}

function reportedSample(player) {
  var p = player && typeof player === "object" ? player : {}
  var pos = Number(p.position)
  if (!isFinite(pos) || pos < 0) pos = 0
  return {
    key: anchorKey(p),
    positionMs: pos * 1000,
    durationMs: durationMs(p.length),
    playing: p.playing === true,
    rate: effectiveRate(p)
  }
}

// Reconcile a position anchor with a player sample. `state` is the last
// { reportedMs, pending } from this function; `pending` holds a user seek
// ({ targetMs, at }) that interpolation should keep until the player reports
// near the target or the settle window expires. A frozen/stale reported
// position does not drag the anchor backwards: resync happens only when a new
// reported value disagrees materially with the interpolated position.
function reconcileAnchor(anchor, player, nowMs, state) {
  if (!player) return { anchor: null, reportedMs: -1, pending: null }
  var rep = reportedSample(player)
  var now = finite(nowMs, 0)
  var prevReported = state && isFinite(Number(state.reportedMs)) ? Number(state.reportedMs) : -1
  var pending = state && state.pending && typeof state.pending === "object" ? state.pending : null
  var dur = rep.durationMs
  if (!anchor || anchor.trackKey !== rep.key) {
    var fresh = createAnchor(rep.key, rep.positionMs, now, rep.playing, rep.rate, dur)
    return { anchor: fresh, reportedMs: rep.positionMs, pending: null }
  }
  var expired = false
  if (pending) {
    var targetMs = finite(pending.targetMs, 0)
    var at = finite(pending.at, now)
    var elapsed = Math.max(0, now - at)
    if (now - at > SEEK_SETTLE_MS) {
      pending = null
      expired = true
    } else {
      var expected = targetMs + (rep.playing ? elapsed * rep.rate : 0)
      if (Math.abs(rep.positionMs - expected) <= SEEK_TOLERANCE_MS) {
        var confirmed = applyEvent(anchor, {
          type: "sample", positionMs: rep.positionMs, playing: rep.playing, rate: rep.rate
        }, now, dur)
        return { anchor: confirmed, reportedMs: rep.positionMs, pending: null }
      }
      // The player has not reported the seek target yet: keep the seek anchor
      // and only follow transport/rate changes.
      var kept = anchor
      if (rep.playing !== anchor.playing || rep.rate !== anchor.rate) {
        var type = rep.playing !== anchor.playing ? (rep.playing ? "play" : "pause") : "rate"
        kept = applyEvent(anchor, { type: type, playing: rep.playing, rate: rep.rate }, now, dur)
      }
      return { anchor: kept, reportedMs: rep.positionMs, pending: { targetMs: targetMs, at: at } }
    }
  }
  var reportedChanged = expired || prevReported < 0 || Math.abs(rep.positionMs - prevReported) > 1
  var current = positionAt(anchor, now, dur)
  var moved = reportedChanged && Math.abs(rep.positionMs - current) > ANCHOR_SAMPLE_TOLERANCE_MS
  var playingChanged = rep.playing !== anchor.playing
  var rateChanged = rep.rate !== anchor.rate
  if (!moved && !playingChanged && !rateChanged) {
    return { anchor: anchor, reportedMs: rep.positionMs, pending: null }
  }
  var evType = moved ? "sample" : (playingChanged ? (rep.playing ? "play" : "pause") : "rate")
  var ev = { type: evType, playing: rep.playing, rate: rep.rate }
  if (moved) ev.positionMs = rep.positionMs
  var nextAnchor = applyEvent(anchor, ev, now, dur)
  return { anchor: nextAnchor, reportedMs: rep.positionMs, pending: null }
}

// ---- lyrics pane view state ----

// Pure view model for MediaLyricsView.qml. `session` is the Lyrics.js session
// and `activeIndex` its active synced line index (Lyrics.activeIndex). States:
// off (preference disabled), empty (no track), loading, synced, static,
// no-match, unavailable. No state invents lyrics.
function asLines(value) {
  if (!value || typeof value !== "object" || typeof value.length !== "number") return []
  var out = []
  for (var i = 0; i < value.length; i++) out.push(value[i])
  return out
}

function lyricsView(enabled, hasTrack, session, activeIndex) {
  var view = {
    enabled: enabled === true,
    state: "off",
    synced: false,
    lines: [],
    activeIndex: -1,
    activeText: "",
    message: "",
    error: ""
  }
  if (enabled !== true) return view
  if (hasTrack !== true) {
    view.state = "empty"
    view.message = "No track playing"
    return view
  }
  var s = session && typeof session === "object" ? session : null
  var lyrics = s && s.lyrics && typeof s.lyrics === "object" ? s.lyrics : null
  if (!lyrics) {
    view.state = "loading"
    view.message = "Loading lyrics"
    return view
  }
  if (lyrics.status === "ok" && lyrics.synced === true) {
    var lines = asLines(lyrics.lines)
    view.state = "synced"
    view.synced = true
    view.lines = lines
    var idx = Math.floor(Number(activeIndex))
    if (!isFinite(idx) || idx < -1) idx = -1
    if (idx >= lines.length) idx = lines.length - 1
    view.activeIndex = idx
    if (idx >= 0 && lines[idx] && lines[idx].text !== undefined) view.activeText = String(lines[idx].text)
    return view
  }
  if (lyrics.status === "ok") {
    view.state = "static"
    view.lines = asLines(lyrics.lines)
    return view
  }
  if (lyrics.status === "no-match") {
    view.state = "no-match"
    view.message = "No lyrics found"
    return view
  }
  view.state = "unavailable"
  view.error = lyrics.error ? String(lyrics.error) : "unavailable"
  view.message = "Lyrics unavailable (" + view.error + ")"
  return view
}

if (typeof module !== "undefined") module.exports = {
  PAUSE_GRACE_MS: PAUSE_GRACE_MS,
  PRIORITY: PRIORITY,
  RATE_STEPS: RATE_STEPS,
  LOOP_CYCLE: LOOP_CYCLE,
  LOOP_VALUES: LOOP_VALUES,
  LOOP_LABELS: LOOP_LABELS,
  ANCHOR_SAMPLE_TOLERANCE_MS: ANCHOR_SAMPLE_TOLERANCE_MS,
  SEEK_SETTLE_MS: SEEK_SETTLE_MS,
  SEEK_TOLERANCE_MS: SEEK_TOLERANCE_MS,
  pick: pick,
  activity: activity,
  artUrl: artUrl,
  fmt: fmt,
  fmtRemaining: fmtRemaining,
  seekTarget: seekTarget,
  seekSeconds: seekSeconds,
  capabilities: capabilities,
  parseShuffle: parseShuffle,
  parseLoop: parseLoop,
  normalizeLoop: normalizeLoop,
  loopValue: loopValue,
  loopLabel: loopLabel,
  nextLoop: nextLoop,
  rateLabel: rateLabel,
  normalizeRate: normalizeRate,
  effectiveRate: effectiveRate,
  rateChoices: rateChoices,
  nextRate: nextRate,
  writePlan: writePlan,
  applyWrite: applyWrite,
  controls: controls,
  createClock: createClock,
  advanceClock: advanceClock,
  createAnchor: createAnchor,
  positionAt: positionAt,
  applyEvent: applyEvent,
  anchorKey: anchorKey,
  durationMs: durationMs,
  reconcileAnchor: reconcileAnchor,
  lyricsView: lyricsView,
  asLines: asLines
}

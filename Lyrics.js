// Pure lyrics model for the Island (LRCLIB helper, selection, and lookup state).
// ES5, no Qt types, no I/O: the QML source owns the Process and the session
// object returned by these reducers; tests load this file with require().
//
// Helper contract (bin/island-lyrics):
//   {"status":"ok","synced":true,"lines":[{"timeMs":1230,"text":"..."}]}
//   {"status":"ok","synced":false,"lines":[{"timeMs":0,"text":"..."}]}
//   {"status":"no-match","synced":false,"lines":[]}
//   {"status":"unavailable","synced":false,"lines":[],"error":"timeout"}
//
// A session is plain data. Each reducer returns a fresh session plus a
// request ({ generation, trackKey, args, timeoutMs }) for the QML Process, or
// null when no lookup is needed. Lyrics and track metadata never touch disk:
// the cache lives only inside the session object.
//
// A player record is { title, artist, album, length } with length in seconds,
// as MediaSource.qml builds it. An anchor is
//   { trackKey, positionMs, at, playing, rate }
// where positionMs is the player position at wall-clock ms `at`, `playing`
// says whether position advances from there, and rate is the playback speed
// (1 = normal). positionAt() interpolates from that anchor; applyEvent()
// re-anchors on sample, play, pause, rate, seek, and track replacement.

var LOOKUP_DEADLINE_SECONDS = 4
var LOOKUP_TIMEOUT_MS = 5000
var MAX_LINES = 2000
var MAX_LINE_LENGTH = 500
var MAX_META_LENGTH = 300
var MAX_DURATION_MS = 24 * 3600 * 1000

// ---- plain text normalization ----

function cpFromCode(code) {
  if (code <= 0xFFFF) return String.fromCharCode(code)
  code -= 0x10000
  return String.fromCharCode(0xD800 + (code >> 10), 0xDC00 + (code & 0x3FF))
}

// Decode the common named entities and any numeric entity. Unknown entities
// are left as literal text.
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, function (m, body) {
    var k = body.toLowerCase()
    if (k.charAt(0) === "#") {
      var code
      if (k.charAt(1) === "x") code = parseInt(k.slice(2), 16)
      else code = parseInt(k.slice(1), 10)
      if (!isFinite(code) || code <= 0 || code > 0x10FFFF) return m
      return cpFromCode(code)
    }
    if (k === "amp") return "&"
    if (k === "lt") return "<"
    if (k === "gt") return ">"
    if (k === "quot") return "\""
    if (k === "apos") return "'"
    if (k === "nbsp") return " "
    return m
  })
}

var MARKUP_RE = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?[A-Za-z0-9][^>]*>/gi

// Strip markup rather than interpret it: tags (including script/style bodies
// and comments) become spaces, entities are decoded, and a second pass removes
// tags produced by decoding. The result is always plain text.
function stripMarkup(s) {
  var out = s
  for (var i = 0; i < 3; i++) {
    var prev = out
    out = out.replace(MARKUP_RE, " ")
    out = decodeEntities(out)
    if (out === prev) break
  }
  return out.replace(MARKUP_RE, " ")
}

// One line of plain text: no markup, no control or bidi characters, single
// spaces, trimmed, and length-capped.
function sanitizeText(s) {
  if (typeof s !== "string" || s === "") return ""
  var out = stripMarkup(s)
  out = out.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
  out = out.replace(/[\u202A-\u202E\u2066-\u2069]/g, "")
  out = out.replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "")
  if (out.length > MAX_LINE_LENGTH) out = out.slice(0, MAX_LINE_LENGTH).replace(/\s+$/, "")
  return out
}

// Accepts strings or {timeMs|time, text} items. Empty lines are dropped.
function normalizeLines(items) {
  var out = []
  if (!Array.isArray(items)) return out
  for (var i = 0; i < items.length && out.length < MAX_LINES; i++) {
    var item = items[i]
    var text, timeMs
    if (typeof item === "string") {
      text = sanitizeText(item)
      timeMs = 0
    } else if (item && typeof item === "object") {
      var raw = item.text !== undefined ? item.text : (item.line !== undefined ? item.line : "")
      text = sanitizeText(raw)
      timeMs = Number(item.timeMs !== undefined ? item.timeMs : item.time)
      if (!isFinite(timeMs) || timeMs < 0) timeMs = 0
      timeMs = Math.round(timeMs)
    } else {
      continue
    }
    if (text === "") continue
    out.push({ timeMs: timeMs, text: text })
  }
  return out
}

// ---- LRC and plain lyrics parsing ----

var LEADING_TAGS_RE = /^(?:\s*\[[^\]]*\])+/
var TIME_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/

// Timed lines from LRC text, ascending by time. Metadata tags such as
// [ar:...] are ignored; multiple timestamps on one line emit one line each;
// duplicate time/text pairs are collapsed. Lines with only markup are dropped.
function parseLrc(raw) {
  var out = []
  if (typeof raw !== "string") return out
  var seen = {}
  var rows = raw.split(/\r\n|\r|\n/)
  for (var i = 0; i < rows.length && out.length < MAX_LINES; i++) {
    var line = rows[i].replace(/^\s+/, "")
    if (line === "") continue
    var head = LEADING_TAGS_RE.exec(line)
    if (!head) continue
    var text = sanitizeText(line.slice(head[0].length))
    if (text === "") continue
    var tags = head[0].match(/\[[^\]]*\]/g) || []
    for (var j = 0; j < tags.length; j++) {
      var m = TIME_TAG_RE.exec(tags[j])
      if (!m) continue
      var frac = m[3] || ""
      var ms = parseInt((frac + "000").slice(0, 3), 10) || 0
      var timeMs = (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) * 1000 + ms
      var key = timeMs + "\u0000" + text
      if (seen[key]) continue
      seen[key] = true
      out.push({ timeMs: timeMs, text: text, _i: out.length })
      if (out.length >= MAX_LINES) break
    }
  }
  out.sort(function (a, b) { return a.timeMs - b.timeMs || a._i - b._i })
  for (var k = 0; k < out.length; k++) delete out[k]._i
  return out
}

// Static lines from plain lyrics: one normalized line per non-empty row.
function parsePlain(raw) {
  var out = []
  if (typeof raw !== "string") return out
  var rows = raw.replace(/<br\s*\/?>/gi, "\n").split(/\r\n|\r|\n/)
  for (var i = 0; i < rows.length && out.length < MAX_LINES; i++) {
    var text = sanitizeText(rows[i])
    if (text !== "") out.push({ timeMs: 0, text: text })
  }
  return out
}

// A raw LRCLIB record -> normalized lyrics, or null when it has none.
// Instrumental records and markup-only lyrics are treated as no lyrics.
function fromRecord(rec) {
  if (!rec || typeof rec !== "object") return null
  if (rec.instrumental === true) {
    return { status: "no-match", synced: false, lines: [], error: "" }
  }
  var synced = parseLrc(typeof rec.syncedLyrics === "string" ? rec.syncedLyrics : "")
  if (synced.length > 0) return { status: "ok", synced: true, lines: synced, error: "" }
  var plain = parsePlain(typeof rec.plainLyrics === "string" ? rec.plainLyrics : "")
  if (plain.length > 0) return { status: "ok", synced: false, lines: plain, error: "" }
  return null
}

// Normalize the helper's JSON answer (object or string) into
// { status, synced, lines, error }. Any text is sanitized again here so the
// UI only ever receives plain text. Unknown or malformed input is unavailable.
function normalizeResult(payload) {
  var p = payload
  if (typeof p === "string") {
    try { p = JSON.parse(p) } catch (e) { p = null }
  }
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    return { status: "unavailable", synced: false, lines: [], error: "bad-response" }
  }
  // Raw LRCLIB record shape, accepted as a fallback contract.
  if (p.status === undefined &&
      (typeof p.syncedLyrics === "string" || typeof p.plainLyrics === "string" || p.instrumental === true)) {
    return fromRecord(p) || { status: "no-match", synced: false, lines: [], error: "" }
  }
  if (p.status === "no-match") {
    return { status: "no-match", synced: false, lines: [], error: "" }
  }
  if (p.status === "unavailable") {
    var err = typeof p.error === "string" ? p.error.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40) : ""
    return { status: "unavailable", synced: false, lines: [], error: err || "unavailable" }
  }
  if (p.status !== "ok") {
    return { status: "unavailable", synced: false, lines: [], error: "bad-response" }
  }
  var lines = normalizeLines(p.lines)
  if (p.synced === true) {
    for (var i = 0; i < lines.length; i++) lines[i]._i = i
    lines.sort(function (a, b) { return a.timeMs - b.timeMs || a._i - b._i })
    for (var k = 0; k < lines.length; k++) delete lines[k]._i
    if (lines.length === 0) return { status: "no-match", synced: false, lines: [], error: "" }
    return { status: "ok", synced: true, lines: lines, error: "" }
  }
  for (var j = 0; j < lines.length; j++) lines[j].timeMs = 0
  if (lines.length === 0) return { status: "no-match", synced: false, lines: [], error: "" }
  return { status: "ok", synced: false, lines: lines, error: "" }
}

// ---- track metadata and helper arguments ----

function clipMeta(s) {
  if (typeof s !== "string") return ""
  var out = sanitizeText(s)
  if (out.length > MAX_META_LENGTH) out = out.slice(0, MAX_META_LENGTH).replace(/\s+$/, "")
  return out
}

function normalizeMeta(meta) {
  var m = meta && typeof meta === "object" ? meta : {}
  var durationMs = Number(m.durationMs)
  if (!isFinite(durationMs) || durationMs < 0) durationMs = 0
  durationMs = Math.min(Math.round(durationMs), MAX_DURATION_MS)
  return {
    title: clipMeta(m.title),
    artist: clipMeta(m.artist),
    album: clipMeta(m.album),
    durationMs: durationMs
  }
}

// Player record from MediaSource.qml ({ title, artist, album, length } in
// seconds) -> lyrics metadata with milliseconds.
function metaFromPlayer(p) {
  p = p && typeof p === "object" ? p : {}
  var len = Number(p.length)
  return normalizeMeta({
    title: p.title,
    artist: p.artist,
    album: p.album,
    durationMs: isFinite(len) && len > 0 ? Math.round(len * 1000) : 0
  })
}

// Stable identity of the playing track used for generation/cache checks.
function trackKey(meta) {
  var m = normalizeMeta(meta)
  if (m.title === "" && m.artist === "") return ""
  return JSON.stringify([m.artist, m.title, m.album, Math.round(m.durationMs / 1000)])
}

// argv for bin/island-lyrics, passed as one array (never a shell string).
function lookupArgs(meta) {
  var m = normalizeMeta(meta)
  return [
    "--title", m.title,
    "--artist", m.artist,
    "--album", m.album,
    "--duration", String(Math.max(0, Math.round(m.durationMs / 1000))),
    "--deadline", String(LOOKUP_DEADLINE_SECONDS)
  ]
}

// ---- lookup session reducer ----

function createSession() {
  return {
    enabled: false,
    generation: 0,
    trackKey: "",
    track: null,
    lyrics: null,
    pending: null,
    cache: {}
  }
}

function copySession(session) {
  var s = session && typeof session === "object" ? session : createSession()
  var copy = {
    enabled: s.enabled === true,
    generation: Number(s.generation) || 0,
    trackKey: typeof s.trackKey === "string" ? s.trackKey : "",
    track: s.track ? normalizeMeta(s.track) : null,
    lyrics: s.lyrics && typeof s.lyrics === "object" ? s.lyrics : null,
    pending: s.pending && typeof s.pending === "object"
      ? { generation: s.pending.generation, trackKey: s.pending.trackKey }
      : null,
    cache: {}
  }
  var src = s.cache && typeof s.cache === "object" ? s.cache : {}
  for (var k in src) {
    if (Object.prototype.hasOwnProperty.call(src, k)) copy.cache[k] = src[k]
  }
  return copy
}

function makeRequest(meta, generation, key) {
  return {
    generation: generation,
    trackKey: key,
    args: lookupArgs(meta),
    timeoutMs: LOOKUP_TIMEOUT_MS
  }
}

// Preference or current-track change. Disabled makes no request and clears
// displayed lyrics and cache. Enabling starts one lookup for the current
// track. A track switch discards the previous response and uses the in-memory
// cache when that track was already answered. A repeated call for the same
// track never issues a second request.
function configure(session, enabled, meta) {
  var s = copySession(session)
  var on = enabled === true
  var m = normalizeMeta(meta)
  var key = trackKey(m)
  if (!on) {
    if (s.enabled || s.lyrics !== null || s.pending !== null) s.generation = s.generation + 1
    s.enabled = false
    s.pending = null
    s.lyrics = null
    s.cache = {}
    s.trackKey = key
    s.track = key ? m : null
    return { session: s, request: null }
  }
  var fresh = false
  if (!s.enabled) {
    s.enabled = true
    s.generation = s.generation + 1
    s.pending = null
    s.lyrics = null
    s.cache = {}
    s.trackKey = ""
    fresh = true
  }
  if (key === "") {
    if (s.trackKey !== "" || s.pending !== null || s.lyrics !== null) {
      if (!fresh) s.generation = s.generation + 1
      s.pending = null
      s.lyrics = null
      s.trackKey = ""
      s.track = null
    }
    return { session: s, request: null }
  }
  if (key !== s.trackKey) {
    if (!fresh) s.generation = s.generation + 1
    s.trackKey = key
    s.track = m
    s.pending = null
    if (s.cache[key]) {
      s.lyrics = s.cache[key]
      return { session: s, request: null }
    }
    s.lyrics = null
    s.pending = { generation: s.generation, trackKey: key }
    return { session: s, request: makeRequest(m, s.generation, key) }
  }
  s.track = m
  return { session: s, request: null }
}

// A user seek bumps the generation, discarding any in-flight response from
// before the seek. A track with cached lyrics reuses them; otherwise a fresh
// lookup starts for the new generation.
function seek(session, meta) {
  var s = copySession(session)
  if (!s.enabled) return { session: s, request: null }
  var m = meta !== undefined ? normalizeMeta(meta) : (s.track ? normalizeMeta(s.track) : null)
  var key = m ? trackKey(m) : ""
  if (!m || key === "") return { session: s, request: null }
  if (key !== s.trackKey) s.lyrics = null
  s.generation = s.generation + 1
  s.trackKey = key
  s.track = m
  s.pending = null
  if (s.cache[key]) {
    s.lyrics = s.cache[key]
    return { session: s, request: null }
  }
  s.pending = { generation: s.generation, trackKey: key }
  return { session: s, request: makeRequest(m, s.generation, key) }
}

// A helper answer. Responses for a disabled session, a replaced track, or a
// stale generation are discarded without touching the session. Successful and
// no-match answers are kept in the session's memory-only cache; unavailable
// answers are shown but not cached, so the next seek tries again.
function accept(session, generation, key, payload) {
  var s = copySession(session)
  if (!s.enabled || Number(generation) !== s.generation || key !== s.trackKey) {
    return { session: s, accepted: false }
  }
  var result = normalizeResult(payload)
  s.pending = null
  s.lyrics = result
  if (result.status === "ok" || result.status === "no-match") s.cache[s.trackKey] = result
  return { session: s, accepted: true }
}

// ---- active line selection ----

// Index of the last synced line at or before positionMs; -1 for static lyrics,
// no lyrics, or a position before the first timed line.
function activeIndex(lyrics, positionMs) {
  if (!lyrics || lyrics.status !== "ok" || lyrics.synced !== true) return -1
  var lines = lyrics.lines
  if (!Array.isArray(lines) || lines.length === 0) return -1
  var pos = Number(positionMs)
  if (!isFinite(pos) || pos < 0) return -1
  var lo = 0, hi = lines.length - 1, found = -1
  while (lo <= hi) {
    var mid = (lo + hi) >> 1
    if (Number(lines[mid].timeMs) <= pos) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

function activeText(lyrics, positionMs) {
  var i = activeIndex(lyrics, positionMs)
  return i >= 0 ? lyrics.lines[i].text : ""
}

// ---- position anchor ----

function finiteNumber(v, fallback) {
  var n = Number(v)
  return isFinite(n) ? n : fallback
}

function validRate(rate) {
  var r = Number(rate)
  if (!isFinite(r) || r <= 0) return 1
  return Math.min(r, 16)
}

function clampPosition(pos, durationMs) {
  var p = finiteNumber(pos, 0)
  if (p < 0) p = 0
  var d = finiteNumber(durationMs, 0)
  if (d > 0 && p > d) p = d
  return p
}

function createAnchor(key, positionMs, now, playing, rate, durationMs) {
  return {
    trackKey: typeof key === "string" ? key : "",
    positionMs: clampPosition(positionMs, durationMs),
    at: finiteNumber(now, 0),
    playing: playing === true,
    rate: validRate(rate)
  }
}

// Interpolated position from the anchor, clamped to [0, durationMs] when the
// length is known.
function positionAt(anchor, now, durationMs) {
  if (!anchor) return 0
  var pos = finiteNumber(anchor.positionMs, 0)
  if (anchor.playing === true) {
    var dt = Math.max(0, finiteNumber(now, anchor.at) - finiteNumber(anchor.at, 0))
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
// Event fields are optional: positionMs overrides the interpolated position,
// playing/rate override state, trackKey replaces the track identity.
function applyEvent(anchor, event, now, durationMs) {
  var a = anchor || createAnchor("", 0, now, false, 1, durationMs)
  var t = finiteNumber(now, finiteNumber(a.at, 0))
  var e = event && typeof event === "object" ? event : {}
  var type = e.type
  var rate = e.rate !== undefined ? validRate(e.rate) : validRate(a.rate)
  var playing = e.playing !== undefined ? e.playing === true : a.playing === true
  var key = e.trackKey !== undefined ? String(e.trackKey) : a.trackKey
  if (type === "track") {
    return createAnchor(key, e.positionMs !== undefined ? e.positionMs : 0, t, playing, rate, durationMs)
  }
  if (type === "seek") {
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

if (typeof module !== "undefined") module.exports = {
  LOOKUP_DEADLINE_SECONDS: LOOKUP_DEADLINE_SECONDS,
  LOOKUP_TIMEOUT_MS: LOOKUP_TIMEOUT_MS,
  MAX_LINES: MAX_LINES,
  sanitizeText: sanitizeText,
  normalizeLines: normalizeLines,
  parseLrc: parseLrc,
  parsePlain: parsePlain,
  fromRecord: fromRecord,
  normalizeResult: normalizeResult,
  normalizeMeta: normalizeMeta,
  metaFromPlayer: metaFromPlayer,
  trackKey: trackKey,
  lookupArgs: lookupArgs,
  createSession: createSession,
  configure: configure,
  seek: seek,
  accept: accept,
  activeIndex: activeIndex,
  activeText: activeText,
  createAnchor: createAnchor,
  positionAt: positionAt,
  applyEvent: applyEvent
}

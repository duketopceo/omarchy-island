const test = require("node:test")
const assert = require("node:assert/strict")
const Lyrics = require("../Lyrics.js")

test("sanitizeText strips markup and decodes entities as plain text", () => {
  assert.equal(Lyrics.sanitizeText("<b>Hello</b> &amp; <i>world</i>"), "Hello & world")
  assert.equal(Lyrics.sanitizeText("<script>alert(1)</script>safe"), "safe")
  assert.equal(Lyrics.sanitizeText("<p>one<br/>two</p>"), "one two")
  assert.equal(Lyrics.sanitizeText("  Tom&#39;s  &#x1F600;  &quot;line&quot;  "), "Tom's \u{1F600} \"line\"")
  assert.equal(Lyrics.sanitizeText("a\u0000b\u202Ec"), "abc")
  assert.equal(Lyrics.sanitizeText("<b></b>  "), "")
  assert.equal(Lyrics.sanitizeText(null), "")
})

test("parseLrc sorts timed lines, ignores metadata, and strips markup", () => {
  const raw = [
    "[ar:Artist]",
    "[ti:Title]",
    "[00:10.50][00:20.25] <b>chorus</b> &amp; hook",
    "[00:01.2] first <i>line</i>",
    "[00:05.00]   ",
    "[00:07.000] second &lt;b&gt;plain&lt;/b&gt;"
  ].join("\n")
  const lines = Lyrics.parseLrc(raw)
  assert.deepEqual(lines, [
    { timeMs: 1200, text: "first line" },
    { timeMs: 7000, text: "second plain" },
    { timeMs: 10500, text: "chorus & hook" },
    { timeMs: 20250, text: "chorus & hook" }
  ])
})

test("normalizeResult accepts helper output, raw records, and sanitizes every line", () => {
  const synced = Lyrics.normalizeResult(JSON.stringify({
    status: "ok",
    synced: true,
    lines: [
      { timeMs: 5000, text: "<b>two</b>" },
      { timeMs: 0, text: "<script>x</script>one" }
    ]
  }))
  assert.equal(synced.status, "ok")
  assert.equal(synced.synced, true)
  assert.deepEqual(synced.lines, [
    { timeMs: 0, text: "one" },
    { timeMs: 5000, text: "two" }
  ])

  const plain = Lyrics.normalizeResult({ status: "ok", synced: false, lines: ["a", "<i>b</i>", ""] })
  assert.equal(plain.synced, false)
  assert.deepEqual(plain.lines, [{ timeMs: 0, text: "a" }, { timeMs: 0, text: "b" }])

  const raw = Lyrics.normalizeResult({
    instrumental: false,
    syncedLyrics: "[00:02.00] <b>raw</b>",
    plainLyrics: "ignored"
  })
  assert.equal(raw.synced, true)
  assert.equal(raw.lines[0].text, "raw")

  const rawPlain = Lyrics.normalizeResult({ plainLyrics: "one\n<i>two</i>" })
  assert.equal(rawPlain.synced, false)
  assert.deepEqual(rawPlain.lines.map(l => l.text), ["one", "two"])

  assert.equal(Lyrics.normalizeResult({ instrumental: true, plainLyrics: "x" }).status, "no-match")
})

test("normalizeResult preserves no-match and unavailable states", () => {
  assert.deepEqual(Lyrics.normalizeResult({ status: "no-match", synced: false, lines: [] }), {
    status: "no-match", synced: false, lines: [], error: ""
  })
  assert.deepEqual(Lyrics.normalizeResult({ status: "unavailable", error: "timeout" }), {
    status: "unavailable", synced: false, lines: [], error: "timeout"
  })
  assert.equal(Lyrics.normalizeResult({ status: "unavailable", error: "rate-limited" }).error, "rate-limited")
  assert.equal(Lyrics.normalizeResult("not json").status, "unavailable")
  assert.equal(Lyrics.normalizeResult("not json").error, "bad-response")
  assert.equal(Lyrics.normalizeResult({ status: "ok", synced: true, lines: ["<b></b>"] }).status, "no-match")
})

test("activeIndex selects the last synced line at or before the position", () => {
  const lyrics = Lyrics.normalizeResult({
    status: "ok", synced: true, lines: [
      { timeMs: 5000, text: "five" },
      { timeMs: 10000, text: "ten" },
      { timeMs: 20000, text: "twenty" }
    ]
  })
  assert.equal(Lyrics.activeIndex(lyrics, 0), -1)
  assert.equal(Lyrics.activeIndex(lyrics, 4999), -1)
  assert.equal(Lyrics.activeIndex(lyrics, 5000), 0)
  assert.equal(Lyrics.activeIndex(lyrics, 9999), 0)
  assert.equal(Lyrics.activeIndex(lyrics, 10000), 1)
  assert.equal(Lyrics.activeIndex(lyrics, 25000), 2)
  assert.equal(Lyrics.activeText(lyrics, 25000), "twenty")
  assert.equal(Lyrics.activeText(lyrics, -1), "")
})

test("static lyrics never select an active synced line", () => {
  const staticLyrics = Lyrics.normalizeResult({ status: "ok", synced: false, lines: ["one", "two"] })
  assert.equal(Lyrics.activeIndex(staticLyrics, 5000), -1)
  assert.equal(Lyrics.activeText(staticLyrics, 5000), "")
  assert.equal(Lyrics.activeIndex(null, 5000), -1)
  assert.equal(Lyrics.activeIndex({ status: "unavailable", synced: false, lines: [] }, 5000), -1)
})

test("anchor follows play, pause, rate change, seek, and track replacement", () => {
  const lyrics = Lyrics.normalizeResult({
    status: "ok", synced: true, lines: [
      { timeMs: 0, text: "zero" },
      { timeMs: 5000, text: "five" },
      { timeMs: 10000, text: "ten" },
      { timeMs: 20000, text: "twenty" },
      { timeMs: 30000, text: "thirty" }
    ]
  })
  const dur = 60000
  const t0 = 1000000
  let anchor = Lyrics.createAnchor("trackA", 0, t0, true, 1, dur)
  assert.equal(anchor.trackKey, "trackA")

  // Playing at 1x.
  assert.equal(Lyrics.positionAt(anchor, t0 + 3000, dur), 3000)
  assert.equal(Lyrics.activeText(lyrics, Lyrics.positionAt(anchor, t0 + 6000, dur)), "five")

  // Pause holds the position no matter how much wall time passes.
  const tPause = t0 + 12000
  anchor = Lyrics.applyEvent(anchor, { type: "pause" }, tPause, dur)
  assert.equal(anchor.playing, false)
  assert.equal(anchor.positionMs, 12000)
  assert.equal(Lyrics.positionAt(anchor, tPause + 60000, dur), 12000)
  assert.equal(Lyrics.activeText(lyrics, Lyrics.positionAt(anchor, tPause + 60000, dur)), "ten")

  // Play resumes from the paused position.
  const tPlay = tPause + 60000
  anchor = Lyrics.applyEvent(anchor, { type: "play" }, tPlay, dur)
  assert.equal(anchor.playing, true)
  assert.equal(Lyrics.positionAt(anchor, tPlay + 7999, dur), 19999)
  assert.equal(Lyrics.activeText(lyrics, 19999), "ten")
  assert.equal(Lyrics.positionAt(anchor, tPlay + 8000, dur), 20000)
  assert.equal(Lyrics.activeText(lyrics, 20000), "twenty")

  // Rate change re-anchors at the current position, then advances at 2x.
  const tRate = tPlay + 8000
  anchor = Lyrics.applyEvent(anchor, { type: "rate", rate: 2 }, tRate, dur)
  assert.equal(anchor.positionMs, 20000)
  assert.equal(anchor.rate, 2)
  assert.equal(Lyrics.positionAt(anchor, tRate + 4999, dur), 29998)
  assert.equal(Lyrics.activeText(lyrics, 29998), "twenty")
  assert.equal(Lyrics.positionAt(anchor, tRate + 5000, dur), 30000)
  assert.equal(Lyrics.activeText(lyrics, 30000), "thirty")

  // User seek cancels the interpolated position and anchors at the target.
  const tSeek = tRate + 5000
  anchor = Lyrics.applyEvent(anchor, { type: "seek", positionMs: 4000 }, tSeek, dur)
  assert.equal(anchor.positionMs, 4000)
  assert.equal(Lyrics.positionAt(anchor, tSeek, dur), 4000)
  assert.equal(Lyrics.activeText(lyrics, 4000), "zero")
  assert.equal(Lyrics.positionAt(anchor, tSeek + 500, dur), 5000)
  assert.equal(Lyrics.activeText(lyrics, 5000), "five")

  // Player-reported samples re-anchor to the reported position.
  anchor = Lyrics.applyEvent(anchor, { type: "sample", positionMs: 7000 }, tSeek + 1000, dur)
  assert.equal(Lyrics.positionAt(anchor, tSeek + 1000, dur), 7000)
  assert.equal(Lyrics.positionAt(anchor, tSeek + 2000, dur), 9000)

  // Track replacement resets position and identity.
  anchor = Lyrics.applyEvent(anchor, {
    type: "track", trackKey: "trackB", positionMs: 0, playing: true, rate: 1
  }, tSeek + 2000, dur)
  assert.equal(anchor.trackKey, "trackB")
  assert.equal(anchor.positionMs, 0)
  assert.equal(Lyrics.positionAt(anchor, tSeek + 2000, dur), 0)
})

test("anchor clamps position and rejects invalid rates", () => {
  const anchor = Lyrics.createAnchor("k", 59000, 0, true, 1, 60000)
  assert.equal(Lyrics.positionAt(anchor, 5000, 60000), 60000)
  assert.equal(Lyrics.createAnchor("k", -10, 0, false, 0).rate, 1)
  assert.equal(Lyrics.createAnchor("k", -10, 0, false, -2).positionMs, 0)
  assert.equal(Lyrics.positionAt(Lyrics.createAnchor("k", 1000, 1000, true, 2), 500, 60000), 1000)
})

test("metadata normalizes to plain text, a stable key, and argv arguments", () => {
  const meta = Lyrics.metaFromPlayer({
    title: "  Song <b>Title</b>\n", artist: "Artist &amp; Co", album: "Album", length: 200.4
  })
  assert.equal(meta.title, "Song Title")
  assert.equal(meta.artist, "Artist & Co")
  assert.equal(meta.durationMs, 200400)
  const key = Lyrics.trackKey(meta)
  assert.equal(key, Lyrics.trackKey({
    title: "Song Title", artist: "Artist & Co", album: "Album", durationMs: 200400
  }))
  assert.notEqual(key, Lyrics.trackKey({ title: "Other", artist: "Artist & Co", album: "Album", durationMs: 200400 }))
  assert.equal(Lyrics.trackKey({ title: "", artist: "", album: "", durationMs: 0 }), "")

  const args = Lyrics.lookupArgs(meta)
  assert.ok(Array.isArray(args))
  assert.deepEqual(args, [
    "--title", "Song Title",
    "--artist", "Artist & Co",
    "--album", "Album",
    "--duration", "200",
    "--deadline", "4"
  ])
  assert.equal(Lyrics.LOOKUP_TIMEOUT_MS, 5000)
})

const TRACK_A = { title: "Song A", artist: "Artist", album: "Album", durationMs: 200000 }
const TRACK_B = { title: "Song B", artist: "Artist", album: "Album", durationMs: 180000 }
const KEY_A = Lyrics.trackKey(TRACK_A)
const KEY_B = Lyrics.trackKey(TRACK_B)

test("disabled lyrics make no request and clear displayed lyrics", () => {
  const fresh = Lyrics.configure(Lyrics.createSession(), false, TRACK_A)
  assert.equal(fresh.request, null)
  assert.equal(fresh.session.enabled, false)
  assert.equal(fresh.session.lyrics, null)
  assert.equal(fresh.session.pending, null)

  const enabled = Lyrics.configure(fresh.session, true, TRACK_A)
  assert.ok(enabled.request)
  const done = Lyrics.accept(enabled.session, enabled.request.generation, KEY_A, {
    status: "ok", synced: true, lines: [{ timeMs: 0, text: "Hello" }]
  })
  assert.equal(done.accepted, true)
  assert.equal(done.session.lyrics.status, "ok")

  const off = Lyrics.configure(done.session, false, TRACK_A)
  assert.equal(off.request, null)
  assert.equal(off.session.enabled, false)
  assert.equal(off.session.lyrics, null)
  assert.equal(off.session.pending, null)
  assert.deepEqual(off.session.cache, {})
  assert.equal(Lyrics.accept(off.session, done.session.generation, KEY_A, {
    status: "ok", synced: true, lines: [{ timeMs: 0, text: "Late" }]
  }).accepted, false)
})

test("enabling starts one lookup, and repeated same-track calls stay single-flight", () => {
  let state = Lyrics.createSession()
  const enabled = Lyrics.configure(state, true, TRACK_A)
  assert.ok(enabled.request)
  assert.equal(enabled.session.enabled, true)
  assert.equal(enabled.session.pending.trackKey, KEY_A)
  assert.equal(enabled.request.trackKey, KEY_A)
  assert.equal(enabled.request.generation, 1)
  assert.equal(enabled.request.timeoutMs, 5000)
  assert.equal(enabled.request.args[0], "--title")
  assert.equal(enabled.request.args[1], "Song A")
  assert.equal(enabled.session.lyrics, null)

  const again = Lyrics.configure(enabled.session, true, TRACK_A)
  assert.equal(again.request, null)
  assert.equal(again.session.generation, enabled.request.generation)
  assert.equal(again.session.pending.trackKey, KEY_A)
})

test("a stale response for another track is discarded (AE2)", () => {
  const first = Lyrics.configure(Lyrics.createSession(), true, TRACK_A)
  const switched = Lyrics.configure(first.session, true, TRACK_B)
  assert.ok(switched.request)
  assert.equal(switched.request.trackKey, KEY_B)
  assert.equal(switched.request.generation, first.request.generation + 1)
  assert.equal(switched.session.lyrics, null)

  const late = Lyrics.accept(switched.session, first.request.generation, KEY_A, {
    status: "ok", synced: true, lines: [{ timeMs: 0, text: "A lyrics" }]
  })
  assert.equal(late.accepted, false)
  assert.equal(late.session.lyrics, null)
  assert.equal(late.session.pending.trackKey, KEY_B)

  const right = Lyrics.accept(switched.session, switched.request.generation, KEY_B, {
    status: "ok", synced: true, lines: [{ timeMs: 0, text: "B lyrics" }]
  })
  assert.equal(right.accepted, true)
  assert.equal(right.session.lyrics.lines[0].text, "B lyrics")
  assert.equal(right.session.pending, null)
})

test("a seek during a fetch discards the older response", () => {
  const first = Lyrics.configure(Lyrics.createSession(), true, TRACK_A)
  const sought = Lyrics.seek(first.session)
  assert.ok(sought.request)
  assert.equal(sought.request.trackKey, KEY_A)
  assert.equal(sought.request.generation, first.request.generation + 1)

  const late = Lyrics.accept(sought.session, first.request.generation, KEY_A, {
    status: "ok", synced: true, lines: [{ timeMs: 0, text: "old" }]
  })
  assert.equal(late.accepted, false)
  assert.equal(late.session.lyrics, null)

  const right = Lyrics.accept(sought.session, sought.request.generation, KEY_A, {
    status: "ok", synced: true, lines: [{ timeMs: 0, text: "new" }]
  })
  assert.equal(right.accepted, true)
  assert.equal(right.session.lyrics.lines[0].text, "new")
})

test("successful lyrics are cached in memory and reused on track return", () => {
  const first = Lyrics.configure(Lyrics.createSession(), true, TRACK_A)
  const done = Lyrics.accept(first.session, first.request.generation, KEY_A, {
    status: "ok", synced: true, lines: [{ timeMs: 0, text: "<b>A</b>" }]
  })
  assert.equal(done.session.lyrics.lines[0].text, "A")

  const toB = Lyrics.configure(done.session, true, TRACK_B)
  assert.ok(toB.request)
  const doneB = Lyrics.accept(toB.session, toB.request.generation, KEY_B, {
    status: "ok", synced: false, lines: ["B static"]
  })

  const backToA = Lyrics.configure(doneB.session, true, TRACK_A)
  assert.equal(backToA.request, null)
  assert.equal(backToA.session.lyrics.status, "ok")
  assert.equal(backToA.session.lyrics.lines[0].text, "A")
  assert.equal(backToA.session.lyrics.synced, true)

  // Seeking a cached track keeps the lyrics and issues no new lookup.
  const sought = Lyrics.seek(backToA.session)
  assert.equal(sought.request, null)
  assert.equal(sought.session.lyrics.lines[0].text, "A")
  assert.equal(sought.session.generation, backToA.session.generation + 1)
})

test("no-match is cached, unavailable is shown but retried after a seek", () => {
  const first = Lyrics.configure(Lyrics.createSession(), true, TRACK_A)
  const miss = Lyrics.accept(first.session, first.request.generation, KEY_A, {
    status: "no-match", synced: false, lines: []
  })
  assert.equal(miss.accepted, true)
  assert.equal(miss.session.lyrics.status, "no-match")
  assert.equal(Lyrics.seek(miss.session).request, null)

  const trackBOn = Lyrics.configure(Lyrics.createSession(), true, TRACK_B)
  const down = Lyrics.accept(trackBOn.session, trackBOn.request.generation, KEY_B, {
    status: "unavailable", error: "timeout"
  })
  assert.equal(down.accepted, true)
  assert.equal(down.session.lyrics.status, "unavailable")
  assert.equal(down.session.lyrics.error, "timeout")
  const retry = Lyrics.seek(down.session)
  assert.ok(retry.request)
  assert.equal(retry.request.trackKey, KEY_B)
})

test("enabling without track metadata makes no request", () => {
  const empty = Lyrics.configure(Lyrics.createSession(), true, { title: "", artist: "", album: "", durationMs: 0 })
  assert.equal(empty.request, null)
  assert.equal(empty.session.lyrics, null)
  assert.equal(empty.session.trackKey, "")
})

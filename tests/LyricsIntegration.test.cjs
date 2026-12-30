'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')

const repoRoot = path.join(__dirname, '..')
const helper = path.join(repoRoot, 'bin', 'island-lyrics')
const Media = require(path.join(repoRoot, 'Media.js'))
const Lyrics = require(path.join(repoRoot, 'Lyrics.js'))

let server
let baseUrl
let requests = []
let timers = []

const records = {
  'Synced A': [
    {
      duration: 200,
      instrumental: false,
      syncedLyrics: [
        '[00:00.00] A zero',
        '[00:02.00] <b>A two</b>',
        '[00:05.00] A five',
        '[00:08.00] A eight',
        '[00:12.00] A twelve'
      ].join('\n'),
      plainLyrics: ''
    }
  ],
  'Synced B': [
    {
      duration: 210,
      instrumental: false,
      syncedLyrics: '[00:00.00] B zero\n[00:03.00] B three',
      plainLyrics: ''
    }
  ],
  'Static A': [
    {
      duration: 200,
      instrumental: false,
      syncedLyrics: null,
      plainLyrics: 'Static one\nSecond <b>two</b> &amp; more'
    }
  ],
  'Markup A': [
    {
      duration: 200,
      instrumental: false,
      syncedLyrics: '[00:00.50] <b>Hello</b> <script>x()</script>&amp; <i>world</i>\n[00:03.00] <!-- hidden --> &lt;i&gt;lit&lt;/i&gt;',
      plainLyrics: ''
    }
  ],
  'Slow A': [
    {
      duration: 200,
      instrumental: false,
      syncedLyrics: '[00:00.00] Slow A line',
      plainLyrics: ''
    }
  ],
  'Slow B': [
    {
      duration: 210,
      instrumental: false,
      syncedLyrics: '[00:00.00] Slow B line',
      plainLyrics: ''
    }
  ],
  'No Match': [],
  'Slow': []
}

function handler(req, res) {
  const url = new URL(req.url, baseUrl)
  requests.push({
    path: url.pathname,
    params: Object.fromEntries(url.searchParams),
    userAgent: req.headers['user-agent'] || ''
  })
  const send = (status, body) => {
    if (res.destroyed) return
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  }
  if (url.pathname !== '/api/search') {
    send(404, { error: 'wrong path' })
    return
  }
  const title = url.searchParams.get('track_name') || ''
  if (title === 'Rate Limited') return send(429, { error: 'slow down' })
  if (title === 'Server Error') return send(500, { error: 'boom' })
  if (title === 'Slow' || title === 'Slow A' || title === 'Slow B') {
    const delay = title === 'Slow' ? 1500 : (title === 'Slow A' ? 250 : 10)
    const timer = setTimeout(() => send(200, records[title] || []), delay)
    timers.push(timer)
    res.on('close', () => clearTimeout(timer))
    return
  }
  send(200, records[title] || [])
}

test.before(async () => {
  server = http.createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${server.address().port}/api/search`
})

test.after(async () => {
  for (const timer of timers) clearTimeout(timer)
  if (typeof server.closeAllConnections === 'function') server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
})

test.beforeEach(() => {
  requests = []
  timers = []
})

function runHelperAt(executable, args, env = {}) {
  return new Promise(resolve => {
    execFile(executable, args, {
      env: { ...process.env, ...env },
      encoding: 'utf8',
      timeout: 8000,
      killSignal: 'SIGKILL'
    }, (error, stdout, stderr) => {
      resolve({
        code: error && typeof error.code === 'number' ? error.code : (error ? 1 : 0),
        error: error || null,
        stdout: stdout || '',
        stderr: stderr || ''
      })
    })
  })
}

async function runHelperJson(args, env = {}) {
  const result = await runHelperAt(helper, args, {
    ISLAND_LYRICS_TEST_ENDPOINT: baseUrl,
    ...env
  })
  assert.equal(result.error, null, result.stderr)
  assert.equal(result.code, 0)
  assert.equal(result.stderr, '')
  const lines = result.stdout.trim().split('\n')
  assert.equal(lines.length, 1)
  return JSON.parse(lines[0])
}

function runRequest(req, env = {}) {
  return runHelperJson(req.args, {
    ISLAND_LYRICS_TEST_ENDPOINT: baseUrl,
    ...env
  })
}

function playerFor(title, extra = {}) {
  return {
    dbusName: 'org.mpris.MediaPlayer2.test',
    title,
    artist: 'Test Artist',
    album: 'Test Album',
    length: 200,
    ...extra
  }
}

function metaFor(title, extra = {}) {
  return Lyrics.metaFromPlayer(playerFor(title, extra))
}

// Mirrors MediaSource.qml's in-memory session lifecycle without QML: configure
// starts a request, seek bumps the generation, accept applies only if current.
function createMemorySource() {
  let session = Lyrics.createSession()
  return {
    get session() { return session },
    configure(enabled, meta) {
      const res = Lyrics.configure(session, enabled, meta)
      session = res.session
      return res.request
    },
    seek(meta) {
      const res = Lyrics.seek(session, meta)
      session = res.session
      return res.request
    },
    accept(req, payload) {
      const res = Lyrics.accept(session, req.generation, req.trackKey, payload)
      if (res.accepted) session = res.session
      return res.accepted
    },
    view(enabled = true, hasTrack = true, activeIndex = -1) {
      return Media.lyricsView(enabled, hasTrack, session, activeIndex)
    }
  }
}

function withDeadline(args, seconds) {
  const copy = args.slice()
  const i = copy.indexOf('--deadline')
  assert.ok(i >= 0 && i + 1 < copy.length)
  copy[i + 1] = String(seconds)
  return copy
}

function readOwned(name) {
  return fs.readFileSync(path.join(repoRoot, name), 'utf8')
}

test('opt-in lyrics: disabled makes no request; enabling looks up the track once; disabling clears memory', async () => {
  const src = createMemorySource()
  const metaA = metaFor('Synced A')

  assert.equal(src.configure(false, metaA), null)
  assert.equal(src.view(false, true).state, 'off')
  assert.equal(src.view(true, false).state, 'empty')
  assert.equal(src.view(true, false).message, 'No track playing')
  assert.equal(requests.length, 0)

  const req = src.configure(true, metaA)
  assert.ok(req)
  assert.deepEqual(req.args, Lyrics.lookupArgs(metaA))
  assert.equal(req.timeoutMs, Lyrics.LOOKUP_TIMEOUT_MS)
  assert.equal(src.view(true, true).state, 'loading')
  // Enabling alone does not contact the stub; only running the helper does.
  assert.equal(requests.length, 0)

  const payload = await runRequest(req)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].path, '/api/search')
  assert.equal(requests[0].params.track_name, 'Synced A')
  assert.equal(requests[0].params.artist_name, 'Test Artist')
  assert.equal(requests[0].params.album_name, 'Test Album')
  assert.match(requests[0].userAgent, /omarchy-island/)
  assert.equal(payload.status, 'ok')
  assert.equal(payload.synced, true)

  assert.equal(src.accept(req, payload), true)
  assert.equal(src.session.pending, null)
  const viewA = src.view(true, true, Lyrics.activeIndex(src.session.lyrics, 0))
  assert.equal(viewA.state, 'synced')
  assert.equal(viewA.synced, true)
  assert.equal(viewA.lines.length, 5)
  assert.equal(viewA.activeText, 'A zero')

  // Same track again reuses the answered in-memory lyrics, no second request.
  const repeated = src.configure(true, metaA)
  assert.equal(repeated, null)
  assert.equal(src.view(true, true, 0).state, 'synced')
  assert.equal(requests.length, 1)

  // A different track requests once; switching back is a memory cache hit.
  const metaB = metaFor('Synced B', { length: 210 })
  const reqB = src.configure(true, metaB)
  assert.ok(reqB)
  const payloadB = await runRequest(reqB)
  assert.equal(src.accept(reqB, payloadB), true)
  assert.equal(requests.length, 2)
  const viewB = src.view(true, true, Lyrics.activeIndex(src.session.lyrics, 0))
  assert.equal(viewB.state, 'synced')
  assert.equal(viewB.activeText, 'B zero')

  const cachedBack = src.configure(true, metaA)
  assert.equal(cachedBack, null)
  assert.equal(src.view(true, true, 0).activeText, 'A zero')
  assert.equal(requests.length, 2)

  // Disabling clears displayed lyrics, pending work and the memory cache.
  assert.equal(src.configure(false, metaA), null)
  assert.equal(src.session.enabled, false)
  assert.equal(src.session.lyrics, null)
  assert.equal(src.session.pending, null)
  assert.deepEqual(src.session.cache, {})
  assert.equal(src.view(false, true).state, 'off')
  assert.equal(src.view(true, true).state, 'loading')

  // Re-enabling after disable starts a fresh lookup (nothing was persisted).
  const reqC = src.configure(true, metaB)
  assert.ok(reqC)
  assert.ok(reqC.generation > reqB.generation)
  assert.equal(src.accept(reqB, payloadB), false)
  assert.equal(src.view(true, true).state, 'loading')
  assert.equal(src.configure(false, metaA), null)
  assert.equal(requests.length, 2)
})

test('generation guard discards stale track responses and stale seek responses', async () => {
  const src = createMemorySource()
  const metaA = metaFor('Slow A')
  const metaB = metaFor('Slow B', { length: 210 })

  const reqA = src.configure(true, metaA)
  assert.ok(reqA)
  const pendingA = runRequest(reqA)

  const reqB = src.configure(true, metaB)
  assert.ok(reqB)
  assert.ok(reqB.generation > reqA.generation)
  assert.notEqual(reqB.trackKey, reqA.trackKey)
  const pendingB = runRequest(reqB)

  const payloadB = await pendingB
  const payloadA = await pendingA
  assert.equal(src.accept(reqB, payloadB), true)
  let view = src.view(true, true, Lyrics.activeIndex(src.session.lyrics, 0))
  assert.equal(view.state, 'synced')
  assert.equal(view.activeText, 'Slow B line')

  // The late A answer is rejected and cannot replace B's lyrics.
  assert.equal(src.accept(reqA, payloadA), false)
  view = src.view(true, true, Lyrics.activeIndex(src.session.lyrics, 0))
  assert.equal(view.state, 'synced')
  assert.equal(view.activeText, 'Slow B line')
  assert.equal(view.lines.some(line => /Slow A/.test(line.text)), false)

  // Seek during an in-flight lookup bumps the generation; the old answer is
  // discarded and the timeline stays in loading state until the new answer.
  const src2 = createMemorySource()
  const first = src2.configure(true, metaA)
  assert.ok(first)
  const staleSeek = runRequest(first)
  const second = src2.seek(metaA)
  assert.ok(second)
  assert.ok(second.generation > first.generation)
  assert.equal(second.trackKey, first.trackKey)
  const freshSeek = runRequest(second)

  const stalePayload = await staleSeek
  assert.equal(src2.accept(first, stalePayload), false)
  assert.equal(src2.view(true, true).state, 'loading')
  assert.equal(src2.view(true, true).message, 'Loading lyrics')

  const freshPayload = await freshSeek
  assert.equal(src2.accept(second, freshPayload), true)
  view = src2.view(true, true, Lyrics.activeIndex(src2.session.lyrics, 0))
  assert.equal(view.state, 'synced')
  assert.equal(view.activeText, 'Slow A line')

  // A seek after the answer reuses the cache, bumps the generation, and makes
  // the older response stale even though the displayed lyrics stay visible.
  const genBefore = src2.session.generation
  assert.equal(src2.seek(metaA), null)
  assert.ok(src2.session.generation > genBefore)
  assert.equal(src2.view(true, true, 0).activeText, 'Slow A line')
  assert.equal(src2.accept(second, freshPayload), false)
  assert.equal(src2.view(true, true, 0).activeText, 'Slow A line')
})

test('synced lyrics follow the monotonic media anchor across play, pause, rate, and seek', async () => {
  const src = createMemorySource()
  const meta = metaFor('Synced A')
  const req = src.configure(true, meta)
  const payload = await runRequest(req)
  assert.equal(src.accept(req, payload), true)

  const player = playerFor('Synced A', { playing: true, rate: 1 })
  const dur = Media.durationMs(player.length)
  const key = Media.anchorKey(player)
  let anchor = Media.createAnchor(key, 0, 0, true, 1, dur)

  function at(now) {
    const posMs = Math.round(Media.positionAt(anchor, now, dur))
    const idx = Lyrics.activeIndex(src.session.lyrics, posMs)
    return {
      posMs,
      idx,
      view: src.view(true, true, idx)
    }
  }

  assert.equal(at(0).view.activeText, 'A zero')
  assert.equal(at(2100).view.activeText, 'A two')
  assert.equal(at(5100).view.activeText, 'A five')

  anchor = Media.applyEvent(anchor, { type: 'pause' }, 5500, dur)
  assert.equal(at(10000).view.activeText, 'A five')

  anchor = Media.applyEvent(anchor, { type: 'play' }, 12000, dur)
  assert.equal(at(14000).view.activeText, 'A five')
  assert.equal(at(15500).view.activeText, 'A eight')

  anchor = Media.applyEvent(anchor, { type: 'rate', rate: 2 }, 16000, dur)
  assert.equal(at(16500).view.activeText, 'A eight')
  assert.equal(at(17500).view.activeText, 'A twelve')

  anchor = Media.applyEvent(anchor, { type: 'seek', positionMs: 500 }, 18000, dur)
  assert.equal(at(18000).view.activeText, 'A zero')
  assert.equal(at(18500).view.activeText, 'A zero')
  assert.equal(at(19000).view.activeText, 'A two')

  anchor = Media.applyEvent(anchor, { type: 'seek', positionMs: 8200 }, 20000, dur)
  assert.equal(at(20000).view.activeText, 'A eight')
  assert.equal(at(20000).idx, 3)
})

test('static, no-match, unavailable, timeout, bad-endpoint, and helper failures are explicit', async () => {
  // Static (unsynced) lyrics are a fixed full view with no active line.
  const staticSrc = createMemorySource()
  const metaStatic = metaFor('Static A')
  const staticReq = staticSrc.configure(true, metaStatic)
  const staticPayload = await runRequest(staticReq)
  assert.equal(staticPayload.status, 'ok')
  assert.equal(staticPayload.synced, false)
  assert.deepEqual(staticPayload.lines, [
    { timeMs: 0, text: 'Static one' },
    { timeMs: 0, text: 'Second two & more' }
  ])
  assert.equal(staticSrc.accept(staticReq, staticPayload), true)
  let view = staticSrc.view(true, true, Lyrics.activeIndex(staticSrc.session.lyrics, 5000))
  assert.equal(view.state, 'static')
  assert.equal(view.synced, false)
  assert.equal(view.activeIndex, -1)
  assert.equal(view.activeText, '')
  assert.equal(view.message, '')
  assert.deepEqual(view.lines.map(line => line.text), ['Static one', 'Second two & more'])
  assert.equal(Lyrics.activeIndex(staticSrc.session.lyrics, 5000), -1)

  // No match is an explicit message, not placeholder lyrics.
  const noMatchSrc = createMemorySource()
  const metaNone = metaFor('No Match')
  const noMatchReq = noMatchSrc.configure(true, metaNone)
  const noMatchPayload = await runRequest(noMatchReq)
  assert.deepEqual(noMatchPayload, { status: 'no-match', synced: false, lines: [] })
  assert.equal(noMatchSrc.accept(noMatchReq, noMatchPayload), true)
  view = noMatchSrc.view(true, true)
  assert.equal(view.state, 'no-match')
  assert.equal(view.message, 'No lyrics found')
  assert.deepEqual(view.lines, [])
  assert.equal(view.error, '')

  // Unavailable answers show their error code and are not cached: a seek
  // starts a fresh lookup instead of silently reusing the failure.
  const unavailableSrc = createMemorySource()
  const metaLimited = metaFor('Rate Limited')
  const limitedReq = unavailableSrc.configure(true, metaLimited)
  const limitedPayload = await runRequest(limitedReq)
  assert.equal(limitedPayload.status, 'unavailable')
  assert.equal(limitedPayload.error, 'rate-limited')
  assert.deepEqual(limitedPayload.lines, [])
  assert.equal(JSON.stringify(limitedPayload).includes('Rate Limited'), false)
  assert.equal(unavailableSrc.accept(limitedReq, limitedPayload), true)
  view = unavailableSrc.view(true, true)
  assert.equal(view.state, 'unavailable')
  assert.equal(view.error, 'rate-limited')
  assert.equal(view.message, 'Lyrics unavailable (rate-limited)')
  assert.equal(unavailableSrc.session.cache[limitedReq.trackKey], undefined)
  const retry = unavailableSrc.seek(metaLimited)
  assert.ok(retry)
  assert.ok(retry.generation > limitedReq.generation)
  assert.equal(unavailableSrc.view(true, true).state, 'unavailable')
  assert.equal(unavailableSrc.view(true, true).message, 'Lyrics unavailable (rate-limited)')

  const brokenSrc = createMemorySource()
  const brokenReq = brokenSrc.configure(true, metaFor('Server Error'))
  const brokenPayload = await runRequest(brokenReq)
  assert.equal(brokenPayload.status, 'unavailable')
  assert.equal(brokenPayload.error, 'http-500')
  assert.equal(brokenSrc.accept(brokenReq, brokenPayload), true)
  assert.equal(brokenSrc.view(true, true).message, 'Lyrics unavailable (http-500)')

  // A non-loopback endpoint is rejected by the helper before any network call.
  const badEndpointSrc = createMemorySource()
  const badEndpointReq = badEndpointSrc.configure(true, metaFor('Synced A'))
  const requestsBefore = requests.length
  const badEndpointPayload = await runRequest(badEndpointReq, {
    ISLAND_LYRICS_TEST_ENDPOINT: 'http://example.com/api/search'
  })
  assert.equal(requestsBefore, requests.length)
  assert.equal(badEndpointPayload.status, 'unavailable')
  assert.equal(badEndpointPayload.error, 'bad-endpoint')
  assert.equal(badEndpointSrc.accept(badEndpointReq, badEndpointPayload), true)
  assert.equal(badEndpointSrc.view(true, true).message, 'Lyrics unavailable (bad-endpoint)')

  // A deliberately short deadline proves the timeout path without waiting.
  const timeoutSrc = createMemorySource()
  const metaSlow = metaFor('Slow')
  const timeoutReq = timeoutSrc.configure(true, metaSlow)
  const started = Date.now()
  const timeoutPayload = await runHelperJson(withDeadline(timeoutReq.args, 0.2))
  const elapsed = Date.now() - started
  assert.ok(elapsed < 3000, `timeout lookup took ${elapsed}ms`)
  assert.equal(timeoutPayload.status, 'unavailable')
  assert.equal(timeoutPayload.error, 'timeout')
  assert.deepEqual(timeoutPayload.lines, [])
  assert.equal(JSON.stringify(timeoutPayload).includes('Slow'), false)
  assert.equal(JSON.stringify(timeoutPayload).includes('Test Artist'), false)
  assert.equal(timeoutSrc.accept(timeoutReq, timeoutPayload), true)
  view = timeoutSrc.view(true, true)
  assert.equal(view.state, 'unavailable')
  assert.equal(view.message, 'Lyrics unavailable (timeout)')

  // A missing helper executable is an explicit failure, never fake lyrics.
  const missingSrc = createMemorySource()
  const missingReq = missingSrc.configure(true, metaFor('Synced A'))
  const missingPath = path.join(os.tmpdir(), `island-lyrics-missing-${process.pid}`)
  const missingRun = await runHelperAt(missingPath, missingReq.args, {
    ISLAND_LYRICS_TEST_ENDPOINT: baseUrl
  })
  assert.ok(missingRun.error)
  assert.equal(missingRun.code, 1)
  assert.equal(missingRun.stdout, '')
  const helperExit = { status: 'unavailable', synced: false, lines: [], error: 'helper-exit' }
  assert.equal(missingSrc.accept(missingReq, helperExit), true)
  assert.equal(missingSrc.view(true, true).message, 'Lyrics unavailable (helper-exit)')
})

test('markup stays plain text and a lookup writes nothing to disk', async () => {
  const src = createMemorySource()
  const meta = metaFor('Markup A')
  const req = src.configure(true, meta)
  const payload = await runRequest(req)
  assert.equal(payload.status, 'ok')
  assert.deepEqual(payload.lines, [
    { timeMs: 500, text: 'Hello & world' },
    { timeMs: 3000, text: 'lit' }
  ])
  for (const line of payload.lines) {
    assert.equal(/[<>]/.test(line.text), false)
  }
  assert.equal(src.accept(req, payload), true)
  const view = src.view(true, true, Lyrics.activeIndex(src.session.lyrics, 600))
  assert.equal(view.state, 'synced')
  assert.equal(view.activeText, 'Hello & world')
  for (const line of view.lines) {
    assert.equal(/[<>]/.test(line.text), false)
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'island-lyrics-mem-'))
  try {
    const env = {
      HOME: path.join(root, 'home'),
      XDG_CONFIG_HOME: path.join(root, 'config'),
      XDG_CACHE_HOME: path.join(root, 'cache'),
      XDG_DATA_HOME: path.join(root, 'data'),
      XDG_STATE_HOME: path.join(root, 'state'),
      TMPDIR: path.join(root, 'tmp')
    }
    const diskSrc = createMemorySource()
    const diskMeta = metaFor('Synced A')
    const diskReq = diskSrc.configure(true, diskMeta)
    const diskPayload = await runRequest(diskReq, env)
    assert.equal(diskPayload.status, 'ok')
    assert.equal(diskSrc.accept(diskReq, diskPayload), true)
    // Cache operations stay in the session object; no files or directories
    // appear under any of the redirected home/XDG/TMP locations.
    assert.equal(diskSrc.configure(true, metaFor('Synced B', { length: 210 })) !== null, true)
    assert.equal(diskSrc.configure(false, diskMeta), null)
    assert.deepEqual(fs.readdirSync(root), [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('MediaSource.qml contracts: real MPRIS writes, monotonic anchor, opt-in single-process lyrics', () => {
  const source = readOwned('MediaSource.qml')

  // Opt-in default and public view wiring.
  assert.match(source, /property bool lyricsEnabled: false/)
  assert.match(source, /property bool cardShown: false/)
  assert.match(source, /readonly property var lyricsView: Media\.lyricsView\(src\.lyricsEnabled, src\.hasLyricsTrack, src\.lyricsSession, src\.lyricsActiveIndex\)/)
  assert.match(source, /readonly property int lyricsActiveIndex: Lyrics\.activeIndex\(src\.lyricsSession\.lyrics, Math\.round\(src\.positionSeconds \* 1000\)\)/)

  // Monotonic clock and rate-aware anchor, resynced on player changes/seek.
  assert.match(source, /Media\.createClock\(Date\.now\(\)\)/)
  assert.match(source, /Media\.advanceClock\(src\.clock, Date\.now\(\)\)/)
  assert.match(source, /Media\.reconcileAnchor\(src\.anchor, p, now, src\.anchorState\)/)
  assert.match(source, /Media\.positionAt\(a, src\.monoMs, Media\.durationMs\(p\.length\)\) \/ 1000/)
  assert.match(source, /type: "seek", trackKey: key, positionMs: targetMs/)
  assert.match(source, /pending: \{ targetMs: targetMs, at: now \}/)
  assert.match(source, /interval: 1000[\s\S]*?running: src\.enabled && src\.cardShown && src\.chosen !== null && src\.chosen\.playing/)
  assert.match(source, /if \(p\) p\.positionChanged\(\)/)

  // Real MPRIS methods/properties via the player object; no external CLI or
  // optimistic state.
  assert.match(source, /Media\.writePlan\(src\.chosen, action, value\)/)
  assert.match(source, /Media\.writePlan\(src\.chosen, "seek", Number\(seconds\)\)/)
  assert.match(source, /p\.shuffle = plan\.value === true/)
  assert.match(source, /p\.loopState = plan\.value/)
  assert.match(source, /p\.rate = plan\.value/)
  assert.match(source, /p\.position = plan\.value/)
  assert.match(source, /p\.togglePlaying\(\)/)
  assert.match(source, /p\.next\(\)/)
  assert.match(source, /p\.previous\(\)/)
  assert.match(source, /if \(plan\.field === "shuffle"\)|else if \(plan\.field === "rate"\)/)
  assert.match(source, /function act\(action, value\)[\s\S]*?if \(a === "shuffle"\) return src\.cycleShuffle\(\)[\s\S]*?if \(a === "loop"\) return src\.cycleLoop\(\)[\s\S]*?if \(a === "rate"\) return src\.cycleRate\(\)/)
  assert.equal(/playerctl/i.test(source), false)
  assert.equal(/objectName:\s*"favorite|favoriteRequested|favoriteButton/i.test(source), false)

  // Lyrics helper: resolved path plus argv array, no shell, one Process only.
  assert.match(source, /decodeURIComponent\(Qt\.resolvedUrl\("bin\/island-lyrics"\)/)
  assert.match(source, /proc\.command = \[src\.lyricsHelperPath\]\.concat\(req\.args\)/)
  assert.equal((source.match(/\bProcess\s*\{/g) || []).length, 1)
  assert.equal(/"\/bin\/sh"|"sh",\s*"-c"|bash -c|execFile/i.test(source), false)
  assert.equal(/FileView|XMLHttpRequest|fetch\s*\(|localStorage|sqlite|curl|wget/i.test(source), false)

  // Only one helper can run; hide, disable, track change, seek, timeout, and
  // helper completion all kill it or reject stale answers.
  assert.match(source, /function killLyrics\(\)[\s\S]*?src\.lyricsProc = null[\s\S]*?src\.lyricsRequest = null[\s\S]*?proc\.signal\(15\)[\s\S]*?proc\.running = false[\s\S]*?proc\.destroy\(\)/)
  assert.match(source, /function startLyrics\(req\) \{[\s\S]*?src\.killLyrics\(\)[\s\S]*?proc\.command = \[src\.lyricsHelperPath\]\.concat\(req\.args\)/)
  assert.match(source, /if \(src\.lyricsEnabled\) src\.syncLyrics\(\)[\s\S]*?else src\.disableLyrics\(\)/)
  assert.match(source, /onCardShownChanged: if \(src\.initialized\) \{[\s\S]*?if \(src\.cardShown\) \{[\s\S]*?src\.touch\(\)[\s\S]*?src\.handleChosen\(\)[\s\S]*?\} else \{[\s\S]*?src\.syncLyrics\(\)/)

  const syncStart = source.indexOf('function syncLyrics()')
  const syncEnd = source.indexOf('function lyricsAfterSeek()')
  assert.ok(syncStart > 0 && syncEnd > syncStart)
  const syncBody = source.slice(syncStart, syncEnd)
  const disabledIdx = syncBody.indexOf('if (!src.lyricsEnabled)')
  const hiddenIdx = syncBody.indexOf('if (!src.cardShown)')
  const noTrackIdx = syncBody.indexOf('if (!src.hasLyricsTrack)')
  const startIdx = syncBody.indexOf('src.startLyrics(')
  assert.ok(disabledIdx >= 0 && hiddenIdx > disabledIdx && noTrackIdx > hiddenIdx && startIdx > noTrackIdx)
  assert.match(syncBody.slice(disabledIdx, hiddenIdx), /src\.disableLyrics\(\)[\s\S]*?return/)
  assert.match(syncBody.slice(hiddenIdx, noTrackIdx), /src\.killLyrics\(\)[\s\S]*?return/)
  assert.match(syncBody.slice(noTrackIdx, startIdx), /src\.killLyrics\(\)/)

  assert.match(source, /Lyrics\.configure\(s, true, src\.lyricsMeta\)/)
  assert.match(source, /function lyricsAfterSeek\(\)[\s\S]*?src\.killLyrics\(\)[\s\S]*?Lyrics\.seek\(src\.lyricsSession, src\.lyricsMeta\)/)
  assert.match(source, /onTriggered: \{[\s\S]*?var req = lyricsTimeout\.request[\s\S]*?if \(!req \|\| src\.lyricsRequest !== req\) return[\s\S]*?src\.killLyrics\(\)[\s\S]*?error: "timeout"/)
  assert.match(source, /lyricsTimeout\.request = req/)
  assert.match(source, /function deliverLyrics\(req, payload\)[\s\S]*?Lyrics\.accept\(src\.lyricsSession, req\.generation, req\.trackKey, payload\)[\s\S]*?if \(res\.accepted\) src\.lyricsSession = res\.session/)
  assert.match(source, /if \(src\.lyricsRequest !== req\) return/)
  assert.match(source, /exitCode === 0[\s\S]*?error: "helper-exit"/)
  assert.match(source, /error: "helper-start"/)
  assert.match(source, /error: "timeout"/)
  assert.match(source, /src\.lyricsAfterSeek\(\)/)

  // Parent-owned opt-in setting default exists; only wiring is left to the parent.
  assert.match(readOwned('Settings.js'), /lyrics: false/)
})

test('media controls and lyrics view expose self-contained public API and capability-gated UI', () => {
  const controls = readOwned('MediaControls.qml')
  const lyrics = readOwned('MediaLyricsView.qml')

  // MediaControls public properties and signals for parent wiring.
  assert.match(controls, /property var activity: null/)
  assert.match(controls, /property color textColor/)
  assert.match(controls, /property color mutedColor/)
  assert.match(controls, /property color accentColor/)
  assert.match(controls, /property string fontFamily/)
  assert.match(controls, /property real scrub: -1/)
  for (const signal of [
    'signal shuffleRequested()',
    'signal loopRequested()',
    'signal rateRequested()',
    'signal previousRequested()',
    'signal toggleRequested()',
    'signal nextRequested()',
    'signal seekRequested(real seconds)'
  ]) {
    assert.ok(controls.includes(signal), `missing ${signal}`)
  }
  assert.match(controls, /readonly property bool canShuffle: controls\.ctrl\.canShuffle/)
  assert.match(controls, /readonly property bool canLoop: controls\.ctrl\.canLoop/)
  assert.match(controls, /readonly property bool canRate: controls\.ctrl\.canRate/)
  assert.match(controls, /readonly property bool canSeek: controls\.ctrl\.canSeek/)
  assert.match(controls, /readonly property bool positionSupported: controls\.ctrl\.positionSupported/)
  assert.match(controls, /visible: controls\.ctrl\.canShuffle\n\s+enabled: controls\.ctrl\.canShuffle/)
  assert.match(controls, /visible: controls\.ctrl\.canPrevious\n\s+enabled: controls\.ctrl\.canPrevious/)
  assert.match(controls, /visible: controls\.ctrl\.canTogglePlaying\n\s+enabled: controls\.ctrl\.canTogglePlaying/)
  assert.match(controls, /visible: controls\.ctrl\.canNext\n\s+enabled: controls\.ctrl\.canNext/)
  assert.match(controls, /visible: controls\.ctrl\.canLoop\n\s+enabled: controls\.ctrl\.canLoop/)
  assert.match(controls, /visible: controls\.ctrl\.canRate\n\s+enabled: controls\.ctrl\.canRate/)
  assert.match(controls, /visible: controls\.progressVisible/)
  assert.match(controls, /enabled: controls\.ctrl\.canSeek/)
  assert.match(controls, /onClicked: controls\.shuffleRequested\(\)/)
  assert.match(controls, /onClicked: controls\.loopRequested\(\)/)
  assert.match(controls, /onClicked: controls\.rateRequested\(\)/)
  assert.match(controls, /onClicked: controls\.previousRequested\(\)/)
  assert.match(controls, /onClicked: controls\.toggleRequested\(\)/)
  assert.match(controls, /onClicked: controls\.nextRequested\(\)/)
  assert.match(controls, /function seekAt\(x, trackWidth, done\)[\s\S]*?if \(!\(len > 0\) \|\| trackWidth <= 0 \|\| !controls\.ctrl\.canSeek\) return/)
  assert.match(controls, /if \(done === true\) \{\n\s+controls\.scrub = -1\n\s+controls\.seekRequested\(Media\.seekTarget\(f, len\)\)/)
  assert.equal(/favoriteButton|objectName:\s*"favorite|favoriteRequested/i.test(controls), false)
  assert.deepEqual(controls.match(/^import .*$/gm), ['import QtQuick 6.11', 'import "Media.js" as Media'])
  assert.equal(/FileView|XMLHttpRequest|fetch\s*\(|Process\s*\{|playerctl/i.test(controls), false)
  assert.match(controls, /textFormat: Text\.PlainText/)
  assert.equal(/RichText/.test(controls), false)

  // MediaLyricsView public properties and state shape.
  assert.match(lyrics, /property bool lyricsEnabled: false/)
  assert.match(lyrics, /property var view: null/)
  assert.match(lyrics, /readonly property string lyricsState:/)
  assert.match(lyrics, /readonly property var lines:/)
  assert.match(lyrics, /readonly property int activeIndex:/)
  assert.match(lyrics, /readonly property string error:/)
  assert.match(lyrics, /readonly property bool synced:/)
  assert.match(lyrics, /readonly property string activeText:/)
  assert.match(lyrics, /readonly property string message:/)
  assert.match(lyrics, /readonly property string staticText:/)
  assert.match(lyrics, /readonly property string previousLineText:/)
  assert.match(lyrics, /readonly property string nextLineText:/)
  assert.match(lyrics, /readonly property string upcomingLineText:/)
  assert.match(lyrics, /visible: lyrics\.lyricsEnabled && lyrics\.lyricsState !== "off" && lyrics\.lyricsState !== "empty"/)
  assert.match(lyrics, /objectName: "syncedLyrics"/)
  assert.match(lyrics, /objectName: "staticLyrics"/)
  assert.match(lyrics, /objectName: "lyricsMessage"/)
  assert.match(lyrics, /objectName: "activeLyricLine"/)
  assert.match(lyrics, /objectName: "staticLyricsText"/)
  assert.match(lyrics, /textFormat: Text\.PlainText/)
  assert.equal(/RichText/.test(lyrics), false)
  assert.match(lyrics, /if \(lyrics\.lyricsState === "loading"\) return "Loading lyrics"/)
  assert.match(lyrics, /if \(lyrics\.lyricsState === "no-match"\) return "No lyrics found"/)
  assert.match(lyrics, /if \(lyrics\.lyricsState === "unavailable"\) return "Lyrics unavailable \(" \+ \(lyrics\.error \|\| "unavailable"\) \+ "\)"/)
  assert.deepEqual(lyrics.match(/^import .*$/gm), ['import QtQuick 6.11'])
  assert.equal(/Process\s*\{|FileView|XMLHttpRequest|fetch\s*\(|Media\.js|Settings/i.test(lyrics), false)
})

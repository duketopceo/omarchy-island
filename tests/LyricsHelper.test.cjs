'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const path = require('node:path')
const { execFile } = require('node:child_process')

const helper = path.join(__dirname, '..', 'bin', 'island-lyrics')

let server
let baseUrl
let requests = []
let timers = []

const records = {
  'Synced Song': [
    {
      duration: 250,
      instrumental: false,
      syncedLyrics: '[00:00.00] wrong duration',
      plainLyrics: 'wrong duration'
    },
    {
      duration: 200,
      instrumental: false,
      syncedLyrics: '[00:00.00] <b>Hello</b> &amp; <i>world</i>\n[00:02.50] second line',
      plainLyrics: 'static should not win'
    }
  ],
  'Prefer Synced': [
    { duration: 200, instrumental: false, syncedLyrics: null, plainLyrics: 'plain exact' },
    { duration: 201, instrumental: false, syncedLyrics: '[00:01.00] synced wins', plainLyrics: '' }
  ],
  'Tolerance Song': [
    { duration: 201.5, instrumental: false, syncedLyrics: '[00:01.00] close enough', plainLyrics: '' }
  ],
  'Plain Song': [
    { duration: 199, instrumental: false, syncedLyrics: null, plainLyrics: '<i>line one</i><br>line &amp; <b>two</b>' }
  ],
  'Markup Synced': [
    {
      duration: 200,
      instrumental: false,
      syncedLyrics: '[00:01.00] <b>Hello</b> <script>x()</script>&amp; <i>world</i>\n[00:03.00] <!-- hidden --> &lt;i&gt;lit&lt;/i&gt;',
      plainLyrics: ''
    }
  ],
  'No Match': [],
  'Wrong Duration': [
    { duration: 250, instrumental: false, syncedLyrics: '[00:01.00] too far off', plainLyrics: '' }
  ],
  'Instrumental': [
    { duration: 200, instrumental: true, syncedLyrics: '[00:01.00] instrumental', plainLyrics: '' }
  ]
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
  if (title === 'Bad JSON') return send(200, 'not json')
  if (title === 'NotFound') return send(404, { error: 'missing' })
  if (title === 'Slow') {
    const timer = setTimeout(() => send(200, []), 1500)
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
})

function runHelper(args, env = {}) {
  return new Promise(resolve => {
    execFile(helper, args, {
      env: { ...process.env, ...env },
      encoding: 'utf8',
      timeout: 8000,
      killSignal: 'SIGKILL'
    }, (error, stdout, stderr) => {
      resolve({
        code: error && typeof error.code === 'number' ? error.code : (error ? 1 : 0),
        error,
        stdout,
        stderr
      })
    })
  })
}

async function runJson(args, env = {}) {
  const result = await runHelper(args, { ISLAND_LYRICS_TEST_ENDPOINT: baseUrl, ...env })
  assert.equal(result.error, null, result.stderr)
  assert.equal(result.code, 0)
  assert.equal(result.stderr, '')
  const lines = result.stdout.trim().split('\n')
  assert.equal(lines.length, 1)
  return JSON.parse(lines[0])
}

test('helper searches the local stub by title, artist, and album and prefers synced lines', async () => {
  const out = await runJson([
    '--title', 'Synced Song', '--artist', 'Artist & Co', '--album', 'Album', '--duration', '200'
  ])
  assert.equal(requests.length, 1)
  assert.equal(requests[0].path, '/api/search')
  assert.equal(requests[0].params.track_name, 'Synced Song')
  assert.equal(requests[0].params.artist_name, 'Artist & Co')
  assert.equal(requests[0].params.album_name, 'Album')
  assert.match(requests[0].userAgent, /omarchy-island/)

  assert.deepEqual(out, {
    status: 'ok',
    synced: true,
    lines: [
      { timeMs: 0, text: 'Hello & world' },
      { timeMs: 2500, text: 'second line' }
    ]
  })
})

test('helper prefers duration-consistent synced lyrics over plain and rejects far matches', async () => {
  const preferred = await runJson(['--title', 'Prefer Synced', '--duration', '200'])
  assert.equal(preferred.status, 'ok')
  assert.equal(preferred.synced, true)
  assert.deepEqual(preferred.lines, [{ timeMs: 1000, text: 'synced wins' }])

  const tolerant = await runJson(['--title', 'Tolerance Song', '--duration', '200'])
  assert.equal(tolerant.status, 'ok')
  assert.equal(tolerant.lines[0].text, 'close enough')

  const wrong = await runJson(['--title', 'Wrong Duration', '--duration', '200'])
  assert.deepEqual(wrong, { status: 'no-match', synced: false, lines: [] })
})

test('helper falls back to static plain lyrics when synced lyrics are absent', async () => {
  const out = await runJson(['--title', 'Plain Song', '--duration', '200'])
  assert.deepEqual(out, {
    status: 'ok',
    synced: false,
    lines: [
      { timeMs: 0, text: 'line one' },
      { timeMs: 0, text: 'line & two' }
    ]
  })
})

test('helper output containing markup remains plain text', async () => {
  const out = await runJson(['--title', 'Markup Synced', '--duration', '200'])
  assert.equal(out.status, 'ok')
  assert.deepEqual(out.lines, [
    { timeMs: 1000, text: 'Hello & world' },
    { timeMs: 3000, text: 'lit' }
  ])
  for (const line of out.lines) {
    assert.equal(/[<>]/.test(line.text), false)
  }
})

test('helper returns no-match for empty results, 404, and instrumental records', async () => {
  assert.deepEqual(await runJson(['--title', 'No Match', '--duration', '200']), {
    status: 'no-match', synced: false, lines: []
  })
  assert.deepEqual(await runJson(['--title', 'NotFound']), {
    status: 'no-match', synced: false, lines: []
  })
  assert.deepEqual(await runJson(['--title', 'Instrumental', '--duration', '200']), {
    status: 'no-match', synced: false, lines: []
  })
})

test('helper reports rate limits and server errors as unavailable without metadata', async () => {
  const limited = await runJson(['--title', 'Rate Limited', '--duration', '200'])
  assert.equal(limited.status, 'unavailable')
  assert.equal(limited.error, 'rate-limited')
  assert.deepEqual(limited.lines, [])
  assert.equal(JSON.stringify(limited).includes('Rate Limited'), false)

  const broken = await runJson(['--title', 'Server Error', '--duration', '200'])
  assert.equal(broken.status, 'unavailable')
  assert.equal(broken.error, 'http-500')

  const badJson = await runJson(['--title', 'Bad JSON'])
  assert.equal(badJson.status, 'unavailable')
  assert.equal(badJson.error, 'bad-response')
})

test('helper enforces a strict timeout and reports timeout as unavailable', async () => {
  const started = Date.now()
  const out = await runJson(['--title', 'Slow', '--duration', '200', '--deadline', '0.3'])
  const elapsed = Date.now() - started
  assert.equal(out.status, 'unavailable')
  assert.equal(out.error, 'timeout')
  assert.ok(elapsed < 3000, `helper took ${elapsed} ms`)
})

test('helper makes no request without a title and fails closed on a bad endpoint override', async () => {
  const empty = await runJson(['--artist', 'Artist', '--album', 'Album'])
  assert.deepEqual(empty, { status: 'no-match', synced: false, lines: [] })
  assert.equal(requests.length, 0)

  const bad = await runJson(['--title', 'Synced Song'], {
    ISLAND_LYRICS_TEST_ENDPOINT: 'http://example.com/api/search'
  })
  assert.deepEqual(bad, { status: 'unavailable', synced: false, lines: [], error: 'bad-endpoint' })
  assert.equal(requests.length, 0)

  const httpsLoopback = await runJson(['--title', 'Synced Song'], {
    ISLAND_LYRICS_TEST_ENDPOINT: 'https://127.0.0.1:9999/api/search'
  })
  assert.equal(httpsLoopback.error, 'bad-endpoint')
  assert.equal(requests.length, 0)
})

test('helper sanitizes metadata before sending it as query parameters', async () => {
  await runJson(['--title', '  Song <b>Title</b>\n', '--artist', 'A &amp; B'])
  assert.equal(requests.length, 1)
  assert.equal(requests[0].params.track_name, 'Song Title')
  assert.equal(requests[0].params.artist_name, 'A & B')
  assert.equal('album_name' in requests[0].params, false)
})

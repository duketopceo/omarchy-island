'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync, spawn } = require('node:child_process')
const Shelf = require('../Shelf.js')

const HELPER = path.join(__dirname, '..', 'bin', 'island-shelf')
const NOW = 2000000000000

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'island-shelf-store-'))
  const state = path.join(root, 'state')
  const files = path.join(root, 'files')
  fs.mkdirSync(state)
  fs.mkdirSync(files)
  return {
    root,
    state,
    files,
    store: path.join(state, 'omarchy-island', 'shelf.json'),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true })
  }
}

function touch(files, name) {
  const p = path.join(files, name)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, name)
  return p
}

function envFor(state, extra = {}) {
  const env = { ...process.env }
  delete env.XDG_STATE_HOME
  env.XDG_STATE_HOME = state
  return { ...env, ...extra }
}

function run(args, { state, input = '', extraEnv = {} }) {
  return spawnSync('python3', [HELPER, ...args], {
    input,
    encoding: 'utf8',
    env: envFor(state, extraEnv)
  })
}

function save(state, items, now = NOW) {
  return run(['save', '--now', String(now)], { state, input: JSON.stringify({ items }) })
}

test('save writes a versioned 0600 store preserving timestamps and order', () => {
  const f = fixture()
  try {
    const a = touch(f.files, 'a.txt')
    const b = touch(f.files, 'b.txt')
    const items = [{ path: a, at: NOW - 5000 }, { path: b, at: NOW - 100 }]
    const r = save(f.state, items)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stderr, '')
    assert.equal(r.stdout.endsWith('\n'), true)
    assert.deepEqual(JSON.parse(r.stdout), { items })
    assert.deepEqual(JSON.parse(fs.readFileSync(f.store, 'utf8')), { version: 1, items })
    assert.equal(fs.statSync(f.store).mode & 0o777, 0o600)
    assert.deepEqual(fs.readdirSync(path.dirname(f.store)), ['shelf.json'])

    const loaded = run(['load', '--now', String(NOW)], { state: f.state })
    assert.equal(loaded.status, 0, loaded.stderr)
    assert.deepEqual(JSON.parse(loaded.stdout), { items })

    fs.chmodSync(f.store, 0o644)
    const again = save(f.state, items)
    assert.equal(again.status, 0, again.stderr)
    assert.equal(fs.statSync(f.store).mode & 0o777, 0o600)
  } finally {
    f.cleanup()
  }
})

test('load prunes expired and missing entries and rewrites them out of the store', () => {
  const f = fixture()
  try {
    const live = touch(f.files, 'live.txt')
    const expired = touch(f.files, 'expired.txt')
    const missing = path.join(f.files, 'missing.txt')
    fs.mkdirSync(path.dirname(f.store), { recursive: true })
    fs.writeFileSync(f.store, JSON.stringify({
      version: 1,
      items: [
        { path: live, at: NOW - 1000 },
        { path: expired, at: NOW - Shelf.TTL_MS },
        { path: missing, at: NOW - 10 }
      ]
    }), { mode: 0o644 })

    const r = run(['load', '--now', String(NOW)], { state: f.state })
    assert.equal(r.status, 0, r.stderr)
    const expected = [{ path: live, at: NOW - 1000 }]
    assert.deepEqual(JSON.parse(r.stdout), { items: expected })
    assert.deepEqual(JSON.parse(fs.readFileSync(f.store, 'utf8')), { version: 1, items: expected })
    assert.equal(fs.statSync(f.store).mode & 0o777, 0o600)
    assert.equal(fs.existsSync(expired), true)
  } finally {
    f.cleanup()
  }
})

test('a saved file that disappears is pruned at load and not written back', () => {
  const f = fixture()
  try {
    const keep = touch(f.files, 'keep.txt')
    const gone = touch(f.files, 'gone.txt')
    let r = save(f.state, [{ path: gone, at: NOW - 2000 }, { path: keep, at: NOW - 1000 }])
    assert.equal(r.status, 0, r.stderr)
    fs.unlinkSync(gone)

    r = run(['load', '--now', String(NOW)], { state: f.state })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout), { items: [{ path: keep, at: NOW - 1000 }] })
    const onDisk = JSON.parse(fs.readFileSync(f.store, 'utf8'))
    assert.deepEqual(onDisk, { version: 1, items: [{ path: keep, at: NOW - 1000 }] })
    assert.equal(JSON.stringify(onDisk).includes('gone.txt'), false)
  } finally {
    f.cleanup()
  }
})

test('duplicate drops collapse to one newest entry and refresh the hour TTL', () => {
  const f = fixture()
  try {
    const a = touch(f.files, 'a.txt')
    const b = touch(f.files, 'b.txt')
    const input = [
      { path: a, at: NOW - Shelf.TTL_MS + 500 },
      { path: b, at: NOW - 1000 },
      { path: a, at: NOW }
    ]
    const r = save(f.state, input)
    assert.equal(r.status, 0, r.stderr)
    const expected = [{ path: b, at: NOW - 1000 }, { path: a, at: NOW }]
    assert.deepEqual(JSON.parse(r.stdout), { items: expected })
    assert.deepEqual(JSON.parse(fs.readFileSync(f.store, 'utf8')).items, expected)

    // The refreshed duplicate outlives its original drop time; the other
    // entry, dropped at NOW - 1000, expires one second earlier.
    const live = run(['load', '--now', String(NOW + Shelf.TTL_MS - 1)], { state: f.state })
    assert.equal(live.status, 0, live.stderr)
    assert.deepEqual(JSON.parse(live.stdout).items, [{ path: a, at: NOW }])

    const expired = run(['load', '--now', String(NOW + Shelf.TTL_MS)], { state: f.state })
    assert.equal(expired.status, 0, expired.stderr)
    assert.deepEqual(JSON.parse(expired.stdout).items, [])
    assert.deepEqual(JSON.parse(fs.readFileSync(f.store, 'utf8')), { version: 1, items: [] })
  } finally {
    f.cleanup()
  }
})

test('the stored cap keeps the thirty newest files with timestamps intact', () => {
  const f = fixture()
  try {
    const total = Shelf.MAX_ITEMS + 5
    const items = []
    for (let i = 0; i < total; i++) {
      items.push({ path: touch(f.files, 'file-' + i), at: NOW - 10000 + i })
    }
    const r = save(f.state, items)
    assert.equal(r.status, 0, r.stderr)
    const out = JSON.parse(r.stdout).items
    assert.equal(out.length, Shelf.MAX_ITEMS)
    assert.deepEqual(out, items.slice(total - Shelf.MAX_ITEMS))
    assert.deepEqual(JSON.parse(fs.readFileSync(f.store, 'utf8')).items, out)
  } finally {
    f.cleanup()
  }
})

test('save revalidates existence and returns the canonical persisted model', () => {
  const f = fixture()
  try {
    const keep = touch(f.files, 'keep.txt')
    const missing = path.join(f.files, 'nope.txt')
    const r = save(f.state, [{ path: keep, at: NOW - 100 }, { path: missing, at: NOW - 50 }])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout).items, [{ path: keep, at: NOW - 100 }])
    assert.deepEqual(JSON.parse(fs.readFileSync(f.store, 'utf8')).items,
      [{ path: keep, at: NOW - 100 }])
  } finally {
    f.cleanup()
  }
})

test('load leaves a canonical store untouched while prune rewrites it', () => {
  const f = fixture()
  try {
    const a = touch(f.files, 'a.txt')
    let r = save(f.state, [{ path: a, at: NOW - 1000 }])
    assert.equal(r.status, 0, r.stderr)
    const old = new Date(1600000000000)
    fs.utimesSync(f.store, old, old)

    r = run(['load', '--now', String(NOW)], { state: f.state })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.statSync(f.store).mtimeMs, old.getTime())

    r = run(['prune', '--now', String(NOW)], { state: f.state })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout).items, [{ path: a, at: NOW - 1000 }])
    assert.notEqual(fs.statSync(f.store).mtimeMs, old.getTime())

    r = run(['prune', '--now', String(NOW + Shelf.TTL_MS)], { state: f.state })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout).items, [])
    assert.deepEqual(JSON.parse(fs.readFileSync(f.store, 'utf8')), { version: 1, items: [] })
  } finally {
    f.cleanup()
  }
})

test('clear removes persisted state and succeeds when the store is already absent', () => {
  const f = fixture()
  try {
    const a = touch(f.files, 'a.txt')
    let r = save(f.state, [{ path: a, at: NOW - 100 }])
    assert.equal(r.status, 0, r.stderr)

    r = run(['clear'], { state: f.state })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stderr, '')
    assert.deepEqual(JSON.parse(r.stdout), { items: [] })
    assert.equal(fs.existsSync(f.store), false)

    r = run(['load', '--now', String(NOW)], { state: f.state })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout), { items: [] })
    assert.equal(fs.existsSync(f.store), false)

    r = run(['clear'], { state: f.state })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout), { items: [] })

    const untouched = path.join(f.root, 'never-created')
    r = run(['clear'], { state: untouched })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout), { items: [] })
    assert.equal(fs.existsSync(path.join(untouched, 'omarchy-island')), false)
  } finally {
    f.cleanup()
  }
})

test('corrupt or unsupported stores fail loudly without being overwritten', () => {
  const f = fixture()
  try {
    fs.mkdirSync(path.dirname(f.store), { recursive: true })
    for (const [content, pattern] of [
      ['{not json', /JSON/],
      ['[]', /object/],
      ['{"version":2,"items":[]}', /version/],
      ['{"version":1,"items":[{"path":"relative","at":1}]}', /path/],
      ['{"version":1,"items":[{"path":"/tmp/x","at":"soon"}]}', /at/]
    ]) {
      fs.writeFileSync(f.store, content)
      const r = run(['load', '--now', String(NOW)], { state: f.state })
      assert.equal(r.status, 1, content)
      assert.equal(r.stdout, '')
      assert.match(r.stderr, pattern)
      assert.equal(fs.readFileSync(f.store, 'utf8'), content)
    }
    const cleared = run(['clear'], { state: f.state })
    assert.equal(cleared.status, 0, cleared.stderr)
    const empty = run(['load', '--now', String(NOW)], { state: f.state })
    assert.equal(empty.status, 0, empty.stderr)
    assert.deepEqual(JSON.parse(empty.stdout), { items: [] })
  } finally {
    f.cleanup()
  }
})

test('a failed write leaves the previous store intact and reports an error', () => {
  const f = fixture()
  try {
    const a = touch(f.files, 'a.txt')
    const b = touch(f.files, 'b.txt')
    let r = save(f.state, [{ path: a, at: NOW - 100 }])
    assert.equal(r.status, 0, r.stderr)
    const before = fs.readFileSync(f.store, 'utf8')

    r = save(f.state, [{ path: b, at: NOW - 50 }])
    assert.equal(r.status, 0, r.stderr)
    const second = fs.readFileSync(f.store, 'utf8')
    assert.notEqual(second, before)

    if (typeof process.getuid === 'function' && process.getuid() !== 0) {
      const dir = path.dirname(f.store)
      fs.chmodSync(dir, 0o500)
      try {
        const failed = save(f.state, [{ path: a, at: NOW - 10 }])
        assert.equal(failed.status, 1)
        assert.equal(failed.stdout, '')
        assert.notEqual(failed.stderr, '')
        assert.equal(fs.readFileSync(f.store, 'utf8'), second)
        assert.deepEqual(fs.readdirSync(dir), ['shelf.json'])
      } finally {
        fs.chmodSync(dir, 0o700)
      }
    }
  } finally {
    f.cleanup()
  }
})

test('concurrent saves serialize to one complete, readable store', async () => {
  const f = fixture()
  try {
    const files = []
    for (let i = 0; i < 8; i++) files.push(touch(f.files, 'f' + i + '.txt'))
    const results = await Promise.all(files.map((file, i) => new Promise((resolve, reject) => {
      const child = spawn('python3', [HELPER, 'save', '--now', String(NOW)], {
        env: envFor(f.state),
        stdio: ['pipe', 'pipe', 'pipe']
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', d => { stdout += d })
      child.stderr.on('data', d => { stderr += d })
      child.on('error', reject)
      child.on('close', code => resolve({ code, stdout, stderr }))
      child.stdin.end(JSON.stringify({ items: [{ path: file, at: NOW - 100 + i }] }))
    })))
    for (const r of results) {
      assert.equal(r.code, 0, r.stderr)
      assert.equal(r.stderr, '')
    }
    const parsed = JSON.parse(fs.readFileSync(f.store, 'utf8'))
    assert.equal(parsed.version, 1)
    assert.equal(parsed.items.length, 1)
    assert.ok(files.includes(parsed.items[0].path))
    assert.equal(fs.statSync(f.store).mode & 0o777, 0o600)
    assert.equal(fs.readdirSync(path.dirname(f.store)).some(name => name.includes('.tmp')), false)

    const loaded = run(['load', '--now', String(NOW)], { state: f.state })
    assert.equal(loaded.status, 0, loaded.stderr)
    assert.deepEqual(JSON.parse(loaded.stdout).items, parsed.items)
  } finally {
    f.cleanup()
  }
})

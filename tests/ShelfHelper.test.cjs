'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const Shelf = require('../Shelf.js')

const HELPER = path.join(__dirname, '..', 'bin', 'island-shelf')
const NOW = 2000000000000

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'island-shelf-helper-'))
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

function run(args, { state, home, input = '', cwd, extraEnv = {} } = {}) {
  const env = { ...process.env }
  delete env.XDG_STATE_HOME
  if (home !== undefined) env.HOME = home
  if (state !== undefined) env.XDG_STATE_HOME = state
  Object.assign(env, extraEnv)
  return spawnSync('python3', [HELPER, ...args], { input, encoding: 'utf8', env, cwd })
}

test('store path uses XDG_STATE_HOME with HOME and relative fallbacks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'island-shelf-path-'))
  try {
    const file = touch(root, 'x.txt')
    const input = JSON.stringify([{ path: file, at: NOW - 1 }])
    const xdg = path.join(root, 'xdg')
    const home = path.join(root, 'home')

    let r = run(['save', '--now', String(NOW)], { state: xdg, home, input })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.existsSync(path.join(xdg, 'omarchy-island', 'shelf.json')), true)
    assert.equal(fs.existsSync(home), false)

    r = run(['save', '--now', String(NOW)], { home, input })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.existsSync(path.join(home, '.local', 'state', 'omarchy-island', 'shelf.json')), true)

    const emptyHome = path.join(root, 'home-empty')
    r = run(['save', '--now', String(NOW)], { state: '', home: emptyHome, input })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.existsSync(path.join(emptyHome, '.local', 'state', 'omarchy-island', 'shelf.json')), true)

    const relativeHome = path.join(root, 'home-relative')
    r = run(['save', '--now', String(NOW)], {
      state: 'relative-state', home: relativeHome, cwd: root, input
    })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.existsSync(path.join(relativeHome, '.local', 'state', 'omarchy-island', 'shelf.json')), true)
    assert.equal(fs.existsSync(path.join(root, 'relative-state')), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('load and prune on an absent store return empty and create nothing', () => {
  const f = fixture()
  try {
    for (const cmd of ['load', 'prune']) {
      const r = run([cmd, '--now', String(NOW)], { state: f.state })
      assert.equal(r.status, 0, r.stderr)
      assert.equal(r.stderr, '')
      assert.deepEqual(JSON.parse(r.stdout), { items: [] })
      assert.equal(fs.existsSync(path.join(f.state, 'omarchy-island')), false)
    }
  } finally {
    f.cleanup()
  }
})

test('save accepts an item array, an items model, or a versioned model', () => {
  const f = fixture()
  try {
    const a = touch(f.files, 'a.txt')
    const items = [{ path: a, at: NOW - 100 }]
    for (const payload of [items, { items }, { version: 1, items }]) {
      const r = run(['save', '--now', String(NOW)], { state: f.state, input: JSON.stringify(payload) })
      assert.equal(r.status, 0, r.stderr)
      assert.deepEqual(JSON.parse(r.stdout), { items })
      assert.deepEqual(JSON.parse(fs.readFileSync(f.store, 'utf8')), { version: 1, items })
    }

    const empty = run(['save', '--now', String(NOW)], { state: f.state, input: '[]' })
    assert.equal(empty.status, 0, empty.stderr)
    assert.deepEqual(JSON.parse(empty.stdout), { items: [] })
    assert.deepEqual(JSON.parse(fs.readFileSync(f.store, 'utf8')), { version: 1, items: [] })
  } finally {
    f.cleanup()
  }
})

test('save rejects malformed payloads without touching an existing store', () => {
  const f = fixture()
  try {
    const a = touch(f.files, 'a.txt')
    const baseline = run(['save', '--now', String(NOW)], {
      state: f.state, input: JSON.stringify([{ path: a, at: NOW - 10 }])
    })
    assert.equal(baseline.status, 0, baseline.stderr)
    const before = fs.readFileSync(f.store, 'utf8')

    const cases = [
      ['', /JSON/],
      ['  \n', /JSON/],
      ['{bad', /JSON/],
      ['null', /item list/],
      ['42', /item list/],
      ['{}', /items/],
      ['{"items":"no"}', /list/],
      ['{"version":2,"items":[]}', /version/],
      ['{"version":true,"items":[]}', /version/],
      ['["/tmp/a"]', /object/],
      ['[null]', /object/],
      ['[{"at":1}]', /path/],
      ['[{"path":123,"at":1}]', /path/],
      ['[{"path":"relative","at":1}]', /path/],
      ['[{"path":"/tmp/a\\u0000b","at":1}]', /path/],
      ['[{"path":"/tmp/a"}]', /at/],
      ['[{"path":"/tmp/a","at":"1"}]', /at/],
      ['[{"path":"/tmp/a","at":1.5}]', /at/],
      ['[{"path":"/tmp/a","at":-1}]', /at/],
      ['[{"path":"/tmp/a","at":true}]', /at/]
    ]
    for (const [payload, pattern] of cases) {
      const r = run(['save', '--now', String(NOW)], { state: f.state, input: payload })
      assert.equal(r.status, 1, payload)
      assert.equal(r.stdout, '', payload)
      assert.match(r.stderr, pattern, payload)
      assert.equal(fs.readFileSync(f.store, 'utf8'), before, payload)
    }

    const huge = run(['save', '--now', String(NOW)], {
      state: f.state, input: 'x'.repeat(1024 * 1024 + 1)
    })
    assert.equal(huge.status, 1)
    assert.match(huge.stderr, /too large/)
    assert.equal(fs.readFileSync(f.store, 'utf8'), before)
  } finally {
    f.cleanup()
  }
})

test('file URI validation rejects non-file schemes and remote authorities', () => {
  assert.equal(Shelf.parseUri('file:///tmp/a'), '/tmp/a')
  assert.equal(Shelf.parseUri('file://localhost/tmp/a'), '/tmp/a')
  for (const bad of [
    'https://example.com/tmp/a',
    'file://example.com/tmp/a',
    'file://192.168.1.2/tmp/a',
    'file://user@localhost/tmp/a',
    'file://localhost:80/tmp/a',
    'file:///tmp/%ZZ',
    'file:///tmp/a\u0000b',
    'relative/path',
    ''
  ]) {
    assert.equal(Shelf.parseUri(bad), '', JSON.stringify(bad))
  }

  const f = fixture()
  try {
    for (const uri of [
      'https://example.com/tmp/a',
      'file://example.com/tmp/a',
      'file:///tmp/a',
      'file://localhost/tmp/a'
    ]) {
      const r = run(['save', '--now', String(NOW)], {
        state: f.state, input: JSON.stringify([{ path: uri, at: NOW - 1 }])
      })
      assert.equal(r.status, 1, uri)
      assert.match(r.stderr, /path/)
      assert.equal(fs.existsSync(f.store), false)
    }
  } finally {
    f.cleanup()
  }
})

test('paths with leading dashes and shell metacharacters round-trip safely', () => {
  const f = fixture()
  try {
    const names = [
      '-rf',
      '--now',
      'two words.txt',
      'unicode-\u00e9\u4e2d.txt',
      '$(touch pwned);`id`;semi'
    ]
    const items = names.map((name, i) => ({
      path: touch(f.files, name),
      at: NOW - 100 + i
    }))
    const saved = run(['save', '--now', String(NOW)], {
      state: f.state, cwd: f.root, input: JSON.stringify({ items })
    })
    assert.equal(saved.status, 0, saved.stderr)
    assert.deepEqual(JSON.parse(saved.stdout), { items })

    const loaded = run(['load', '--now', String(NOW)], { state: f.state, cwd: f.root })
    assert.equal(loaded.status, 0, loaded.stderr)
    assert.deepEqual(JSON.parse(loaded.stdout), { items })
    assert.equal(fs.existsSync(path.join(f.root, 'pwned')), false)
  } finally {
    f.cleanup()
  }
})

test('command-line usage errors exit 2 without touching state', () => {
  const f = fixture()
  try {
    for (const args of [[], ['bogus'], ['load', 'extra'], ['load', '--now', 'soon'], ['load', '--now', '-1']]) {
      const r = run(args, { state: f.state })
      assert.equal(r.status, 2, JSON.stringify(args))
      assert.equal(r.stdout, '', JSON.stringify(args))
      assert.notEqual(r.stderr, '')
    }
    assert.equal(fs.existsSync(path.join(f.state, 'omarchy-island')), false)

    const help = run(['--help'], { state: f.state })
    assert.equal(help.status, 0)
    for (const word of ['load', 'save', 'prune', 'clear']) assert.match(help.stdout, new RegExp(word))
    const saveHelp = run(['save', '--help'], { state: f.state })
    assert.equal(saveHelp.status, 0)
    assert.match(saveHelp.stdout, /stdin/)
  } finally {
    f.cleanup()
  }
})

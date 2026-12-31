'use strict'

// Headless Quickshell probes for ShelfSource.qml: existence polling must keep
// row identity when nothing changed, and a drop during an in-flight stat run
// must not be mistaken for a missing file. Uses a temp config + headless sway;
// never touches live config or the live shell.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

const ROOT = path.join(__dirname, '..')

function commandExists(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim() !== ''
}

function skipReason() {
  if (!commandExists('quickshell')) return 'quickshell is not installed'
  if (!commandExists('sway')) return 'sway is not installed'
  for (const file of ['ShelfSource.qml', 'Shelf.js']) {
    if (!fs.existsSync(path.join(ROOT, file))) return 'missing ' + file
  }
  return ''
}

const SKIP = skipReason()

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function waitUntil(predicate, timeout = 5000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(25)
  }
  return predicate()
}

async function startHarness(prefix) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const runtime = path.join(tmp, 'runtime')
  const home = path.join(tmp, 'home')
  const config = path.join(tmp, 'config')
  const logs = path.join(tmp, 'logs')
  for (const dir of [runtime, config, logs, path.join(home, '.config'),
    path.join(home, '.local/state'), path.join(home, '.cache')]) {
    fs.mkdirSync(dir, { recursive: true })
  }

  for (const file of ['ShelfSource.qml', 'Shelf.js']) {
    fs.copyFileSync(path.join(ROOT, file), path.join(config, file))
  }

  const swayConf = path.join(tmp, 'sway.conf')
  fs.writeFileSync(swayConf, 'output HEADLESS-1 resolution 1024x768 pos 0 0 scale 1\nexec_always true\n')

  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_STATE_HOME: path.join(home, '.local/state'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_RUNTIME_DIR: runtime,
    WLR_BACKENDS: 'headless',
    WLR_LIBINPUT_NO_DEVICES: '1',
    WLR_RENDERER: 'pixman',
    QS_NO_ANIMATIONS: '1',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=' + path.join(runtime, 'no-session-bus')
  }

  const outFd = fs.openSync(path.join(logs, 'sway.log'), 'w')
  const errFd = fs.openSync(path.join(logs, 'sway.err'), 'w')
  const sway = spawn('sway', ['-c', swayConf], { env, stdio: ['ignore', outFd, errFd] })
  fs.closeSync(outFd)
  fs.closeSync(errFd)

  const ready = await waitUntil(() => fs.existsSync(path.join(runtime, 'wayland-1')), 6000)
  if (!ready) {
    try { sway.kill('SIGKILL') } catch (_) {}
    const err = fs.existsSync(path.join(logs, 'sway.err'))
      ? fs.readFileSync(path.join(logs, 'sway.err'), 'utf8') : ''
    throw new Error('headless sway did not start: ' + err.slice(-1000))
  }

  function run(qml, extraEnv = {}) {
    fs.writeFileSync(path.join(config, 'shell.qml'), qml)
    const res = runIsolatedSync('quickshell', ['-n', '-p', path.join(config, 'shell.qml')], {
      env: { ...env, ...extraEnv },
      encoding: 'utf8',
      timeout: 15000,
      maxBuffer: 4 * 1024 * 1024
    })
    const output = String(res.stdout || '') + '\n' + String(res.stderr || '')
    const clean = output.replace(/\x1b\[[0-9;]*m/g, '')
    const probes = {}
    for (const line of clean.split(/\r?\n/)) {
      const match = line.match(/PROBE:([^:]+):(.*)$/)
      if (!match) continue
      let value = match[2]
      try { value = JSON.parse(value) } catch (_) {}
      probes[match[1]] = value
    }
    if (res.error) throw new Error('quickshell failed to run: ' + res.error.message + '\n' + clean.slice(-3000))
    if (res.status !== 0 || probes.DONE !== true) {
      throw new Error('quickshell probe failed (status ' + res.status + ', signal ' + res.signal + ')\n' + clean.slice(-4000))
    }
    return probes
  }

  async function stop() {
    try { sway.kill('SIGTERM') } catch (_) {}
    const exited = await waitUntil(() => sway.exitCode !== null || sway.signalCode !== null, 2000)
    if (!exited) {
      try { sway.kill('SIGKILL') } catch (_) {}
    }
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  return { tmp, run, stop }
}

const BASE_PROBE = `
  function probe(label, value) {
    console.log("PROBE:" + label + ":" + JSON.stringify(value))
  }
`

let h

test.before(async () => {
  if (SKIP) return
  h = await startHarness('island-shelf-source-')
})

test.after(async () => {
  if (h) await h.stop()
})

test('identical stat and markLive results keep exists and rows identity; a real change updates them', { skip: SKIP || false }, async () => {
  const dir = fs.mkdtempSync(path.join(h.tmp, 'files-'))
  const a = path.join(dir, 'a.txt')
  const b = path.join(dir, 'b.txt')
  fs.writeFileSync(a, 'a')
  fs.writeFileSync(b, 'b')

  const qml = `
import QtQuick 6.11
import Quickshell
import Quickshell.Io

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  implicitWidth: 400
  implicitHeight: 300

  property var paths: JSON.parse(Quickshell.env("SHELF_PATHS"))
  property int stage: 0
  property real enabledAt: 0
  property real checkAt: 0
  property var existsBefore: null
  property var rowsBefore: null
  property bool rmDone: false
  property int rmCode: -1

  ${BASE_PROBE}

  ShelfSource {
    id: shelf
    enabled: false
    persistEnabled: false
  }

  Process {
    id: rmProc
    command: []
    onExited: function(code) { win.rmCode = code; win.rmDone = true }
  }

  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === 0) {
        var now = Date.now()
        var items = []
        for (var i = 0; i < win.paths.length; i++) items.push({ path: win.paths[i], at: now })
        shelf.model = { items: items }
        win.enabledAt = Date.now()
        shelf.enabled = true
        win.stage = 1
        return
      }
      if (win.stage === 1) {
        if (Date.now() - win.enabledAt < 180) return
        if (shelf.statActive || shelf.statPending) return
        if (shelf.exists[win.paths[0]] !== true || shelf.exists[win.paths[1]] !== true) return
        win.existsBefore = shelf.exists
        win.rowsBefore = shelf.rows
        win.probe("initial", {
          rows: shelf.rows.map(function(r) { return r.path }),
          exists: shelf.exists
        })
        // markLive with the same paths/values must not replace exists.
        shelf.markLive(shelf.model.items)
        win.probe("markLive", {
          existsSame: shelf.exists === win.existsBefore,
          rowsSame: shelf.rows === win.rowsBefore
        })
        // A repeated identical stat poll must not replace exists either.
        shelf.checkExists()
        win.stage = 2
        return
      }
      if (win.stage === 2) {
        if (shelf.statActive || shelf.statPending) return
        win.probe("repeat", {
          existsSame: shelf.exists === win.existsBefore,
          rowsSame: shelf.rows === win.rowsBefore,
          rows: shelf.rows.map(function(r) { return r.path }),
          exists: shelf.exists
        })
        rmProc.command = ["/bin/rm", "--", win.paths[1]]
        rmProc.running = true
        win.stage = 3
        return
      }
      if (win.stage === 3) {
        if (!win.rmDone) return
        win.checkAt = Date.now()
        shelf.checkExists()
        win.stage = 4
        return
      }
      if (win.stage === 4) {
        if (Date.now() - win.checkAt < 200) return
        if (shelf.statActive || shelf.statPending) return
        win.probe("change", {
          existsChanged: shelf.exists !== win.existsBefore,
          rowsChanged: shelf.rows !== win.rowsBefore,
          rows: shelf.rows.map(function(r) { return r.path }),
          exists: shelf.exists,
          rmCode: win.rmCode
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
}
`
  const probes = h.run(qml, { SHELF_PATHS: JSON.stringify([a, b]) })
  assert.deepEqual(probes.initial.rows, [b, a])
  assert.deepEqual(probes.initial.exists, { [a]: true, [b]: true })
  assert.equal(probes.markLive.existsSame, true)
  assert.equal(probes.markLive.rowsSame, true)
  assert.equal(probes.repeat.existsSame, true)
  assert.equal(probes.repeat.rowsSame, true)
  assert.deepEqual(probes.repeat.rows, [b, a])
  assert.equal(probes.change.rmCode, 0)
  assert.equal(probes.change.existsChanged, true)
  assert.equal(probes.change.rowsChanged, true)
  assert.deepEqual(probes.change.rows, [a])
  assert.deepEqual(probes.change.exists, { [a]: true })
})

test('a file dropped while a stat run is in flight survives; requested missing paths are still removed', { skip: SKIP || false }, async () => {
  const dir = fs.mkdtempSync(path.join(h.tmp, 'drop-'))
  const keep = path.join(dir, 'keep.txt')
  const gone = path.join(dir, 'never-existed.txt')
  const fresh = path.join(dir, 'fresh.txt')
  fs.writeFileSync(keep, 'keep')
  fs.writeFileSync(fresh, 'fresh')

  const qml = `
import QtQuick 6.11
import Quickshell
import Quickshell.Io

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  implicitWidth: 400
  implicitHeight: 300

  property string keepPath: Quickshell.env("SHELF_KEEP")
  property string gonePath: Quickshell.env("SHELF_GONE")
  property string freshPath: Quickshell.env("SHELF_FRESH")
  property int stage: 0
  property real startedAt: 0
  property var dropResult: null
  property string statPathsAtDrop: ""

  ${BASE_PROBE}

  ShelfSource {
    id: shelf
    enabled: false
    persistEnabled: false
  }

  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === 0) {
        var now = Date.now()
        shelf.model = { items: [
          { path: win.keepPath, at: now },
          { path: win.gonePath, at: now }
        ] }
        win.startedAt = Date.now()
        shelf.enabled = true
        // The stat command was just launched with keep + gone; drop fresh
        // synchronously before that process can exit.
        var requestedAtDrop = shelf.statPaths
        win.statPathsAtDrop = JSON.stringify(requestedAtDrop === undefined ? null : requestedAtDrop)
        win.dropResult = shelf.drop(["file://" + win.freshPath])
        win.stage = 1
        return
      }
      if (win.stage === 1) {
        if (Date.now() - win.startedAt < 240) return
        if (shelf.statActive || shelf.statPending) return
        win.probe("after", {
          dropResult: win.dropResult,
          statPathsAtDrop: JSON.parse(win.statPathsAtDrop),
          statPathsNow: shelf.statPaths,
          items: shelf.model.items.map(function(it) { return it.path }),
          rows: shelf.rows.map(function(r) { return r.path }),
          exists: shelf.exists
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
}
`
  const probes = h.run(qml, {
    SHELF_KEEP: keep,
    SHELF_GONE: gone,
    SHELF_FRESH: fresh
  })
  const after = probes.after
  assert.equal(after.dropResult.accepted, 1)
  assert.equal(after.dropResult.rejected, 0)
  assert.deepEqual(after.items, [keep, fresh])
  assert.deepEqual(after.rows, [fresh, keep])
  assert.equal(after.items.includes(fresh), true)
  assert.equal(after.items.includes(gone), false)
  assert.equal(after.exists[keep], true)
  assert.equal(after.exists[fresh], true)
  assert.equal(after.exists[gone], undefined)
  assert.deepEqual(after.statPathsAtDrop, [keep, gone])
  assert.deepEqual(after.statPathsNow, [])
})

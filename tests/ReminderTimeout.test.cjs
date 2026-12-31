'use strict'

// Finding #23: list/create/clear reminders must not leave the page busy
// forever when omarchy-reminder hangs. The process is killed with a SIGTERM
// then SIGKILL grace, pending state clears, and a timeout error appears. The
// interactive overlay is intentionally excluded from the deadline.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

const ROOT = path.resolve(__dirname, '..')
const QML_FILES = [
  'Theme.qml',
  'RemindersPage.qml', 'Face.qml', 'DnButton.qml', 'EmptyState.qml', 'NotchIcon.qml'
]
const JS_FILES = [
  'Theme.js','Reminders.js', 'Reminder.js', 'Fonts.js']
const COMMONS = '/usr/share/omarchy/shell/Commons'

function commandExists(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim() !== ''
}
function skipReason() {
  if (!commandExists('quickshell')) return 'quickshell is not installed'
  if (!commandExists('sway')) return 'sway is not installed'
  if (!fs.existsSync(COMMONS)) return 'omarchy shell Commons is not installed'
  for (const file of QML_FILES.concat(JS_FILES)) {
    if (!fs.existsSync(path.join(ROOT, file))) return 'missing ' + file
  }
  return ''
}
const SKIP_REASON = skipReason()

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }
async function waitUntil(predicate, timeout = 6000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(25)
  }
  return predicate()
}
function pidAlive(pid) {
  try { process.kill(pid, 0); return true } catch (_) { return false }
}

const FAKE_REMINDER = `#!${process.execPath}
const fs = require('fs')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_REMINDER_LOG, JSON.stringify({ args, pid: process.pid }) + '\\n')
process.on('SIGTERM', () => {})
setInterval(() => {}, 1000)
`

async function startHarness() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-reminder-timeout-'))
  const runtime = path.join(tmp, 'runtime')
  const home = path.join(tmp, 'home')
  const config = path.join(tmp, 'config')
  const bin = path.join(tmp, 'bin')
  const logs = path.join(tmp, 'logs')
  for (const dir of [runtime, config, bin, logs,
    path.join(home, '.config'), path.join(home, '.local/state'), path.join(home, '.cache')]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  for (const file of QML_FILES.concat(JS_FILES)) {
    fs.copyFileSync(path.join(ROOT, file), path.join(config, file))
  }
  fs.symlinkSync(COMMONS, path.join(config, 'Commons'), 'dir')

  const helper = path.join(bin, 'fake-reminder')
  fs.writeFileSync(helper, FAKE_REMINDER, { mode: 0o755 })
  const callLog = path.join(logs, 'reminder.log')
  fs.writeFileSync(callLog, '')

  const swayConf = path.join(tmp, 'sway.conf')
  fs.writeFileSync(swayConf, 'output HEADLESS-1 resolution 1728x1117 pos 0 0 scale 1\nexec_always true\n')
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_STATE_HOME: path.join(home, '.local/state'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_RUNTIME_DIR: runtime,
    WAYLAND_DISPLAY: 'wayland-1',
    WLR_BACKENDS: 'headless',
    WLR_LIBINPUT_NO_DEVICES: '1',
    WLR_RENDERER: 'pixman',
    REMINDER_HELPER: helper,
    FAKE_REMINDER_LOG: callLog
  }
  delete env.HYPRLAND_INSTANCE_SIGNATURE
  delete env.HYPRLAND_SOCKET
  delete env.SWAYSOCK

  const sway = spawn('sway', ['-c', swayConf], {
    env, stdio: ['ignore', fs.openSync(path.join(logs, 'sway.log'), 'w'),
      fs.openSync(path.join(logs, 'sway.err'), 'w')]
  })
  const ready = await waitUntil(() => fs.existsSync(path.join(runtime, 'wayland-1')), 6000)
  if (!ready) {
    try { sway.kill('SIGKILL') } catch (_) {}
    throw new Error('headless sway did not create wayland-1')
  }

  function run(qml, timeout = 20000) {
    fs.writeFileSync(path.join(config, 'shell.qml'), qml)
    const res = runIsolatedSync('quickshell', ['-n', '-p', path.join(config, 'shell.qml')], {
      env, encoding: 'utf8', timeout, maxBuffer: 6 * 1024 * 1024
    })
    const clean = (String(res.stdout || '') + '\n' + String(res.stderr || '')).replace(/\x1b\[[0-9;]*m/g, '')
    const probes = {}
    for (const line of clean.split(/\r?\n/)) {
      const match = line.match(/PROBE:([^:]+):(.*)$/)
      if (!match) continue
      let value = match[2]
      try { value = JSON.parse(value) } catch (_) {}
      probes[match[1]] = value
    }
    if (res.error) throw new Error('quickshell failed: ' + res.error.message + '\n' + clean.slice(-4000))
    if (res.status !== 0 || probes.DONE !== true) {
      throw new Error('quickshell probe failed (status ' + res.status + ', signal ' + res.signal + ')\n' + clean.slice(-6000))
    }
    return probes
  }

  function calls() {
    return fs.readFileSync(callLog, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
  }
  function clearCalls() { fs.writeFileSync(callLog, '') }

  async function stop() {
    try { sway.kill('SIGTERM') } catch (_) {}
    const exited = await waitUntil(() => sway.exitCode !== null || sway.signalCode !== null, 2000)
    if (!exited) { try { sway.kill('SIGKILL') } catch (_) {} }
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  return { run, calls, clearCalls, stop }
}

let h

test.before(async () => {
  if (SKIP_REASON) return
  h = await startHarness()
})

test.after(async () => {
  if (h) await h.stop()
})

test('hung list, create, and clear commands clear busy, surface a timeout error, and allow later actions', { skip: SKIP_REASON || false, timeout: 30000 }, async () => {
  const qml = `
import QtQuick 6.11
import Quickshell

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 420; implicitHeight: 380

  property string stage: "refresh"
  property int waitTicks: 0
  property int ticks: 0
  property real startedAt: 0
  property string refreshError: ""
  property string createError: ""
  property string clearError: ""
  property string createStart: ""
  property string clearStart: ""
  property bool refreshBusyAtTimeout: true
  property bool createBusyAtTimeout: true
  property bool clearBusyAtTimeout: true
  property var refreshArgv: []
  property var createArgv: []
  property var clearArgv: []

  RemindersPage {
    id: page
    visible: true
    executable: Quickshell.env("REMINDER_HELPER")
    autoRefresh: true
    frozen: true
    now: 1700000000000
    commandTimeout: 350
    killGrace: 250
  }

  function finish(timedOut) {
    console.log("PROBE:result:" + JSON.stringify({
      timedOut: timedOut,
      timeoutStage: timedOut ? win.stage : "",
      refreshError: win.refreshError,
      createError: win.createError,
      clearError: win.clearError,
      createStart: win.createStart,
      clearStart: win.clearStart,
      refreshBusyAtTimeout: win.refreshBusyAtTimeout,
      createBusyAtTimeout: win.createBusyAtTimeout,
      clearBusyAtTimeout: win.clearBusyAtTimeout,
      refreshArgv: win.refreshArgv,
      createArgv: win.createArgv,
      clearArgv: win.clearArgv,
      finalBusy: page.busy,
      finalPending: page.state.pending !== null,
      finalLastResult: page.lastResult,
      finalError: page.error
    }))
    console.log("PROBE:DONE:true")
    Qt.quit()
  }

  function step() {
    if (win.startedAt === 0) win.startedAt = Date.now()
    if (Date.now() - win.startedAt > 12000) { win.finish(true); return }
    if (win.stage === "refresh") {
      if (page.error.indexOf("timed out") >= 0 && !page.busy && page.lastResult === "error") {
        win.refreshError = page.error
        win.refreshBusyAtTimeout = page.busy
        win.refreshArgv = page.lastArgv
        win.stage = "afterRefresh"
        win.waitTicks = 0
      }
      return
    }
    if (win.stage === "afterRefresh") {
      win.waitTicks += 1
      if (win.waitTicks < 18) return
      win.createStart = page.create("5", "Tea")
      win.stage = "create"
      return
    }
    if (win.stage === "create") {
      if (win.createStart !== "started") { win.finish(true); return }
      if (page.error.indexOf("timed out") >= 0 && !page.busy && page.lastResult === "error") {
        win.createError = page.error
        win.createBusyAtTimeout = page.busy
        win.createArgv = page.lastArgv
        win.stage = "afterCreate"
        win.waitTicks = 0
      }
      return
    }
    if (win.stage === "afterCreate") {
      win.waitTicks += 1
      if (win.waitTicks < 18) return
      win.clearStart = page.clearAll()
      win.stage = "clear"
      return
    }
    if (win.stage === "clear") {
      if (win.clearStart !== "started") { win.finish(true); return }
      if (page.error.indexOf("timed out") >= 0 && !page.busy && page.lastResult === "error") {
        win.clearError = page.error
        win.clearBusyAtTimeout = page.busy
        win.clearArgv = page.lastArgv
        win.finish(false)
      }
    }
  }

  Timer {
    interval: 30
    repeat: true
    running: true
    onTriggered: win.step()
  }
}
`
  const probes = h.run(qml)
  const result = probes.result
  assert.equal(result.timedOut, false, JSON.stringify(result))
  assert.match(result.refreshError, /omarchy-reminder timed out/)
  assert.match(result.createError, /omarchy-reminder timed out/)
  assert.match(result.clearError, /omarchy-reminder timed out/)
  assert.equal(result.createStart, 'started')
  assert.equal(result.clearStart, 'started')
  assert.equal(result.refreshBusyAtTimeout, false)
  assert.equal(result.createBusyAtTimeout, false)
  assert.equal(result.clearBusyAtTimeout, false)
  assert.equal(result.finalBusy, false)
  assert.equal(result.finalPending, false)
  assert.equal(result.finalLastResult, 'error')
  assert.deepEqual(result.refreshArgv.slice(1), ['show', '--json'])
  assert.deepEqual(result.createArgv.slice(1), ['5', 'Tea'])
  assert.deepEqual(result.clearArgv.slice(1), ['clear'])

  const calls = h.calls()
  assert.equal(calls.length, 3, JSON.stringify(calls))
  assert.deepEqual(calls.map(call => call.args), [['show', '--json'], ['5', 'Tea'], ['clear']])
  await sleep(150)
  for (const call of calls) {
    assert.equal(pidAlive(call.pid), false, 'hung reminder helper still alive: ' + call.pid)
  }
})

test('the interactive overlay is not subject to the command deadline', { skip: SKIP_REASON || false, timeout: 30000 }, async () => {
  h.clearCalls()
  const qml = `
import QtQuick 6.11
import Quickshell

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 420; implicitHeight: 380

  property string stage: "start"
  property real openedAt: 0
  property string openStart: ""
  property var overlayArgv: []

  RemindersPage {
    id: page
    visible: true
    executable: Quickshell.env("REMINDER_HELPER")
    autoRefresh: false
    frozen: true
    now: 1700000000000
    commandTimeout: 350
    killGrace: 250
  }

  function finish() {
    console.log("PROBE:result:" + JSON.stringify({
      openStart: win.openStart,
      overlayArgv: win.overlayArgv,
      busyAfterDeadline: page.busy,
      errorAfterDeadline: page.error,
      lastResultAfterDeadline: page.lastResult,
      elapsed: Date.now() - win.openedAt
    }))
    console.log("PROBE:DONE:true")
    Qt.quit()
  }

  function step() {
    if (win.stage === "start") {
      win.openStart = page.openOverlay()
      win.overlayArgv = page.lastArgv
      win.openedAt = Date.now()
      win.stage = "wait"
      return
    }
    if (win.stage === "wait" && Date.now() - win.openedAt >= 900) win.finish()
  }

  Timer {
    interval: 30
    repeat: true
    running: true
    onTriggered: win.step()
  }
}
`
  const probes = h.run(qml)
  const result = probes.result
  assert.equal(result.openStart, 'started')
  assert.deepEqual(result.overlayArgv.slice(1), ['-i'])
  assert.ok(result.elapsed >= 850, String(result.elapsed))
  assert.equal(result.busyAfterDeadline, true)
  assert.equal(result.errorAfterDeadline, '')
  assert.equal(result.lastResultAfterDeadline, 'started')

  const calls = h.calls()
  assert.equal(calls.length, 1, JSON.stringify(calls))
  assert.deepEqual(calls[0].args, ['-i'])
  await sleep(150)
  if (pidAlive(calls[0].pid)) {
    try { process.kill(calls[0].pid, 'SIGKILL') } catch (_) {}
  }
})

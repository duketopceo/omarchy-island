'use strict'

// Finding #20: a hung wpctl or brightnessctl must not freeze the HUD. The
// source kills the stalled process (SIGTERM, then SIGKILL), surfaces a readback
// failure, and still accepts the next slider write.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

const repoRoot = path.resolve(__dirname, '..')
const COMMONS = '/usr/share/omarchy/shell/Commons'
const BACKLIGHT = '/sys/class/backlight/apple-panel-bl'

function commandExists(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim() !== ''
}
const SKIP_REASON = !commandExists('quickshell')
  ? 'quickshell is not installed'
  : (!commandExists('sway') ? 'sway is not installed'
    : (!fs.existsSync(COMMONS) ? 'omarchy shell Commons is not installed'
      : (!fs.existsSync(path.join(BACKLIGHT, 'brightness')) || !fs.existsSync(path.join(BACKLIGHT, 'max_brightness'))
        ? 'apple-panel-bl sysfs backlight is not available' : '')))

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

const FAKE_HELPER = (tool) => `#!${process.execPath}
const fs = require('fs')
const path = require('path')
const tool = ${JSON.stringify(tool)}
const plan = JSON.parse(fs.readFileSync(process.env.FAKE_PLAN, 'utf8'))
const stateFile = path.join(process.env.FAKE_STATE, tool + '.json')
let state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { index: 0 }
const index = state.index
state.index += 1
fs.writeFileSync(stateFile, JSON.stringify(state))
const mode = plan[tool][index] || 'ok'
const argv = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ tool, argv, pid: process.pid, index, mode }) + '\\n')
function finish() {
  if (tool === 'wpctl') {
    if (argv[0] === 'get-volume') process.stdout.write(plan.volumeText || 'Volume: 0.55\\n')
    process.exit(0)
  }
  process.exit(0)
}
if (mode === 'hang') {
  process.on('SIGTERM', () => {})
  setInterval(() => {}, 1000)
} else if (mode === 'fail') {
  process.stderr.write('fake failure\\n')
  process.exit(1)
} else {
  finish()
}
`

async function startHarness() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-hud-timeout-'))
  const runtime = path.join(tmp, 'runtime')
  const home = path.join(tmp, 'home')
  const config = path.join(tmp, 'config')
  const logs = path.join(tmp, 'logs')
  const fakeBin = path.join(tmp, 'bin')
  const fakeState = path.join(tmp, 'state')
  for (const dir of [runtime, config, logs, fakeBin, fakeState,
    path.join(home, '.config'), path.join(home, '.local/state'), path.join(home, '.cache')]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  for (const name of fs.readdirSync(repoRoot)) {
    if (!/\.(qml|js|json)$/.test(name)) continue
    fs.copyFileSync(path.join(repoRoot, name), path.join(config, name))
  }
  fs.symlinkSync(COMMONS, path.join(config, 'Commons'), 'dir')

  for (const tool of ['wpctl', 'brightnessctl']) {
    const file = path.join(fakeBin, tool)
    fs.writeFileSync(file, FAKE_HELPER(tool), { mode: 0o755 })
  }
  const planFile = path.join(tmp, 'plan.json')
  const logFile = path.join(tmp, 'calls.log')
  fs.writeFileSync(planFile, JSON.stringify({
    wpctl: ['hang', 'ok', 'hang', 'ok', 'ok'],
    brightnessctl: ['hang', 'ok'],
    volumeText: 'Volume: 0.55\n'
  }))
  fs.writeFileSync(logFile, '')

  const env = {
    ...process.env,
    PATH: fakeBin + ':' + process.env.PATH,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_STATE_HOME: path.join(home, '.local/state'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_RUNTIME_DIR: runtime,
    WAYLAND_DISPLAY: 'wayland-1',
    WLR_BACKENDS: 'headless',
    WLR_LIBINPUT_NO_DEVICES: '1',
    WLR_RENDERER: 'pixman',
    FAKE_PLAN: planFile,
    FAKE_STATE: fakeState,
    FAKE_LOG: logFile
  }
  delete env.HYPRLAND_INSTANCE_SIGNATURE
  delete env.HYPRLAND_SOCKET
  delete env.SWAYSOCK

  const swayConf = path.join(tmp, 'sway.conf')
  fs.writeFileSync(swayConf, 'output HEADLESS-1 resolution 1728x1117 pos 0 0 scale 1\nexec_always true\n')
  const sway = spawn('sway', ['-c', swayConf], {
    env, stdio: ['ignore', fs.openSync(path.join(logs, 'sway.log'), 'w'),
      fs.openSync(path.join(logs, 'sway.err'), 'w')]
  })
  const ready = await waitUntil(() => fs.existsSync(path.join(runtime, 'wayland-1')), 6000)
  if (!ready) {
    try { sway.kill('SIGKILL') } catch (_) {}
    throw new Error('headless sway did not create wayland-1')
  }

  function run(qml) {
    fs.writeFileSync(path.join(config, 'shell.qml'), qml)
    const res = runIsolatedSync('quickshell', ['-n', '-p', path.join(config, 'shell.qml')], {
      env, encoding: 'utf8', timeout: 25000, maxBuffer: 8 * 1024 * 1024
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

  async function stop() {
    try { sway.kill('SIGTERM') } catch (_) {}
    const exited = await waitUntil(() => sway.exitCode !== null || sway.signalCode !== null, 2000)
    if (!exited) { try { sway.kill('SIGKILL') } catch (_) {} }
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  return {
    run, stop,
    readCalls: () => fs.readFileSync(logFile, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
  }
}

let h

test.before(async () => {
  if (SKIP_REASON) return
  h = await startHarness()
})

test.after(async () => {
  if (h) await h.stop()
})

test('hung wpctl and brightnessctl processes are killed, readback fails, and later writes work', { skip: SKIP_REASON || false, timeout: 30000 }, async () => {
  const rawMax = parseInt(fs.readFileSync(path.join(BACKLIGHT, 'max_brightness'), 'utf8'), 10)
  const rawValue = parseInt(fs.readFileSync(path.join(BACKLIGHT, 'brightness'), 'utf8'), 10)
  assert.ok(rawMax > 0 && rawValue >= 0)
  const hostPct = Math.round(rawValue / rawMax * 100)
  const initPct = (hostPct + 25) % 100
  const firstPct = (initPct + 25) % 100

  const qml = `
import QtQuick 6.11
import Quickshell

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 700; implicitHeight: 300

  property string stage: "wait"
  property int ticks: 0
  property int waitTicks: 0
  property real startedAt: 0
  property string firstVolumeError: ""
  property string firstBrightnessError: ""
  property string secondVolumeError: ""
  property int finalVolumePct: -1
  property int finalBrightnessPct: -1
  property string timeoutStage: ""

  readonly property real initFraction: ${initPct / 100}
  readonly property real firstFraction: ${firstPct / 100}
  readonly property real hostFraction: ${hostPct / 100}
  readonly property int expectedHostPct: ${hostPct}

  HudSource {
    id: hud
    effective: true
    backlight: "apple-panel-bl"
    commandTimeout: 350
    killGrace: 250
    volumeWritable: true
    brightnessWritable: true
  }

  function finish(timedOut) {
    console.log("PROBE:result:" + JSON.stringify({
      timeoutStage: timedOut ? win.stage : "",
      firstVolumeError: win.firstVolumeError,
      firstBrightnessError: win.firstBrightnessError,
      secondVolumeError: win.secondVolumeError,
      finalVolumePct: win.finalVolumePct,
      finalBrightnessPct: win.finalBrightnessPct,
      volumeError: hud.volumeError,
      brightnessError: hud.brightnessError,
      volumeBusy: hud.volumeBusy,
      brightnessBusy: hud.brightnessBusy
    }))
    console.log("PROBE:DONE:true")
    Qt.quit()
  }

  function step() {
    if (win.startedAt === 0) win.startedAt = Date.now()
    if (Date.now() - win.startedAt > 12000) { win.finish(true); return }
    if (win.stage === "wait") {
      win.ticks += 1
      if (win.ticks < 14) return
      hud.ingest({ kind: "volume", value: 0.4, muted: false })
      hud.ingest({ kind: "brightness", value: ${initPct}, max: 100 })
      hud.requestVolume(0.25)
      hud.requestBrightness(win.firstFraction)
      win.stage = "first"
      return
    }
    if (win.stage === "first") {
      if (hud.volumeError.indexOf("timed out") >= 0 &&
          hud.brightnessError.indexOf("timed out") >= 0 &&
          !hud.volumeBusy && !hud.brightnessBusy) {
        win.firstVolumeError = hud.volumeError
        win.firstBrightnessError = hud.brightnessError
        win.stage = "firstWait"
        win.waitTicks = 0
      }
      return
    }
    if (win.stage === "firstWait") {
      win.waitTicks += 1
      if (win.waitTicks < 16) return
      hud.requestVolume(0.45)
      win.stage = "second"
      return
    }
    if (win.stage === "second") {
      if (hud.volumeError.indexOf("readback timed out") >= 0 && !hud.volumeBusy) {
        win.secondVolumeError = hud.volumeError
        win.stage = "secondWait"
        win.waitTicks = 0
      }
      return
    }
    if (win.stage === "secondWait") {
      win.waitTicks += 1
      if (win.waitTicks < 16) return
      hud.requestVolume(0.55)
      win.stage = "third"
      return
    }
    if (win.stage === "third") {
      if (hud.volumeError === "" && !hud.volumeBusy && hud.volumePct === 55) {
        win.finalVolumePct = hud.volumePct
        hud.requestBrightness(win.hostFraction)
        win.stage = "bright"
      }
      return
    }
    if (win.stage === "bright") {
      if (hud.brightnessError === "" && !hud.brightnessBusy &&
          Math.abs(hud.brightnessPct - win.expectedHostPct) <= 1) {
        win.finalBrightnessPct = hud.brightnessPct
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
  assert.equal(result.timeoutStage, '', 'state machine did not finish: ' + JSON.stringify(result))
  assert.match(result.firstVolumeError, /Volume write timed out/)
  assert.match(result.firstBrightnessError, /Brightness write timed out/)
  assert.match(result.secondVolumeError, /Volume readback timed out/)
  assert.equal(result.finalVolumePct, 55)
  assert.ok(Math.abs(result.finalBrightnessPct - hostPct) <= 1, String(result.finalBrightnessPct))
  assert.equal(result.volumeError, '')
  assert.equal(result.brightnessError, '')
  assert.equal(result.volumeBusy, false)
  assert.equal(result.brightnessBusy, false)

  const calls = h.readCalls()
  const hangs = calls.filter(call => call.mode === 'hang')
  assert.equal(hangs.length, 3, JSON.stringify(calls))
  assert.ok(hangs.some(call => call.tool === 'wpctl' && call.argv[0] === 'set-volume'))
  assert.ok(hangs.some(call => call.tool === 'wpctl' && call.argv[0] === 'get-volume'))
  assert.ok(hangs.some(call => call.tool === 'brightnessctl'))
  const volumeCalls = calls.filter(call => call.tool === 'wpctl')
  assert.ok(volumeCalls.filter(call => call.argv[0] === 'set-volume').length >= 3, JSON.stringify(calls))
  assert.ok(volumeCalls.some(call => call.argv[0] === 'set-volume' && call.argv[2] === '0.55'), JSON.stringify(calls))
  const brightCalls = calls.filter(call => call.tool === 'brightnessctl')
  assert.equal(brightCalls.length, 2, JSON.stringify(calls))
  assert.ok(brightCalls[1].argv.includes(hostPct + '%'), JSON.stringify(brightCalls))

  await sleep(150)
  for (const call of hangs) {
    assert.equal(pidAlive(call.pid), false, 'stalled helper still alive: ' + call.pid + ' ' + call.tool)
  }
})

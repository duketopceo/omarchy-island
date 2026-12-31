'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

const ROOT = path.join(__dirname, '..')
const QML_FILES = [
  'Theme.qml',
  'SystemPage.qml',
  'SystemStatsSource.qml',
  'DrivesSource.qml',
  'VpnSource.qml',
  'HudSource.qml',
  'MirrorPage.qml',
  'CameraSource.qml',
  'Face.qml',
  'DnButton.qml',
  'Icon.qml',
  'NotchIcon.qml',
  'EmptyState.qml'
]
const JS_FILES = [
  'Theme.js',
  'SystemControls.js',
  'SystemStats.js',
  'Drives.js',
  'Vpn.js',
  'Hud.js',
  'Audio.js',
  'Osd.js',
  'Camera.js',
  'Icons.js',
  'Fonts.js',
  'Layout.js'
]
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

const SKIP = skipReason()

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }

async function waitUntil(predicate, timeout = 5000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(25)
  }
  return predicate()
}

function readJsonLines(file) {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
}

function statsFixture() {
  return {
    schema: 1,
    timestamp: 1000,
    cpu: {
      available: true,
      state: 'ready',
      usage: { available: true, value: 42, unit: '%', reason: '' },
      cores: []
    },
    memory: {
      available: true,
      fields: {
        total: { available: true, value: 16000000000, unit: 'B', reason: '' },
        available: { available: true, value: 8000000000, unit: 'B', reason: '' },
        used: { available: true, value: 8000000000, unit: 'B', reason: '' },
        percent: { available: true, value: 50, unit: '%', reason: '' }
      }
    },
    battery: {
      available: true,
      fields: {
        percent: { available: true, value: 80, unit: '%', reason: '' },
        status: { available: true, value: 'Discharging', unit: '', reason: '' },
        chargePower: { available: true, value: -12.5, unit: 'W', reason: '' },
        timeRemaining: { available: true, value: 5400, unit: 's', reason: '', direction: 'toEmpty' }
      }
    },
    powerProfiles: {
      available: true,
      state: 'ready',
      placeholder: false,
      switchable: true,
      current: { available: true, value: 'balanced', unit: '', reason: '' },
      profiles: {
        available: true,
        values: ['power-saver', 'balanced', 'performance'],
        unit: '',
        reason: ''
      }
    }
  }
}

function placeholderStatsFixture() {
  const f = statsFixture()
  f.powerProfiles = {
    available: true,
    state: 'placeholder',
    placeholder: true,
    switchable: false,
    current: { available: true, value: 'balanced', unit: '', reason: '' },
    profiles: { available: true, values: ['balanced'], unit: '', reason: '' }
  }
  return f
}

function target(path, over = {}) {
  return Object.assign({
    path,
    name: path.slice(5),
    type: 'part',
    label: '',
    fstype: 'vfat',
    uuid: '',
    size: 8000000000,
    readOnly: false,
    mounted: false,
    mountpoints: [],
    mountPath: '',
    swap: false
  }, over)
}

function drivesFixture() {
  const mounted = target('/dev/sdb1', {
    mounted: true, mountpoints: ['/media/fake-usb'], mountPath: '/media/fake-usb'
  })
  const unmounted = target('/dev/sdb2', { mounted: false })
  return {
    ok: true,
    source: 'lsblk',
    error: '',
    devices: [{
      path: '/dev/sdb',
      name: 'sdb',
      label: 'USB STICK',
      model: 'Fake Flash',
      vendor: 'Test',
      size: 16000000000,
      transport: 'usb',
      removable: true,
      mounted: true,
      mountpoints: ['/media/fake-usb'],
      mountPath: '/media/fake-usb',
      swap: false,
      targets: [mounted, unmounted],
      partitions: [mounted, unmounted]
    }]
  }
}

function vpnFixture() {
  return {
    providers: [
      { id: 'tailscale', name: 'Tailscale', state: 'connected', server: 'fake-tailnet.ts.net' },
      { id: 'nordvpn', name: 'NordVPN', state: 'disconnected', server: '' },
      { id: 'tailscale2', state: 'bogus' }
    ],
    errors: []
  }
}

const FAKE_WPCTL = String.raw`#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const args = process.argv.slice(2)
if (process.env.FAKE_WPCTL_LOG) {
  fs.appendFileSync(process.env.FAKE_WPCTL_LOG, JSON.stringify({ argv: args, pid: process.pid }) + '\n')
}
const stateFile = process.env.FAKE_WPCTL_STATE
let state = { volume: 0.4, muted: false }
try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch (_) {}
function save() { if (stateFile) fs.writeFileSync(stateFile, JSON.stringify(state)) }
if (args[0] === 'set-volume') {
  const value = Number(args[2])
  if (!Number.isFinite(value)) process.exit(1)
  state.volume = Math.max(0, Math.min(1, value))
  save()
  process.exit(0)
}
if (args[0] === 'set-mute') {
  state.muted = args[2] === '1'
  save()
  process.exit(0)
}
if (args[0] === 'get-volume') {
  process.stdout.write('Volume: ' + state.volume.toFixed(2) + (state.muted ? ' [MUTED]' : '') + '\n')
  process.exit(0)
}
process.stderr.write('unsupported wpctl call\n')
process.exit(1)
`

const FAKE_BRIGHTNESSCTL = String.raw`#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
if (process.env.FAKE_BRIGHTNESS_LOG) {
  fs.appendFileSync(process.env.FAKE_BRIGHTNESS_LOG, JSON.stringify({ argv: process.argv.slice(2), pid: process.pid }) + '\n')
}
process.exit(1)
`

const FAKE_POWERPROFILES = String.raw`#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const args = process.argv.slice(2)
if (process.env.FAKE_POWER_LOG) {
  fs.appendFileSync(process.env.FAKE_POWER_LOG, JSON.stringify({ argv: args, pid: process.pid }) + '\n')
}
const stateFile = process.env.FAKE_PROFILE_STATE
if (args[0] === 'set') {
  if (process.env.FAKE_POWER_FAIL === '1') {
    process.stderr.write('Permission denied setting power profile\n')
    process.exit(1)
  }
  fs.writeFileSync(stateFile, args[1] || '')
  process.exit(0)
}
if (args[0] === 'get') {
  let current = 'balanced'
  try { current = fs.readFileSync(stateFile, 'utf8').trim() || current } catch (_) {}
  process.stdout.write(current + '\n')
  process.exit(0)
}
if (args[0] === 'list') {
  process.stdout.write('* balanced:\n    CpuDriver: intel_pstate\n\n  performance:\n    CpuDriver: intel_pstate\n')
  process.exit(0)
}
process.exit(1)
`

const FAKE_STATS = String.raw`#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const args = process.argv.slice(2)
if (process.env.FAKE_STATS_LOG) {
  fs.appendFileSync(process.env.FAKE_STATS_LOG, JSON.stringify({ argv: args, pid: process.pid, t: Date.now() }) + '\n')
}
if (process.env.FAKE_STATS_FAIL === '1') {
  process.stderr.write('stats helper failed\n')
  process.exit(1)
}
let fixture = JSON.parse(fs.readFileSync(process.env.FAKE_STATS_FIXTURE, 'utf8'))
if (fixture.powerProfiles && process.env.FAKE_PROFILE_STATE) {
  try {
    const current = fs.readFileSync(process.env.FAKE_PROFILE_STATE, 'utf8').trim()
    if (current && fixture.powerProfiles.current) fixture.powerProfiles.current.value = current
  } catch (_) {}
}
process.stdout.write(JSON.stringify(fixture) + '\n')
`

const FAKE_DISKS = String.raw`#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const args = process.argv.slice(2)
const log = process.env.FAKE_DISKS_LOG
const stateFile = process.env.FAKE_DISKS_STATE
function rec(ev, extra) {
  if (log) {
    fs.appendFileSync(log, JSON.stringify(Object.assign({
      ev: ev, argv: args, pid: process.pid, t: Date.now()
    }, extra || {})) + '\n')
  }
}
function load() { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) }
function save(s) { fs.writeFileSync(stateFile, JSON.stringify(s)) }
function refreshDrive(d) {
  const mounts = []
  for (const t of (d.targets || [])) {
    for (const m of (t.mountpoints || [])) {
      if (typeof m === 'string' && m.charAt(0) === '/' && mounts.indexOf(m) < 0) mounts.push(m)
    }
  }
  d.mountpoints = mounts
  d.mounted = mounts.length > 0
  d.mountPath = mounts.length > 0 ? mounts[0] : ''
}
if (args[0] === '--action') {
  const action = args[1] || ''
  const device = args[3] || ''
  rec('action', { action: action, device: device })
  if (process.env.FAKE_DISKS_ACTION_FAIL === '1') {
    process.stdout.write(JSON.stringify({ ok: false, action: action, path: device, error: 'Device is busy' }) + '\n')
    process.exit(1)
  }
  const snap = load()
  const drive = (snap.devices || [])[0]
  if (drive) {
    if (action === 'mount') {
      for (const t of (drive.targets || [])) {
        if (t.path === device) {
          t.mounted = true
          t.mountpoints = ['/media/fake-mounted']
          t.mountPath = '/media/fake-mounted'
        }
      }
      refreshDrive(drive)
    } else if (action === 'unmount') {
      for (const t of (drive.targets || [])) {
        if (t.path === device) {
          t.mounted = false
          t.mountpoints = []
          t.mountPath = ''
        }
      }
      refreshDrive(drive)
    } else if (action === 'eject') {
      for (const t of (drive.targets || [])) {
        t.mounted = false
        t.mountpoints = []
        t.mountPath = ''
      }
      drive.mounted = false
      drive.mountpoints = []
      drive.mountPath = ''
    }
    snap.devices[0] = drive
    save(snap)
  }
  process.stdout.write(JSON.stringify({ ok: true, action: action, path: device, error: '' }) + '\n')
  process.exit(0)
}
if (args.indexOf('--watch') >= 0) {
  rec('watchStart')
  process.stdout.write(JSON.stringify(load()) + '\n')
  process.on('SIGTERM', function () {
    rec('watchStop')
    process.exit(0)
  })
  setInterval(function () {}, 1000)
} else if (args.indexOf('--once') >= 0) {
  rec('once')
  process.stdout.write(JSON.stringify(load()) + '\n')
  process.exit(0)
} else {
  rec('unknown')
  process.exit(2)
}
`

const FAKE_VPN = String.raw`#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const args = process.argv.slice(2)
const log = process.env.FAKE_VPN_LOG
const stateFile = process.env.FAKE_VPN_STATE
function rec(ev, extra) {
  if (log) {
    fs.appendFileSync(log, JSON.stringify(Object.assign({
      ev: ev, argv: args, pid: process.pid, t: Date.now()
    }, extra || {})) + '\n')
  }
}
function load() { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) }
if (args[0] === 'status') {
  rec('status')
  process.stdout.write(JSON.stringify(load()) + '\n')
  process.exit(0)
}
if (args[0] === 'connect' || args[0] === 'disconnect') {
  const action = args[0]
  const provider = args[1] || ''
  rec('action', { action: action, provider: provider })
  const snap = load()
  if (process.env.FAKE_VPN_ACTION_FAIL === '1') {
    const errors = [{ provider: provider, code: 'permission', message: 'Permission denied: polkit agent unavailable' }]
    const out = {
      action: action, provider: provider, ok: false, code: 'permission',
      error: 'Permission denied: polkit agent unavailable',
      providers: snap.providers || [], errors: errors
    }
    process.stdout.write(JSON.stringify(out) + '\n')
    process.exit(1)
  }
  const rows = snap.providers || []
  for (const row of rows) {
    if (row.id !== provider) continue
    if (action === 'connect') {
      row.state = 'connected'
      row.server = provider + '.example.net'
    } else {
      row.state = 'disconnected'
      row.server = ''
    }
  }
  snap.providers = rows
  snap.errors = []
  fs.writeFileSync(stateFile, JSON.stringify(snap))
  const out = {
    action: action, provider: provider, ok: true, code: '', error: '',
    providers: rows, errors: []
  }
  process.stdout.write(JSON.stringify(out) + '\n')
  process.exit(0)
}
process.stderr.write('unsupported vpn call\n')
process.exit(1)
`

const FAKE_CAMERA_LIST = String.raw`#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
if (process.env.FAKE_CAMERA_LOG) {
  fs.appendFileSync(process.env.FAKE_CAMERA_LOG, JSON.stringify({ argv: process.argv.slice(2), pid: process.pid }) + '\n')
}
process.exit(0)
`

const FAKE_XDG_OPEN = String.raw`#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
if (process.env.FAKE_OPEN_LOG) {
  fs.appendFileSync(process.env.FAKE_OPEN_LOG, JSON.stringify({ argv: process.argv.slice(2) }) + '\n')
}
`

function writeExe(file, text) {
  fs.writeFileSync(file, text)
  fs.chmodSync(file, 0o755)
}

async function startHarness(prefix) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const runtime = path.join(tmp, 'runtime')
  const home = path.join(tmp, 'home')
  const config = path.join(tmp, 'config')
  const bin = path.join(tmp, 'bin')
  const logs = path.join(tmp, 'logs')
  const state = path.join(tmp, 'state')
  for (const dir of [runtime, config, bin, logs, state,
    path.join(home, '.config'), path.join(home, '.local/state'), path.join(home, '.cache'),
    path.join(config, 'bin'), path.join(config, 'fixtures')]) {
    fs.mkdirSync(dir, { recursive: true })
  }

  for (const file of QML_FILES.concat(JS_FILES)) {
    fs.copyFileSync(path.join(ROOT, file), path.join(config, file))
  }
  fs.symlinkSync(COMMONS, path.join(config, 'Commons'), 'dir')

  writeExe(path.join(bin, 'wpctl'), FAKE_WPCTL)
  writeExe(path.join(bin, 'brightnessctl'), FAKE_BRIGHTNESSCTL)
  writeExe(path.join(bin, 'powerprofilesctl'), FAKE_POWERPROFILES)
  writeExe(path.join(bin, 'omarchy-capture-webcam-list'), FAKE_CAMERA_LIST)
  writeExe(path.join(bin, 'xdg-open'), FAKE_XDG_OPEN)
  writeExe(path.join(config, 'bin', 'island-system-stats'), FAKE_STATS)
  writeExe(path.join(config, 'bin', 'island-disks'), FAKE_DISKS)
  writeExe(path.join(config, 'bin', 'island-vpn'), FAKE_VPN)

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
    PATH: bin + path.delimiter + process.env.PATH,
    FAKE_WPCTL_LOG: path.join(logs, 'wpctl.log'),
    FAKE_WPCTL_STATE: path.join(state, 'wpctl.json'),
    FAKE_BRIGHTNESS_LOG: path.join(logs, 'brightness.log'),
    FAKE_POWER_LOG: path.join(logs, 'power.log'),
    FAKE_PROFILE_STATE: path.join(state, 'profile.txt'),
    FAKE_POWER_FAIL: '0',
    FAKE_STATS_LOG: path.join(logs, 'stats.log'),
    FAKE_STATS_FIXTURE: path.join(state, 'stats.json'),
    FAKE_STATS_FAIL: '0',
    FAKE_DISKS_LOG: path.join(logs, 'disks.log'),
    FAKE_DISKS_STATE: path.join(state, 'disks.json'),
    FAKE_DISKS_ACTION_FAIL: '0',
    FAKE_VPN_LOG: path.join(logs, 'vpn.log'),
    FAKE_VPN_STATE: path.join(state, 'vpn.json'),
    FAKE_VPN_ACTION_FAIL: '0',
    FAKE_CAMERA_LOG: path.join(logs, 'camera.log'),
    FAKE_OPEN_LOG: path.join(logs, 'open.log')
  }
  delete env.HYPRLAND_INSTANCE_SIGNATURE
  delete env.HYPRLAND_SOCKET
  delete env.SWAYSOCK

  fs.writeFileSync(env.FAKE_WPCTL_STATE, JSON.stringify({ volume: 0.4, muted: false }))
  fs.writeFileSync(env.FAKE_PROFILE_STATE, 'balanced')
  fs.writeFileSync(env.FAKE_STATS_FIXTURE, JSON.stringify(statsFixture()))
  fs.writeFileSync(env.FAKE_DISKS_STATE, JSON.stringify(drivesFixture()))
  fs.writeFileSync(env.FAKE_VPN_STATE, JSON.stringify(vpnFixture()))

  const swayConf = path.join(tmp, 'sway.conf')
  fs.writeFileSync(swayConf, 'output HEADLESS-1 resolution 1728x1117 pos 0 0 scale 1\nexec_always true\n')

  const outFd = fs.openSync(path.join(logs, 'sway.log'), 'w')
  const errFd = fs.openSync(path.join(logs, 'sway.err'), 'w')
  const sway = spawn('sway', ['-c', swayConf], { env, stdio: ['ignore', outFd, errFd] })
  fs.closeSync(outFd)
  fs.closeSync(errFd)

  const socket = path.join(runtime, 'wayland-1')
  const ready = await waitUntil(() => fs.existsSync(socket), 6000)
  if (!ready) {
    try { sway.kill('SIGKILL') } catch (_) {}
    const err = fs.existsSync(path.join(logs, 'sway.err')) ? fs.readFileSync(path.join(logs, 'sway.err'), 'utf8') : ''
    throw new Error('headless sway did not create wayland-1: ' + err.slice(-1000))
  }

  function reset() {
    for (const file of [
      env.FAKE_WPCTL_LOG, env.FAKE_BRIGHTNESS_LOG, env.FAKE_POWER_LOG,
      env.FAKE_STATS_LOG, env.FAKE_DISKS_LOG, env.FAKE_VPN_LOG,
      env.FAKE_CAMERA_LOG, env.FAKE_OPEN_LOG
    ]) fs.rmSync(file, { force: true })
    fs.writeFileSync(env.FAKE_WPCTL_STATE, JSON.stringify({ volume: 0.4, muted: false }))
    fs.writeFileSync(env.FAKE_PROFILE_STATE, 'balanced')
    fs.writeFileSync(env.FAKE_STATS_FIXTURE, JSON.stringify(statsFixture()))
    fs.writeFileSync(env.FAKE_DISKS_STATE, JSON.stringify(drivesFixture()))
    fs.writeFileSync(env.FAKE_VPN_STATE, JSON.stringify(vpnFixture()))
  }

  function run(qml, extraEnv = {}) {
    fs.writeFileSync(path.join(config, 'shell.qml'), qml)
    const res = runIsolatedSync('quickshell', ['-n', '-p', path.join(config, 'shell.qml')], {
      env: { ...env, ...extraEnv },
      encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024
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
      throw new Error('quickshell probe failed (status ' + res.status + ', signal ' + res.signal + ')\n' + clean.slice(-5000))
    }
    return { probes, output: clean }
  }

  async function stop() {
    try { sway.kill('SIGTERM') } catch (_) {}
    const exited = await waitUntil(() => sway.exitCode !== null || sway.signalCode !== null, 2000)
    if (!exited) { try { sway.kill('SIGKILL') } catch (_) {} }
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  return { tmp, config, bin, logs, state, env, run, reset, stop }
}

const COLLECT_TEXTS = `
  function collectTexts(item) {
    var out = []
    if (!item || item.visible === false) return out
    if (item.opacity !== undefined && item.opacity <= 0.01) return out
    if (typeof item.text === "string" && item.text.length > 0) out.push(item.text)
    var kids = item.children
    if (kids && kids.length) {
      for (var i = 0; i < kids.length; i++) {
        var more = collectTexts(kids[i])
        for (var j = 0; j < more.length; j++) out.push(more[j])
      }
    }
    return out
  }
`

let h

test.before(async () => {
  if (SKIP) return
  h = await startHarness('island-system-ui-')
})

test.after(async () => {
  if (h) await h.stop()
})

function baseQml(body, extraProps = '', island = {}) {
  const settings = island.settings !== undefined
    ? island.settings : { hud: true, driveActivity: false, vpnActivity: false }
  const tools = island.tools !== undefined ? island.tools : { wpctl: true }
  const power = island.power !== undefined ? island.power : { backlights: [] }
  return `
import QtQuick 6.11
import Quickshell
import Quickshell.Io

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 860; implicitHeight: 550

  property int dndToggles: 0
  property int backs: 0
  property int closes: 0
  property bool dndOn: false
  property string stage: "start"
  property var log: []
  ${extraProps}

  function probe(label, value) {
    console.log("PROBE:" + label + ":" + JSON.stringify(value))
  }
  function fail(msg) {
    console.log("PROBE:ERROR:" + JSON.stringify(String(msg)))
    console.log("PROBE:DONE:true")
  }
  ${COLLECT_TEXTS}

  QtObject {
    id: fakeIsland
    property var settings: (${JSON.stringify(settings)})
    property string shellText: JSON.stringify({ disabledPlugins: ["omarchy.osd"] })
    property var tools: (${JSON.stringify(tools)})
    property var power: (${JSON.stringify(power)})
  }

  SystemPage {
    id: page
    x: 10; y: 10; width: 304; height: 340
    island: fakeIsland
    active: false
    fullscreen: false
    dndActive: win.dndOn
    dndAvailable: true
    onDndToggleRequested: {
      win.dndToggles += 1
      win.dndOn = !win.dndOn
    }
    onBackRequested: { win.backs += 1 }
    onCloseRequested: { win.closes += 1 }
  }

  ${body}
}
`
}

test('SystemPage compiles headless, renders controls, and starts no sources while inactive', { skip: SKIP || false }, async () => {
  h.reset()
  const qml = baseQml(`
  Timer {
    interval: 30
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        win.stage = "waitInactive"
        return
      }
      if (win.stage === "waitInactive") {
        if (win.log.length < 1) win.log.push("waitedInactive")
        win.stage = "activate"
        win.probe("inactive", {
          stats: page.stats.snapshot,
          drivesLoaded: page.drives.loaded,
          vpnLoaded: page.vpn.loaded,
          texts: collectTexts(page),
          section: page.section
        })
        page.active = true
        page.hud.ingest({ kind: "volume", value: 0.4, muted: false })
        return
      }
      if (win.stage === "activate") {
        if (!page.hud.volumeAvailable) return
        win.stage = "snapshot"
        page.dndAvailable = false
        win.probe("controls", {
          texts: collectTexts(page),
          toggleWhenUnavailable: page.toggleDnd(),
          dndToggles: win.dndToggles,
          hudCapable: page.hudCapable,
          backlights: page.backlightName
        })
        return
      }
      if (win.stage === "snapshot") {
        win.stage = "done"
        page.requestBack()
        page.requestClose()
        win.probe("final", {
          section: page.section,
          statsActive: page.stats.active,
          drivesActive: page.drives.active,
          vpnActive: page.vpn.active,
          backs: win.backs,
          closes: win.closes
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml)
  assert.equal(probes.ERROR, undefined, output)
  assert.deepEqual(probes.inactive.stats, null)
  assert.equal(probes.inactive.drivesLoaded, false)
  assert.equal(probes.inactive.vpnLoaded, false)
  assert.equal(readJsonLines(h.env.FAKE_STATS_LOG).length, 0)
  assert.equal(readJsonLines(h.env.FAKE_DISKS_LOG).length, 0)
  assert.equal(readJsonLines(h.env.FAKE_VPN_LOG).length, 0)
  assert.equal(probes.controls.dndToggles, 0)
  assert.equal(probes.controls.toggleWhenUnavailable, false)
  assert.equal(probes.final.backs, 1)
  assert.equal(probes.final.closes, 1)
  assert.ok(probes.controls.texts.includes('Unavailable'))
  assert.ok(probes.controls.texts.includes('Unavailable on this desktop'))
  assert.ok(!probes.controls.texts.includes('On'))
})

test('controls interact with DND, merge volume writes with readback, hide brightness when unavailable, and gate HUD', { skip: SKIP || false }, async () => {
  h.reset()
  const qml = baseQml(`
  Timer {
    interval: 30
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        page.active = true
        win.stage = "checkUnavailable"
        return
      }
      if (win.stage === "checkUnavailable") {
        win.stage = "toggleDnd"
        win.probe("volumeUnavailable", {
          texts: collectTexts(page),
          hudCapable: page.hudCapable,
          volumeAvailable: page.hud.volumeAvailable,
          brightnessAvailable: page.hud.brightnessAvailable
        })
        return
      }
      if (win.stage === "toggleDnd") {
        page.hud.ingest({ kind: "volume", value: 0.4, muted: false })
        page.toggleDnd()
        win.stage = "afterDnd"
        return
      }
      if (win.stage === "afterDnd") {
        if (!(win.dndOn && page.dndActive)) return
        win.stage = "writeRequest"
        win.probe("dnd", {
          toggles: win.dndToggles,
          texts: collectTexts(page),
          hudPct: page.hud.volumePct
        })
        page.hud.requestVolume(0.2)
        page.hud.requestVolume(0.8)
        return
      }
      if (win.stage === "writeRequest") {
        var vs = page.hud.controls.volume
        if (page.hud.volumeBusy || vs.desired !== null || !vs.actual || Math.round(vs.actual.pct) !== 80) return
        win.stage = "muteRequest"
        win.probe("volumeWritten", {
          texts: collectTexts(page),
          actual: page.hud.controls.volume.actual,
          desired: page.hud.controls.volume.desired,
          phase: page.hud.controls.volume.phase
        })
        page.hud.toggleMute()
        return
      }
      if (win.stage === "muteRequest") {
        var mvs = page.hud.controls.volume
        if (page.hud.volumeBusy || mvs.desired !== null || !mvs.actual || mvs.actual.muted !== true) return
        win.stage = "gating"
        win.probe("muted", {
          texts: collectTexts(page),
          actual: page.hud.controls.volume.actual,
          error: page.hud.volumeError
        })
        fakeIsland.settings = ({ hud: false, driveActivity: false, vpnActivity: false })
        return
      }
      if (win.stage === "gating") {
        if (page.hudCapable) return
        win.stage = "shellGate"
        win.probe("hudOff", {
          hudCapable: page.hudCapable,
          effective: page.hud.effective,
          texts: collectTexts(page)
        })
        fakeIsland.settings = ({ hud: true, driveActivity: false, vpnActivity: false })
        fakeIsland.shellText = JSON.stringify({ disabledPlugins: [] })
        return
      }
      if (win.stage === "shellGate") {
        if (page.hudCapable) return
        win.stage = "done"
        win.probe("osdActive", {
          hudCapable: page.hudCapable,
          effective: page.hud.effective,
          texts: collectTexts(page)
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml)
  assert.equal(probes.ERROR, undefined, output)

  assert.equal(probes.volumeUnavailable.hudCapable, true)
  assert.equal(probes.volumeUnavailable.volumeAvailable, false)
  assert.equal(probes.volumeUnavailable.brightnessAvailable, false)
  assert.ok(probes.volumeUnavailable.texts.includes('Audio output unavailable'))
  assert.ok(!probes.volumeUnavailable.texts.includes('Volume'))

  assert.equal(probes.dnd.toggles, 1)
  assert.ok(probes.dnd.texts.includes('Focus is on'))
  assert.ok(probes.dnd.texts.includes('On'))
  assert.ok(probes.dnd.texts.includes('40%'))
  assert.ok(!probes.dnd.texts.includes('Brightness'))

  assert.equal(probes.volumeWritten.phase, 'idle')
  assert.equal(probes.volumeWritten.actual.pct, 80)
  assert.equal(probes.volumeWritten.desired, null)
  assert.ok(probes.volumeWritten.texts.includes('80%'))
  assert.ok(probes.volumeWritten.texts.includes('Mute'))
  const wpctlLog = readJsonLines(h.env.FAKE_WPCTL_LOG)
  const setVolume = wpctlLog.filter(x => x.argv[0] === 'set-volume')
  assert.ok(setVolume.length >= 1)
  assert.ok(setVolume.some(x => x.argv[2] === '0.80'))
  const reads = wpctlLog.filter(x => x.argv[0] === 'get-volume')
  assert.ok(reads.length >= 1)

  assert.equal(probes.muted.error, '')
  assert.equal(probes.muted.actual.muted, true)
  assert.equal(probes.muted.actual.pct, 80)
  assert.ok(probes.muted.texts.includes('Muted'))
  assert.ok(probes.muted.texts.includes('Unmute'))
  const wpctlLog2 = readJsonLines(h.env.FAKE_WPCTL_LOG)
  assert.ok(wpctlLog2.some(x => x.argv[0] === 'set-mute' && x.argv[2] === '1'))
  assert.ok(wpctlLog2.filter(x => x.argv[0] === 'get-volume').length >= 2)

  assert.equal(probes.hudOff.hudCapable, false)
  assert.equal(probes.hudOff.effective, false)
  assert.ok(probes.hudOff.texts.some(t => t.indexOf('HUD controls unavailable') >= 0))
  assert.ok(!probes.hudOff.texts.includes('Volume'))
  assert.ok(!probes.hudOff.texts.includes('Mute'))
  assert.equal(probes.osdActive.hudCapable, false)
  assert.ok(probes.osdActive.texts.some(t => t.indexOf('HUD controls unavailable') >= 0))
})


test('brightness controls require probe brightnessctl === true with a backlight and fail closed when false or absent', { skip: SKIP || false }, async () => {
  h.reset()
  function gateQml(tools) {
    return baseQml(`
  Timer {
    id: tick
    interval: 50
    repeat: true
    running: true
    property int ticks: 0
    onTriggered: {
      tick.ticks += 1
      if (tick.ticks === 1) {
        page.active = true
        page.hud.ingest({ kind: "brightness", value: 300, max: 600 })
      }
      if (tick.ticks === 5) {
        win.probe("gate", {
          toolOk: page.brightnessToolOk,
          available: page.hud.brightnessAvailable,
          hudCapable: page.hudCapable,
          backlights: page.backlightName,
          texts: collectTexts(page)
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`, '', { tools: tools, power: { backlights: ['apple-panel-bl'] } })
  }

  const enabled = h.run(gateQml({ wpctl: true, brightnessctl: true }))
  assert.equal(enabled.probes.ERROR, undefined, enabled.output)
  assert.equal(enabled.probes.gate.toolOk, true)
  assert.equal(enabled.probes.gate.hudCapable, true)
  assert.equal(enabled.probes.gate.backlights, 'apple-panel-bl')
  assert.equal(enabled.probes.gate.available, true)
  assert.ok(enabled.probes.gate.texts.includes('Brightness'), JSON.stringify(enabled.probes.gate.texts))

  for (const tools of [{ wpctl: true, brightnessctl: false }, { wpctl: true }]) {
    const denied = h.run(gateQml(tools))
    assert.equal(denied.probes.ERROR, undefined, denied.output)
    assert.equal(denied.probes.gate.toolOk, false, JSON.stringify(tools))
    assert.equal(denied.probes.gate.hudCapable, true)
    assert.equal(denied.probes.gate.available, false, JSON.stringify(tools))
    assert.ok(!denied.probes.gate.texts.includes('Brightness'), JSON.stringify(denied.probes.gate.texts))
  }
})

test('stats source polls only while active, resets on leave, renders rows, and switches only switchable power profiles', { skip: SKIP || false }, async () => {
  h.reset()
  const qml = baseQml(`
  property real phaseAt: 0
  property bool profileReturned: false
  property bool invalidReturned: false
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        page.statsInterval = 120
        page.openSection("stats")
        win.phaseAt = Date.now()
        win.stage = "waitInactive"
        return
      }
      if (win.stage === "waitInactive") {
        if (Date.now() - win.phaseAt < 140) return
        win.stage = "activate"
        win.probe("inactiveStats", {
          active: page.stats.active,
          section: page.section,
          snapshot: page.stats.snapshot
        })
        page.active = true
        return
      }
      if (win.stage === "activate") {
        if (!page.stats.snapshot || page.stats.series.cpu.length < 2) return
        win.stage = "switching"
        win.probe("loaded", {
          cpuText: page.stats.cpuText,
          memoryText: page.stats.memoryText,
          memoryDetail: page.stats.memoryDetail,
          batteryRows: page.stats.batteryRows,
          powerModel: page.stats.powerModel,
          seriesCpu: page.stats.series.cpu.length,
          seriesMemory: page.stats.series.memory.length,
          texts: collectTexts(page)
        })
        win.profileReturned = page.stats.setPowerProfile("performance")
        return
      }
      if (win.stage === "switching") {
        var cur = page.stats.snapshot && page.stats.snapshot.powerProfiles
          ? page.stats.snapshot.powerProfiles.current.value : ""
        if (page.stats.switching || cur !== "performance") return
        win.stage = "leaving"
        win.invalidReturned = page.stats.setPowerProfile("bogus")
        win.probe("switched", {
          current: page.stats.powerModel.current,
          currentText: page.stats.powerModel.currentText,
          powerError: page.stats.powerError,
          invalidReturned: win.invalidReturned,
          profileReturned: win.profileReturned,
          texts: collectTexts(page)
        })
        page.openSection("controls")
        win.phaseAt = Date.now()
        return
      }
      if (win.stage === "leaving") {
        if (page.stats.active || page.stats.snapshot !== null || page.stats.series.cpu.length !== 0) return
        win.stage = "gap"
        win.phaseAt = Date.now()
        win.probe("left", {
          active: page.stats.active,
          seriesCpu: page.stats.series.cpu.length,
          section: page.section
        })
        return
      }
      if (win.stage === "gap") {
        if (Date.now() - win.phaseAt < 350) return
        win.stage = "reentering"
        page.openSection("stats")
        return
      }
      if (win.stage === "reentering") {
        if (!page.stats.snapshot) return
        win.stage = "done"
        win.probe("reentered", {
          active: page.stats.active,
          seriesCpu: page.stats.series.cpu.length,
          seriesMemory: page.stats.series.memory.length,
          cpuText: page.stats.cpuText
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml)
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.inactiveStats.active, false)
  assert.equal(probes.inactiveStats.snapshot, null)
  assert.equal(probes.loaded.cpuText, '42%')
  assert.equal(probes.loaded.memoryText, '50%')
  assert.equal(probes.loaded.memoryDetail, '7.5 GiB of 14.9 GiB')
  assert.ok(probes.loaded.batteryRows.length >= 3)
  assert.ok(probes.loaded.texts.includes('CPU'))
  assert.ok(probes.loaded.texts.includes('42%'))
  assert.ok(probes.loaded.texts.includes('Memory'))
  assert.ok(probes.loaded.texts.includes('50%'))
  assert.ok(probes.loaded.texts.includes('Battery'))
  assert.ok(probes.loaded.texts.includes('80%'))
  assert.ok(probes.loaded.texts.includes('Power profile'))
  assert.ok(probes.loaded.texts.includes('Balanced'))
  assert.ok(probes.loaded.texts.includes('Power Saver'))
  assert.ok(probes.loaded.texts.includes('Performance'))
  assert.equal(probes.loaded.powerModel.showSwitches, true)
  assert.ok(probes.loaded.seriesCpu >= 2)
  assert.ok(probes.loaded.seriesMemory >= 2)

  assert.equal(probes.switched.current, 'performance')
  assert.equal(probes.switched.currentText, 'performance')
  assert.equal(probes.switched.invalidReturned, false)
  assert.equal(probes.switched.powerError, 'Unknown power profile')
  assert.ok(probes.switched.texts.includes('Performance'))
  assert.equal(probes.switched.profileReturned, true)

  assert.equal(probes.left.active, false)
  assert.equal(probes.left.seriesCpu, 0)
  assert.equal(probes.left.section, 'controls')
  assert.equal(probes.reentered.active, true)
  assert.ok(probes.reentered.seriesCpu >= 1 && probes.reentered.seriesCpu <= 3)
  assert.ok(probes.reentered.seriesMemory >= 1 && probes.reentered.seriesMemory <= 3)

  const statsLog = readJsonLines(h.env.FAKE_STATS_LOG)
  const resets = statsLog.filter(x => x.argv.includes('--reset'))
  assert.ok(resets.length >= 2)
  const secondResetIdx = statsLog.findIndex((x, i) => i > 0 && x.argv.includes('--reset'))
  assert.ok(secondResetIdx > 0)
  assert.ok(statsLog[secondResetIdx].t - statsLog[secondResetIdx - 1].t >= 250)
  assert.ok(statsLog.slice(0, secondResetIdx).slice(1).every(x => !x.argv.includes('--reset')))
  const powerLog = readJsonLines(h.env.FAKE_POWER_LOG)
  assert.deepEqual(powerLog.map(x => x.argv), [['set', 'performance']])
})

test('stats error and placeholder power backend are shown without fake switches', { skip: SKIP || false }, async () => {
  h.reset()
  fs.writeFileSync(h.env.FAKE_STATS_FIXTURE, JSON.stringify(placeholderStatsFixture()))
  const qml = baseQml(`
  property var switchResult: null
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        page.openSection("stats")
        page.active = true
        win.stage = "loaded"
        return
      }
      if (win.stage === "loaded") {
        if (!page.stats.snapshot) return
        win.stage = "done"
        win.switchResult = page.stats.setPowerProfile("performance")
        win.probe("placeholder", {
          showSwitches: page.stats.powerModel.showSwitches,
          placeholder: page.stats.powerModel.placeholder,
          current: page.stats.powerModel.current,
          switchResult: win.switchResult,
          powerError: page.stats.powerError,
          texts: collectTexts(page)
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml)
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.placeholder.showSwitches, false)
  assert.equal(probes.placeholder.placeholder, true)
  assert.equal(probes.placeholder.switchResult, false)
  assert.equal(probes.placeholder.powerError, 'Power profile switching is not available')
  assert.ok(probes.placeholder.texts.includes('Power profile'))
  assert.ok(probes.placeholder.texts.includes('Balanced'))
  assert.ok(probes.placeholder.texts.some(t => t.indexOf('placeholder backend') >= 0))
  assert.ok(!probes.placeholder.texts.includes('Performance'))
  assert.ok(!probes.placeholder.texts.includes('Power Saver'))
  assert.equal(readJsonLines(h.env.FAKE_POWER_LOG).length, 0)

  h.reset()
  fs.writeFileSync(h.env.FAKE_STATS_FIXTURE, JSON.stringify(statsFixture()))
  const failQml = baseQml(`
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        page.openSection("stats")
        page.active = true
        win.stage = "switchFail"
        return
      }
      if (win.stage === "switchFail") {
        if (!page.stats.snapshot) return
        if (page.stats.setPowerProfile("performance") !== true) return
        win.stage = "waitError"
        return
      }
      if (win.stage === "waitError") {
        if (page.stats.switching || !page.stats.powerError) return
        win.stage = "done"
        win.probe("switchError", {
          powerError: page.stats.powerError,
          current: page.stats.powerModel.current,
          texts: collectTexts(page)
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const failed = h.run(failQml, { FAKE_POWER_FAIL: '1' }).probes
  assert.equal(failed.ERROR, undefined)
  assert.equal(failed.switchError.powerError, 'Permission denied setting power profile')
  assert.ok(failed.switchError.texts.includes('Permission denied setting power profile'))

  h.reset()
  const errQml = baseQml(`
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        page.openSection("stats")
        page.active = true
        win.stage = "waitError"
        return
      }
      if (win.stage === "waitError") {
        if (!page.stats.error) return
        win.stage = "done"
        win.probe("error", {
          error: page.stats.error,
          snapshot: page.stats.snapshot,
          seriesCpu: page.stats.series.cpu.length,
          texts: collectTexts(page)
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const err = h.run(errQml, { FAKE_STATS_FAIL: '1' }).probes
  assert.equal(err.ERROR, undefined)
  assert.equal(err.error.error, 'stats helper failed')
  assert.equal(err.error.snapshot, null)
  assert.equal(err.error.seriesCpu, 0)
  assert.ok(err.error.texts.includes('stats helper failed'))
})

test('drives disabled shows one snapshot with no watcher; enabled watches, acts explicitly, and stops on leave', { skip: SKIP || false }, async () => {
  h.reset()
  const disabledQml = baseQml(`
  property real phaseAt: 0
  property bool offlineDone: false
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        page.openSection("drives")
        page.active = true
        win.stage = "loaded"
        return
      }
      if (win.stage === "loaded") {
        if (!page.drives.loaded || page.drives.devices.length !== 1) return
        win.stage = "waitMore"
        win.phaseAt = Date.now()
        win.probe("disabled", {
          active: page.drives.active,
          watching: page.drives.watching,
          loaded: page.drives.loaded,
          devices: page.drives.devices.length,
          driveEnabled: page.driveEnabled,
          texts: collectTexts(page)
        })
        return
      }
      if (win.stage === "waitMore") {
        if (Date.now() - win.phaseAt < 220) return
        win.stage = "leave"
        win.probe("disabledStill", {
          watching: page.drives.watching,
          devices: page.drives.devices.length
        })
        page.active = false
        return
      }
      if (win.stage === "leave") {
        if (win.offlineDone) return
        win.offlineDone = true
        win.stage = "done"
        win.probe("disabledLeft", { active: page.drives.active, watching: page.drives.watching })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const disabled = h.run(disabledQml).probes
  assert.equal(disabled.ERROR, undefined)
  assert.equal(disabled.disabled.driveEnabled, false)
  assert.equal(disabled.disabled.active, true)
  assert.equal(disabled.disabled.watching, false)
  assert.equal(disabled.disabled.devices, 1)
  assert.ok(disabled.disabled.texts.includes('Drive activity is off. Showing current devices only.'))
  assert.ok(disabled.disabled.texts.includes('USB STICK'))
  assert.equal(disabled.disabledStill.watching, false)
  assert.equal(disabled.disabledLeft.active, false)
  const disabledLog = readJsonLines(h.env.FAKE_DISKS_LOG)
  assert.deepEqual(disabledLog.map(x => x.ev), ['once'])

  h.reset()
  const enabledQml = baseQml(`
  property real phaseAt: 0
  property bool mountOk: false
  property bool unmountOk: false
  property bool ejectOk: false
  property bool stopProbed: false
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        fakeIsland.settings = ({ hud: true, driveActivity: true, vpnActivity: false })
        page.openSection("drives")
        page.active = true
        win.stage = "loaded"
        return
      }
      if (win.stage === "loaded") {
        if (!page.drives.watching || !page.drives.loaded || page.drives.devices.length !== 1) return
        var d = page.drives.devices[0]
        win.stage = "mounting"
        win.probe("loaded", {
          driveEnabled: page.driveEnabled,
          active: page.drives.active,
          watching: page.drives.watching,
          devices: page.drives.devices.length,
          detail: page.driveDetail(d),
          mounts: page.driveMounts(d),
          mountAvailable: page.mountAvailable(d),
          unmountAvailable: page.unmountAvailable(d),
          ejectAvailable: page.ejectAvailable(d),
          titleId: d.path,
          titleLabel: d.label,
          texts: collectTexts(page),
        })
        win.mountOk = page.drives.mountDrive(d)
        return
      }
      if (win.stage === "mounting") {
        if (page.drives.busyPath !== "" || page.drives.actionError !== "") return
        var d = page.drives.devices[0]
        if (!d || !d.targets || !d.targets[1] || d.targets[1].mounted !== true) return
        win.stage = "unmounting"
        win.probe("mounted", {
          mounted: d.targets[1].mounted,
          mountpoint: d.targets[1].mountPath,
          mountOk: win.mountOk,
          busyPath: page.drives.busyPath,
          actionError: page.drives.actionError
        })
        win.unmountOk = page.drives.unmountDrive(d)
        return
      }
      if (win.stage === "unmounting") {
        if (page.drives.busyPath !== "" || page.drives.actionError !== "") return
        var d = page.drives.devices[0]
        if (!d || d.mounted !== false) return
        var allOff = true
        for (var i = 0; i < d.targets.length; i++) if (d.targets[i].mounted) allOff = false
        if (!allOff) return
        win.stage = "ejecting"
        win.probe("unmounted", {
          mounted: d.mounted,
          allTargetsUnmounted: allOff,
          unmountOk: win.unmountOk,
          mounts: page.driveMounts(d),
          busyPath: page.drives.busyPath,
          actionError: page.drives.actionError
        })
        win.ejectOk = page.drives.ejectDrive(d)
        return
      }
      if (win.stage === "ejecting") {
        if (page.drives.busyPath !== "" || page.drives.actionError !== "") return
        win.stage = "ejectSettle"
        win.phaseAt = Date.now()
        return
      }
      if (win.stage === "ejectSettle") {
        if (Date.now() - win.phaseAt < 180) return
        win.stage = "leaving"
        win.probe("ejected", {
          ejectOk: win.ejectOk,
          busyPath: page.drives.busyPath,
          actionError: page.drives.actionError,
          mounted: page.drives.devices[0].mounted
        })
        page.openSection("controls")
        return
      }
      if (win.stage === "leaving") {
        if (!page.drives.active && !page.drives.watching) {
          if (!win.stopProbed) {
            win.stopProbed = true
            win.phaseAt = Date.now()
          }
          if (Date.now() - win.phaseAt >= 350) {
            win.stage = "done"
            win.probe("left", {
              active: page.drives.active,
              watching: page.drives.watching,
              busyPath: page.drives.busyPath
            })
            win.probe("DONE", true)
            Qt.quit()
          }
        }
      }
    }
  }
`)
  const enabled = h.run(enabledQml).probes
  assert.equal(enabled.ERROR, undefined)
  assert.equal(enabled.loaded.driveEnabled, true)
  assert.equal(enabled.loaded.watching, true)
  assert.equal(enabled.loaded.devices, 1)
  assert.equal(enabled.loaded.titleLabel, 'USB STICK')
  assert.ok(enabled.loaded.detail.indexOf('14.9 GiB') >= 0)
  assert.ok(enabled.loaded.detail.indexOf('Mounted') >= 0)
  assert.equal(enabled.loaded.mounts, '/media/fake-usb')
  assert.equal(enabled.loaded.mountAvailable, true)
  assert.equal(enabled.loaded.unmountAvailable, true)
  assert.equal(enabled.loaded.ejectAvailable, true)
  assert.ok(enabled.loaded.texts.includes('Drives'))
  assert.ok(enabled.loaded.texts.includes('USB STICK'))
  assert.ok(enabled.loaded.texts.includes('/media/fake-usb'))
  assert.ok(enabled.loaded.texts.includes('Open'))
  assert.ok(enabled.loaded.texts.includes('Mount'))
  assert.ok(enabled.loaded.texts.includes('Unmount'))
  assert.ok(enabled.loaded.texts.includes('Eject'))
  assert.ok(!enabled.loaded.texts.includes('Drive activity is off. Showing current devices only.'))

  assert.equal(enabled.mounted.mountOk, true)
  assert.equal(enabled.mounted.mounted, true)
  assert.equal(enabled.mounted.mountpoint, '/media/fake-mounted')
  assert.equal(enabled.mounted.busyPath, '')
  assert.equal(enabled.mounted.actionError, '')
  assert.equal(enabled.unmounted.unmountOk, true)
  assert.equal(enabled.unmounted.mounted, false)
  assert.equal(enabled.unmounted.allTargetsUnmounted, true)
  assert.equal(enabled.unmounted.mounts, '')
  assert.equal(enabled.unmounted.actionError, '')
  assert.equal(enabled.ejected.ejectOk, true)
  assert.equal(enabled.ejected.busyPath, '')
  assert.equal(enabled.ejected.actionError, '')
  assert.equal(enabled.left.active, false)
  assert.equal(enabled.left.watching, false)
  assert.equal(enabled.left.busyPath, '')

  const enabledLog = readJsonLines(h.env.FAKE_DISKS_LOG)
  const events = enabledLog.map(x => x.ev)
  assert.equal(events[0], 'watchStart')
  assert.equal(events[events.length - 1], 'watchStop')
  const actionEvents = enabledLog.filter(x => x.ev === 'action')
  assert.deepEqual(actionEvents.map(x => [x.action, x.device]), [
    ['mount', '/dev/sdb2'],
    ['unmount', '/dev/sdb1'],
    ['unmount', '/dev/sdb2'],
    ['eject', '/dev/sdb']
  ])
  const onceEvents = enabledLog.filter(x => x.ev === 'once')
  assert.ok(onceEvents.length >= 3)
  assert.ok(enabledLog.every(x => x.argv.indexOf('--force') < 0))
})

test('drives action failure shows the real error and preserves it across the re-read', { skip: SKIP || false }, async () => {
  h.reset()
  const qml = baseQml(`
  property real phaseAt: 0
  property bool mountOk: false
  property bool refreshed: false
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        fakeIsland.settings = ({ hud: true, driveActivity: true, vpnActivity: false })
        page.openSection("drives")
        page.active = true
        win.stage = "loaded"
        return
      }
      if (win.stage === "loaded") {
        if (!page.drives.watching || !page.drives.loaded) return
        win.stage = "error"
        win.mountOk = page.drives.mountDrive(page.drives.devices[0])
        return
      }
      if (win.stage === "error") {
        if (page.drives.busyPath !== "" || !page.drives.actionError) return
        win.stage = "settle"
        win.phaseAt = Date.now()
        win.probe("failed", {
          mountOk: win.mountOk,
          actionError: page.drives.actionError,
          actionPath: page.drives.actionPath,
          busyPath: page.drives.busyPath,
          busyAction: page.drives.busyAction,
          texts: collectTexts(page)
        })
        return
      }
      if (win.stage === "settle") {
        if (Date.now() - win.phaseAt < 180) return
        win.stage = "refresh"
        page.drives.refresh()
        win.phaseAt = Date.now()
        return
      }
      if (win.stage === "refresh") {
        if (Date.now() - win.phaseAt < 180) return
        win.stage = "done"
        win.probe("preserved", {
          actionError: page.drives.actionError,
          actionPath: page.drives.actionPath,
          busyPath: page.drives.busyPath,
          mounted: page.drives.devices[0].targets[1].mounted
        })
        page.active = false
        win.stage = "leave"
        win.phaseAt = Date.now()
        return
      }
      if (win.stage === "leave") {
        if (Date.now() - win.phaseAt < 300) return
        win.stage = "done"
        win.probe("left", { active: page.drives.active, watching: page.drives.watching })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml, { FAKE_DISKS_ACTION_FAIL: '1' })
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.failed.mountOk, true)
  assert.equal(probes.failed.actionError, 'Device is busy')
  assert.equal(probes.failed.actionPath, '/dev/sdb')
  assert.equal(probes.failed.busyPath, '')
  assert.equal(probes.failed.busyAction, '')
  assert.ok(probes.failed.texts.includes('Device is busy'))
  assert.ok(probes.failed.texts.includes('/dev/sdb'))
  assert.equal(probes.preserved.actionError, 'Device is busy')
  assert.equal(probes.preserved.actionPath, '/dev/sdb')
  assert.equal(probes.preserved.mounted, false)
  assert.equal(probes.left.active, false)
  assert.equal(probes.left.watching, false)

  const log = readJsonLines(h.env.FAKE_DISKS_LOG)
  const actionEvents = log.filter(x => x.ev === 'action')
  assert.deepEqual(actionEvents.map(x => [x.action, x.device]), [['mount', '/dev/sdb2']])
  const events = log.map(x => x.ev)
  assert.equal(events[0], 'watchStart')
  assert.equal(events[events.length - 1], 'watchStop')
  assert.ok(events.filter(e => e === 'action').length === 1)
})

test('vpn disabled performs no automatic status and allows one manual refresh', { skip: SKIP || false }, async () => {
  h.reset()
  const qml = baseQml(`
  property real phaseAt: 0
  property bool manualCalled: false
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        page.openSection("vpn")
        page.active = true
        win.phaseAt = Date.now()
        win.stage = "idle"
        return
      }
      if (win.stage === "idle") {
        if (Date.now() - win.phaseAt < 220) return
        win.stage = "refresh"
        win.probe("idle", {
          active: page.vpn.active,
          enabled: page.vpn.enabled,
          polling: page.vpn.polling,
          loaded: page.vpn.loaded,
          providers: page.vpn.providers.length,
          texts: collectTexts(page)
        })
        page.vpn.refresh()
        return
      }
      if (win.stage === "refresh") {
        if (!page.vpn.loaded || page.vpn.providers.length !== 2) return
        win.stage = "settle"
        win.phaseAt = Date.now()
        win.probe("manual", {
          loaded: page.vpn.loaded,
          polling: page.vpn.polling,
          providers: page.vpn.providers.map(function(p) {
            return { id: p.id, name: p.name, state: p.state, server: p.server }
          }),
          errors: page.vpn.errors.length,
          texts: collectTexts(page)
        })
        return
      }
      if (win.stage === "settle") {
        if (Date.now() - win.phaseAt < 220) return
        page.active = false
        win.stage = "left"
        return
      }
      if (win.stage === "left") {
        if (page.vpn.loaded || page.vpn.providers.length !== 0) return
        win.stage = "done"
        win.probe("left", {
          active: page.vpn.active,
          polling: page.vpn.polling,
          loaded: page.vpn.loaded,
          providers: page.vpn.providers.length,
          errors: page.vpn.errors.length
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml)
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.idle.active, true)
  assert.equal(probes.idle.enabled, false)
  assert.equal(probes.idle.polling, false)
  assert.equal(probes.idle.loaded, false)
  assert.equal(probes.idle.providers, 0)
  assert.ok(probes.idle.texts.includes('Automatic VPN checks are off. Use Refresh to read status once.'))
  assert.ok(probes.idle.texts.includes('Reading VPN status...'))
  assert.deepEqual(readJsonLines(h.env.FAKE_VPN_LOG).map(x => x.ev), ['status'])

  assert.equal(probes.manual.loaded, true)
  assert.equal(probes.manual.polling, false)
  assert.equal(probes.manual.errors, 0)
  assert.deepEqual(probes.manual.providers.map(p => p.id), ['tailscale', 'nordvpn'])
  assert.deepEqual(probes.manual.providers.map(p => p.state), ['connected', 'disconnected'])
  assert.equal(probes.manual.providers[0].server, 'fake-tailnet.ts.net')
  assert.ok(probes.manual.texts.includes('Tailscale'))
  assert.ok(probes.manual.texts.includes('Connected'))
  assert.ok(probes.manual.texts.includes('fake-tailnet.ts.net'))
  assert.ok(probes.manual.texts.includes('NordVPN'))
  assert.ok(probes.manual.texts.includes('Disconnected'))
  assert.ok(probes.manual.texts.includes('Connect'))
  assert.ok(probes.manual.texts.includes('Disconnect'))
  assert.equal(probes.left.active, false)
  assert.equal(probes.left.polling, false)
  assert.equal(probes.left.loaded, false)
  assert.equal(probes.left.providers, 0)

  const log = readJsonLines(h.env.FAKE_VPN_LOG)
  assert.deepEqual(log.map(x => x.ev), ['status'])
  assert.deepEqual(log[0].argv, ['status'])
})

test('vpn enabled polls only while active, connects/disconnects with re-read, and stops on leave', { skip: SKIP || false }, async () => {
  h.reset()
  const qml = baseQml(`
  property real phaseAt: 0
  property int tokenBefore: -1
  property bool disconnectOk: false
  property bool connectOk: false
  property real leaveTokenAt: 0
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        fakeIsland.settings = ({ hud: true, driveActivity: false, vpnActivity: true })
        page.vpn.interval = 80
        page.openSection("vpn")
        page.active = true
        win.stage = "polling"
        return
      }
      if (win.stage === "polling") {
        if (!page.vpn.loaded || page.vpn.providers.length !== 2) return
        if (page.vpn.statusToken < 3) return
        win.stage = "disconnecting"
        win.probe("polled", {
          enabled: page.vpn.enabled,
          active: page.vpn.active,
          polling: page.vpn.polling,
          statusToken: page.vpn.statusToken,
          interval: page.vpn.interval,
          providers: page.vpn.providers.map(function(p) { return { id: p.id, state: p.state } })
        })
        win.tokenBefore = page.vpn.statusToken
        win.disconnectOk = page.vpn.disconnect("tailscale")
        return
      }
      if (win.stage === "disconnecting") {
        if (page.vpn.busyProvider !== "" || page.vpn.actionError !== "") return
        if (page.vpn.statusToken <= win.tokenBefore || page.vpn.statusRunning) return
        if (!page.vpn.loaded || page.vpn.providers.length !== 2) return
        var ts = page.vpn.providers[0]
        if (ts.state !== "disconnected") return
        win.stage = "connecting"
        win.probe("disconnected", {
          disconnectOk: win.disconnectOk,
          providers: page.vpn.providers.map(function(p) { return { id: p.id, state: p.state, server: p.server } }),
          statusToken: page.vpn.statusToken,
          actionError: page.vpn.actionError,
          texts: collectTexts(page)
        })
        win.tokenBefore = page.vpn.statusToken
        win.connectOk = page.vpn.connect("nordvpn")
        return
      }
      if (win.stage === "connecting") {
        if (page.vpn.busyProvider !== "" || page.vpn.actionError !== "") return
        if (page.vpn.statusToken <= win.tokenBefore || page.vpn.statusRunning) return
        if (!page.vpn.loaded || page.vpn.providers.length !== 2) return
        var nord = page.vpn.providers[1]
        if (nord.state !== "connected" || nord.server !== "nordvpn.example.net") return
        win.stage = "leaving"
        win.probe("connected", {
          connectOk: win.connectOk,
          providers: page.vpn.providers.map(function(p) { return { id: p.id, state: p.state, server: p.server } }),
          actionError: page.vpn.actionError,
          texts: collectTexts(page)
        })
        page.openSection("controls")
        win.phaseAt = Date.now()
        return
      }
      if (win.stage === "leaving") {
        var ready = !page.vpn.active && !page.vpn.polling && !page.vpn.loaded && page.vpn.providers.length === 0
        if (!ready) {
          if (Date.now() - win.phaseAt < 1500) return
          win.stage = "done"
          win.probe("ERROR", "vpn did not stop on leave")
          win.probe("DONE", true)
          Qt.quit()
          return
        }
        win.stage = "settle"
        win.leaveTokenAt = page.vpn.statusToken
        win.phaseAt = Date.now()
        return
      }
      if (win.stage === "settle") {
        if (Date.now() - win.phaseAt < 350) return
        win.stage = "done"
        win.probe("left", {
          active: page.vpn.active,
          polling: page.vpn.polling,
          statusRunning: page.vpn.statusRunning,
          loaded: page.vpn.loaded,
          providers: page.vpn.providers.length,
          tokenAtLeave: win.leaveTokenAt,
          tokenLater: page.vpn.statusToken
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml)
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.polled.enabled, true)
  assert.equal(probes.polled.active, true)
  assert.equal(probes.polled.polling, true)
  assert.equal(probes.polled.interval, 80)
  assert.ok(probes.polled.statusToken >= 3)
  assert.equal(probes.disconnected.disconnectOk, true)
  assert.equal(probes.disconnected.actionError, '')
  assert.equal(probes.disconnected.providers[0].id, 'tailscale')
  assert.equal(probes.disconnected.providers[0].state, 'disconnected')
  assert.equal(probes.disconnected.providers[0].server, '')
  assert.equal(probes.connected.connectOk, true)
  assert.equal(probes.connected.actionError, '')
  assert.equal(probes.connected.providers[1].id, 'nordvpn')
  assert.equal(probes.connected.providers[1].state, 'connected')
  assert.equal(probes.connected.providers[1].server, 'nordvpn.example.net')
  assert.equal(probes.left.active, false)
  assert.equal(probes.left.polling, false)
  assert.equal(probes.left.statusRunning, false)
  assert.equal(probes.left.loaded, false)
  assert.equal(probes.left.providers, 0)
  assert.equal(probes.left.tokenLater, probes.left.tokenAtLeave)

  const log = readJsonLines(h.env.FAKE_VPN_LOG)
  const actionEvents = log.filter(x => x.ev === 'action')
  assert.deepEqual(actionEvents.map(x => [x.action, x.provider]), [
    ['disconnect', 'tailscale'],
    ['connect', 'nordvpn']
  ])
  const actions = log.map(x => x.ev).indexOf('action')
  assert.equal(log.slice(actions + 1).find(x => x.ev === 'status').ev, 'status')
  assert.ok(log.filter(x => x.ev === 'status').length >= 3)
  assert.ok(log.every(x => x.argv.indexOf('--auth') < 0 && x.argv.indexOf('--exit-node') < 0))
})

test('vpn provider errors, action failures, and transitional states render honestly with no fake actions', { skip: SKIP || false }, async () => {
  h.reset()
  fs.writeFileSync(h.env.FAKE_VPN_STATE, JSON.stringify({
    providers: [
      { id: 'tailscale', name: 'Tailscale', state: 'connected', server: 'fake-tailnet.ts.net' },
      { id: 'nordvpn', name: 'NordVPN', state: 'disconnected', server: '' }
    ],
    errors: [{ provider: 'tailscale', code: 'permission', message: 'Permission denied reading Tailscale status' }]
  }))
  const errorQml = baseQml(`
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        fakeIsland.settings = ({ hud: true, driveActivity: false, vpnActivity: true })
        page.openSection("vpn")
        page.active = true
        win.stage = "loaded"
        return
      }
      if (win.stage === "loaded") {
        if (!page.vpn.loaded || !page.vpn.hasErrors) return
        win.stage = "done"
        win.probe("providerError", {
          errors: page.vpn.errors,
          providers: page.vpn.providers.length,
          texts: collectTexts(page)
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const err = h.run(errorQml).probes
  assert.equal(err.ERROR, undefined)
  assert.equal(err.providerError.errors.length, 1)
  assert.equal(err.providerError.errors[0].code, 'permission')
  assert.equal(err.providerError.providers, 2)
  assert.ok(err.providerError.texts.includes('Tailscale: Permission denied reading Tailscale status'))
  assert.ok(err.providerError.texts.includes('Tailscale'))
  assert.ok(err.providerError.texts.includes('Connected'))

  h.reset()
  const failQml = baseQml(`
  property real phaseAt: 0
  property bool connectOk: false
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        fakeIsland.settings = ({ hud: true, driveActivity: false, vpnActivity: true })
        page.openSection("vpn")
        page.active = true
        win.stage = "loaded"
        return
      }
      if (win.stage === "loaded") {
        if (!page.vpn.loaded || page.vpn.providers.length !== 2) return
        win.stage = "failed"
        win.connectOk = page.vpn.connect("nordvpn")
        return
      }
      if (win.stage === "failed") {
        if (page.vpn.busyProvider !== "" || !page.vpn.actionError) return
        win.stage = "failWait"
        win.phaseAt = Date.now()
        return
      }
      if (win.stage === "failWait") {
        var failTexts = collectTexts(page)
        if (!failTexts.includes("Permission denied: polkit agent unavailable") &&
            Date.now() - win.phaseAt < 2000) return
        win.stage = "settle"
        win.phaseAt = Date.now()
        win.probe("actionFailed", {
          connectOk: win.connectOk,
          actionError: page.vpn.actionError,
          hasErrors: page.vpn.hasErrors,
          errors: page.vpn.errors,
          nord: page.vpn.providers[1],
          texts: failTexts
        })
        return
      }
      if (win.stage === "settle") {
        if (Date.now() - win.phaseAt < 200) return
        win.stage = "done"
        win.probe("actionSettled", {
          actionError: page.vpn.actionError,
          hasErrors: page.vpn.hasErrors,
          nordState: page.vpn.providers[1].state,
          busyProvider: page.vpn.busyProvider,
          texts: collectTexts(page)
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const failed = h.run(failQml, { FAKE_VPN_ACTION_FAIL: '1' }).probes
  assert.equal(failed.ERROR, undefined)
  assert.equal(failed.actionFailed.connectOk, true)
  assert.equal(failed.actionFailed.actionError, 'Permission denied: polkit agent unavailable')
  assert.equal(failed.actionFailed.nord.state, 'disconnected')
  assert.ok(failed.actionFailed.texts.includes('Permission denied: polkit agent unavailable'))
  assert.equal(failed.actionSettled.actionError, 'Permission denied: polkit agent unavailable')
  assert.ok(failed.actionSettled.texts.includes('Permission denied: polkit agent unavailable'))
  assert.equal(failed.actionSettled.nordState, 'disconnected')
  const failLog = readJsonLines(h.env.FAKE_VPN_LOG)
  assert.deepEqual(failLog.filter(x => x.ev === 'action').map(x => [x.action, x.provider]), [['connect', 'nordvpn']])

  h.reset()
  fs.writeFileSync(h.env.FAKE_VPN_STATE, JSON.stringify({
    providers: [
      { id: 'tailscale', name: 'Tailscale', state: 'connecting', server: '' },
      { id: 'nordvpn', name: 'NordVPN', state: 'disconnecting', server: '' }
    ],
    errors: []
  }))
  const transitionQml = baseQml(`
  property bool connectRet: true
  property bool disconnectRet: true
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        fakeIsland.settings = ({ hud: true, driveActivity: false, vpnActivity: true })
        page.openSection("vpn")
        page.active = true
        win.stage = "loaded"
        return
      }
      if (win.stage === "loaded") {
        if (!page.vpn.loaded || page.vpn.providers.length !== 2) return
        win.stage = "done"
        win.connectRet = page.vpn.connect("tailscale")
        win.disconnectRet = page.vpn.disconnect("nordvpn")
        win.probe("transitional", {
          states: page.vpn.providers.map(function(p) { return p.state }),
          connectRet: win.connectRet,
          disconnectRet: win.disconnectRet,
          texts: collectTexts(page)
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const trans = h.run(transitionQml).probes
  assert.equal(trans.ERROR, undefined)
  assert.deepEqual(trans.transitional.states, ['connecting', 'disconnecting'])
  assert.equal(trans.transitional.connectRet, false)
  assert.equal(trans.transitional.disconnectRet, false)
  assert.ok(trans.transitional.texts.includes('Tailscale'))
  assert.ok(trans.transitional.texts.includes('Connecting'))
  assert.ok(trans.transitional.texts.includes('NordVPN'))
  assert.ok(trans.transitional.texts.includes('Disconnecting'))
  assert.ok(!trans.transitional.texts.includes('Connect'))
  assert.ok(!trans.transitional.texts.includes('Disconnect'))
  assert.equal(readJsonLines(h.env.FAKE_VPN_LOG).filter(x => x.ev === 'action').length, 0)
})

test('camera section does not load while inactive and runs no camera helper', { skip: SKIP || false }, async () => {
  h.reset()
  const qml = baseQml(`
  property var camLoader: null
  function findLoader(item) {
    if (!item) return null
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i]
      if (c && c.item !== undefined && c.source !== undefined && c.active !== undefined) return c
    }
    return null
  }
  property real phaseAt: 0
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        win.camLoader = win.findLoader(page)
        page.openSection("camera")
        page.active = false
        win.phaseAt = Date.now()
        win.stage = "hidden"
        return
      }
      if (win.stage === "hidden") {
        if (Date.now() - win.phaseAt < 180) return
        win.stage = "done"
        win.probe("hidden", {
          section: page.section,
          active: page.active,
          live: page.live,
          loaderActive: win.camLoader ? win.camLoader.active : null,
          itemNull: win.camLoader ? win.camLoader.item === null : null,
          texts: collectTexts(page)
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml)
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.hidden.section, 'camera')
  assert.equal(probes.hidden.active, false)
  assert.equal(probes.hidden.live, false)
  assert.equal(probes.hidden.loaderActive, false)
  assert.equal(probes.hidden.itemNull, true)
  assert.equal(readJsonLines(h.env.FAKE_CAMERA_LOG).length, 0)
})

test('camera section loads MirrorPage with bound props, pauses fullscreen, restores previous section on back, and unloads on leave', { skip: SKIP || false }, async () => {
  h.reset()
  const qml = baseQml(`
  property var camLoader: null
  property real phaseAt: 0
  function findLoader(item) {
    if (!item) return null
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i]
      if (c && c.item !== undefined && c.source !== undefined && c.active !== undefined) return c
    }
    return null
  }
  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        win.camLoader = win.findLoader(page)
        page.active = true
        page.openSection("drives")
        win.stage = "drives"
        return
      }
      if (win.stage === "drives") {
        if (page.section !== "drives" || !win.camLoader) return
        if (win.camLoader.active || win.camLoader.item !== null) return
        win.stage = "opening"
        win.probe("beforeCamera", {
          section: page.section,
          loaderActive: win.camLoader.active,
          itemNull: win.camLoader.item === null
        })
        page.openSection("camera")
        return
      }
      if (win.stage === "opening") {
        if (!win.camLoader.active || !win.camLoader.item) return
        var item = win.camLoader.item
        if (typeof item.phase !== "string" || item.phase === "enumerating") return
        win.stage = "fullscreen"
        win.probe("cameraLoaded", {
          section: page.section,
          loaderActive: win.camLoader.active,
          loaderVisible: win.camLoader.visible,
          phase: item.phase,
          active: item.active,
          fullscreen: item.fullscreen,
          islandSame: item.island === fakeIsland,
          title: item.title,
          texts: collectTexts(page)
        })
        page.fullscreen = true
        win.phaseAt = Date.now()
        return
      }
      if (win.stage === "fullscreen") {
        if (Date.now() - win.phaseAt < 150) return
        if (!win.camLoader.item) return
        var item = win.camLoader.item
        if (item.phase !== "paused") return
        win.stage = "back"
        win.probe("cameraFullscreen", {
          itemFullscreen: item.fullscreen,
          itemActive: item.active,
          phase: item.phase,
          title: item.title,
          hint: item.hint
        })
        item.closeRequested()
        return
      }
      if (win.stage === "back") {
        if (page.section !== "drives" || win.camLoader.item !== null) return
        win.stage = "reopen"
        win.probe("restored", {
          section: page.section,
          backs: win.backs,
          previous: page.previousSection,
          loaderActive: win.camLoader.active,
          itemNull: win.camLoader.item === null
        })
        page.fullscreen = false
        page.openSection("camera")
        return
      }
      if (win.stage === "reopen") {
        if (!win.camLoader.item) return
        var item = win.camLoader.item
        if (item.phase === "enumerating") return
        win.stage = "switched"
        win.probe("reopened", {
          section: page.section,
          active: item.active,
          fullscreen: item.fullscreen,
          islandSame: item.island === fakeIsland
        })
        page.openSection("controls")
        win.phaseAt = Date.now()
        return
      }
      if (win.stage === "switched") {
        if (Date.now() - win.phaseAt < 180) return
        if (win.camLoader.active || win.camLoader.item !== null) return
        win.stage = "reopen2"
        win.probe("switchedAway", {
          section: page.section,
          previous: page.previousSection,
          loaderActive: win.camLoader.active,
          itemNull: win.camLoader.item === null
        })
        page.openSection("camera")
        win.phaseAt = Date.now()
        return
      }
      if (win.stage === "reopen2") {
        if (!win.camLoader.item) return
        if (Date.now() - win.phaseAt < 80) return
        page.active = false
        win.phaseAt = Date.now()
        win.stage = "deactivated"
        return
      }
      if (win.stage === "deactivated") {
        if (Date.now() - win.phaseAt < 160) return
        if (win.camLoader.active || win.camLoader.item !== null) return
        win.stage = "done"
        win.probe("deactivated", {
          active: page.active,
          section: page.section,
          previous: page.previousSection,
          loaderActive: win.camLoader.active,
          itemNull: win.camLoader.item === null,
          live: page.live
        })
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml)
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.beforeCamera.section, 'drives')
  assert.equal(probes.beforeCamera.loaderActive, false)
  assert.equal(probes.beforeCamera.itemNull, true)
  assert.equal(probes.cameraLoaded.section, 'camera')
  assert.equal(probes.cameraLoaded.loaderActive, true)
  assert.equal(probes.cameraLoaded.loaderVisible, true)
  assert.equal(probes.cameraLoaded.active, true)
  assert.equal(probes.cameraLoaded.fullscreen, false)
  assert.equal(probes.cameraLoaded.islandSame, true)
  assert.ok(probes.cameraLoaded.phase !== 'enumerating')
  assert.ok(probes.cameraLoaded.texts.includes('Back'))
  assert.equal(probes.cameraFullscreen.itemFullscreen, true)
  assert.equal(probes.cameraFullscreen.itemActive, true)
  assert.equal(probes.cameraFullscreen.phase, 'paused')
  assert.ok(probes.cameraFullscreen.title.includes('paused'))
  assert.ok(probes.cameraFullscreen.hint.includes('fullscreen'))
  assert.equal(probes.restored.section, 'drives')
  assert.equal(probes.restored.backs, 1)
  assert.equal(probes.restored.previous, 'controls')
  assert.equal(probes.restored.loaderActive, false)
  assert.equal(probes.restored.itemNull, true)
  assert.equal(probes.reopened.section, 'camera')
  assert.equal(probes.reopened.active, true)
  assert.equal(probes.reopened.fullscreen, false)
  assert.equal(probes.reopened.islandSame, true)
  assert.equal(probes.switchedAway.section, 'controls')
  assert.equal(probes.switchedAway.previous, 'controls')
  assert.equal(probes.switchedAway.loaderActive, false)
  assert.equal(probes.switchedAway.itemNull, true)
  assert.equal(probes.deactivated.active, false)
  assert.equal(probes.deactivated.section, 'controls')
  assert.equal(probes.deactivated.loaderActive, false)
  assert.equal(probes.deactivated.itemNull, true)
  assert.equal(probes.deactivated.live, false)
  assert.ok(readJsonLines(h.env.FAKE_CAMERA_LOG).length >= 1)
})

'use strict'

// End-to-end U7-U11 integration proof in an isolated headless session.
// Every external helper (omarchy-shell, wpctl, brightnessctl, island-disks,
// island-vpn, island-system-stats, camera list) is a temp-dir fake. Nothing
// reads or mutates the live shell, config, audio, drives, VPN, or camera.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn, spawnSync } = require('child_process')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

const repoRoot = path.resolve(__dirname, '..')
const COMMONS = '/usr/share/omarchy/shell/Commons'

function commandExists(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim() !== ''
}
const SKIP_REASON = !commandExists('quickshell')
  ? 'quickshell is not installed'
  : (!commandExists('sway') ? 'sway is not installed'
    : (!fs.existsSync(COMMONS) ? 'omarchy shell Commons is not installed' : ''))

function writeExec(file, text) {
  fs.writeFileSync(file, text)
  fs.chmodSync(file, 0o755)
}

function prepareConfig(tmp) {
  const dirs = {
    runtime: path.join(tmp, 'runtime'),
    home: path.join(tmp, 'home'),
    config: path.join(tmp, 'config'),
    bin: path.join(tmp, 'bin'),
    logs: path.join(tmp, 'logs')
  }
  for (const d of [dirs.runtime, dirs.config, dirs.bin, dirs.logs,
    path.join(dirs.home, '.config/omarchy'), path.join(dirs.home, '.local/state/omarchy-island'),
    path.join(dirs.home, '.cache')]) fs.mkdirSync(d, { recursive: true })
  for (const name of fs.readdirSync(repoRoot)) {
    if (!/\.(qml|js|json)$/.test(name)) continue
    fs.copyFileSync(path.join(repoRoot, name), path.join(dirs.config, name))
  }
  fs.cpSync(path.join(repoRoot, 'bin'), path.join(dirs.config, 'bin'), { recursive: true })
  fs.symlinkSync(COMMONS, path.join(dirs.config, 'Commons'), 'dir')
  return dirs
}

function baseEnv(dirs) {
  const env = Object.assign({}, process.env, {
    HOME: dirs.home,
    XDG_CONFIG_HOME: path.join(dirs.home, '.config'),
    XDG_STATE_HOME: path.join(dirs.home, '.local/state'),
    XDG_CACHE_HOME: path.join(dirs.home, '.cache'),
    XDG_RUNTIME_DIR: dirs.runtime,
    WLR_BACKENDS: 'headless',
    WLR_LIBINPUT_NO_DEVICES: '1',
    WLR_RENDERER: 'pixman',
    QS_NO_ANIMATIONS: '1',
    PATH: dirs.bin + path.delimiter + dirs.config + path.delimiter + process.env.PATH
  })
  for (const key of ['DBUS_SESSION_BUS_ADDRESS', 'DBUS_SESSION_BUS_PID', 'DBUS_SESSION_BUS_WINDOWID',
    'DBUS_STARTER_ADDRESS', 'DBUS_STARTER_BUS_TYPE']) delete env[key]
  env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=' + path.join(dirs.runtime, 'no-session-bus')
  return env
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }

async function waitFor(fn, timeout) {
  const end = Date.now() + (timeout || 6000)
  while (Date.now() < end) {
    if (fn()) return true
    await sleep(25)
  }
  return fn()
}

async function startSway(tmp, dirs, env) {
  const conf = path.join(tmp, 'sway.conf')
  fs.writeFileSync(conf, 'output HEADLESS-1 resolution 1728x1117 pos 0 0 scale 1\nexec_always true\n')
  const out = fs.openSync(path.join(dirs.logs, 'sway.log'), 'w')
  const err = fs.openSync(path.join(dirs.logs, 'sway.err'), 'w')
  const sway = spawn('nice', ['-n', '19', 'sway', '-c', conf], { env, stdio: ['ignore', out, err] })
  fs.closeSync(out)
  fs.closeSync(err)
  const ready = await waitFor(() => fs.existsSync(path.join(dirs.runtime, 'wayland-1')), 6000)
  if (!ready) {
    try { sway.kill('SIGKILL') } catch (_) {}
    const stderr = fs.existsSync(path.join(dirs.logs, 'sway.err'))
      ? fs.readFileSync(path.join(dirs.logs, 'sway.err'), 'utf8') : ''
    throw new Error('headless sway did not start: ' + stderr.slice(-1000))
  }
  return sway
}

async function stopSway(sway) {
  try { sway.kill('SIGTERM') } catch (_) {}
  await waitFor(() => sway.exitCode !== null || sway.signalCode !== null, 2000)
  try { sway.kill('SIGKILL') } catch (_) {}
}

function runQml(dirs, env, qml, timeout) {
  const file = path.join(dirs.config, 'shell.qml')
  fs.writeFileSync(file, qml)
  const res = runIsolatedSync('nice', ['-n', '19', 'quickshell', '-n', '-p', file], {
    env, encoding: 'utf8', timeout: timeout || 20000, maxBuffer: 12 * 1024 * 1024
  })
  const raw = `${res.stdout || ''}\n${res.stderr || ''}`
  const clean = raw.replace(/\x1b\[[0-9;]*m/g, '')
  const probes = {}
  for (const line of clean.split(/\r?\n/)) {
    const m = line.match(/PROBE:([^:]+):(.*)$/)
    if (!m) continue
    let value = m[2]
    try { value = JSON.parse(value) } catch (_) {}
    probes[m[1]] = value
  }
  if (res.error) throw new Error('quickshell failed to run: ' + res.error.message + '\n' + clean.slice(-4000))
  if (res.status !== 0 || probes.DONE !== true) {
    throw new Error('quickshell probe failed (status ' + res.status + ', signal ' + res.signal +
      ')\n' + clean.slice(-7000))
  }
  return { probes, clean, status: res.status }
}

function readLines(file) {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => {
    try { return JSON.parse(line) } catch (_) { return { raw: line } }
  })
}

function target(targetPath, over = {}) {
  return Object.assign({
    path: targetPath,
    name: targetPath.slice(5),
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
      swap: false,
      mounted: true,
      targets: [
        target('/dev/sdb1', { mounted: true, mountpoints: ['/media/fake-usb'], mountPath: '/media/fake-usb' }),
        target('/dev/sdb2', { mounted: false })
      ]
    }]
  }
}

function statsFixture() {
  return {
    schema: 1,
    timestamp: 1000,
    cpu: { available: true, state: 'ready', usage: { available: true, value: 42, unit: '%', reason: '' }, cores: [] },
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
      profiles: { available: true, values: ['power-saver', 'balanced', 'performance'], unit: '', reason: '' }
    }
  }
}

const FAKE_DND = `#!/usr/bin/env node
'use strict'
const fs = require('fs')
const args = process.argv.slice(2)
const log = process.env.FAKE_DND_LOG
const stateFile = process.env.FAKE_DND_STATE
const fail = process.env.FAKE_DND_FAIL
fs.appendFileSync(log, JSON.stringify({ ev: 'call', argv: args, pid: process.pid, t: Date.now() }) + '\\n')
function read() { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch (_) { return { dnd: false } } }
function save(s) { fs.writeFileSync(stateFile, JSON.stringify(s)) }
if (args[0] !== 'notifications') { console.error('unknown target'); process.exit(2) }
if (args[1] === 'isDnd') { console.log(read().dnd ? 'on' : 'off'); process.exit(0) }
if (args[1] === 'setDnd' || args[1] === 'toggleDnd') {
  if (fail && fs.existsSync(fail)) { console.error('DND service denied'); process.exit(1) }
  const s = read()
  if (args[1] === 'toggleDnd') s.dnd = !s.dnd
  else {
    const v = String(args[2] || '').toLowerCase()
    s.dnd = v === 'on' || v === 'true' || v === '1' || v === 'yes'
  }
  save(s)
  console.log(s.dnd ? 'on' : 'off')
  process.exit(0)
}
console.error('unknown notifications method')
process.exit(2)
`

const FAKE_WPCTL = `#!/usr/bin/env node
'use strict'
const fs = require('fs')
const args = process.argv.slice(2)
const log = process.env.FAKE_WPCTL_LOG
const stateFile = process.env.FAKE_WPCTL_STATE
const fail = process.env.FAKE_WPCTL_FAIL
const delay = Number(process.env.FAKE_WPCTL_DELAY_MS || '0') || 0
fs.appendFileSync(log, JSON.stringify({ ev: 'call', argv: args, pid: process.pid, t: Date.now() }) + '\\n')
function read() { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch (_) { return { volume: 0.4, muted: false } } }
function save(s) { fs.writeFileSync(stateFile, JSON.stringify(s)) }
function pause(ms) { const end = Date.now() + ms; while (Date.now() < end) {} }
if (args[0] === 'get-volume') {
  const s = read()
  console.log('Volume: ' + Number(s.volume).toFixed(2) + (s.muted ? ' [MUTED]' : ''))
  process.exit(0)
}
if (args[0] === 'set-volume' || args[0] === 'set-mute') {
  if (delay > 0) pause(delay)
  if (fail && fs.existsSync(fail)) { console.error('Audio write denied'); process.exit(1) }
  const s = read()
  if (args[0] === 'set-volume') {
    const v = Number(args[2])
    if (!Number.isFinite(v)) { console.error('bad volume'); process.exit(2) }
    s.volume = Math.max(0, Math.min(1, v))
  } else {
    s.muted = String(args[2]) === '1'
  }
  save(s)
  process.exit(0)
}
console.error('unsupported wpctl call')
process.exit(2)
`

const FAKE_BRIGHTNESSCTL = `#!/usr/bin/env node
'use strict'
const fs = require('fs')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_BRIGHTNESS_LOG,
  JSON.stringify({ ev: 'call', argv: args, pid: process.pid, t: Date.now() }) + '\\n')
console.error('fake brightness has no device')
process.exit(1)
`

const FAKE_CAMERA = `#!/usr/bin/env node
'use strict'
const fs = require('fs')
fs.appendFileSync(process.env.FAKE_CAMERA_LOG,
  JSON.stringify({ ev: 'call', argv: process.argv.slice(2), pid: process.pid, t: Date.now() }) + '\\n')
process.stdout.write('')
process.exit(0)
`

const FAKE_STATS = `#!/usr/bin/env node
'use strict'
const fs = require('fs')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_STATS_LOG,
  JSON.stringify({ ev: 'call', argv: args, pid: process.pid, t: Date.now() }) + '\\n')
process.stdout.write(fs.readFileSync(process.env.FAKE_STATS_FIXTURE, 'utf8'))
process.exit(0)
`

const FAKE_DISKS = `#!/usr/bin/env node
'use strict'
const fs = require('fs')
const args = process.argv.slice(2)
const log = process.env.FAKE_DISKS_LOG
const stateFile = process.env.FAKE_DISKS_STATE
const fail = process.env.FAKE_DISKS_ACTION_FAIL
const removeMarker = process.env.FAKE_DISKS_REMOVE
function rec(ev, extra) {
  fs.appendFileSync(log, JSON.stringify(Object.assign({
    ev: ev, argv: args, pid: process.pid, t: Date.now()
  }, extra || {})) + '\\n')
}
function read() { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) }
function save(s) { fs.writeFileSync(stateFile, JSON.stringify(s)) }
if (args.includes('--action')) {
  const action = args[args.indexOf('--action') + 1]
  const device = args[args.indexOf('--device') + 1]
  rec('action', { action: action, device: device })
  if (fail && fs.existsSync(fail)) {
    process.stdout.write(JSON.stringify({ ok: false, action: action, device: device, error: 'Device is busy' }) + '\\n')
    console.error('Device is busy')
    process.exit(1)
  }
  const snap = read()
  if (action === 'mount') {
    for (const d of snap.devices) {
      if (d.path !== device && !(d.targets || []).some(t => t.path === device)) continue
      for (const t of d.targets) {
        if (t.path !== device && d.path !== device) continue
        if (t.mounted !== true && t.swap !== true) {
          t.mounted = true
          t.mountpoints = ['/media/fake-usb']
          t.mountPath = '/media/fake-usb'
        }
      }
      d.mounted = d.targets.some(t => t.mounted === true)
      d.mountpoints = d.targets.reduce((a, t) => a.concat(t.mountpoints || []), [])
      d.mountPath = d.mountpoints.length > 0 ? d.mountpoints[0] : ''
    }
  } else if (action === 'unmount') {
    for (const d of snap.devices) {
      if (d.path !== device && !(d.targets || []).some(t => t.path === device)) continue
      for (const t of d.targets) {
        if (t.path !== device && d.path !== device) continue
        if (t.mounted === true) { t.mounted = false; t.mountpoints = []; t.mountPath = '' }
      }
      d.mounted = d.targets.some(t => t.mounted === true)
      d.mountpoints = d.targets.reduce((a, t) => a.concat(t.mountpoints || []), [])
      d.mountPath = d.mountpoints.length > 0 ? d.mountpoints[0] : ''
    }
  } else if (action === 'eject') {
    snap.devices = snap.devices.filter(d => d.path !== device)
  }
  save(snap)
  process.stdout.write(JSON.stringify({ ok: true, action: action, device: device, error: '' }) + '\\n')
  process.exit(0)
}
if (args.includes('--once')) {
  rec('once')
  process.stdout.write(JSON.stringify(read()) + '\\n')
  process.exit(0)
}
if (args.includes('--watch')) {
  rec('watchStart')
  process.stdout.write(JSON.stringify(read()) + '\\n')
  let removed = false
  const finish = () => { rec('watchStop'); process.exit(0) }
  process.on('SIGTERM', finish)
  process.on('SIGINT', finish)
  setInterval(() => {
    if (removed) return
    if (removeMarker && fs.existsSync(removeMarker)) {
      removed = true
      const s = read()
      s.devices = []
      save(s)
      rec('watchRemove')
      process.stdout.write(JSON.stringify(s) + '\\n')
    }
  }, 40)
  return
}
process.exit(2)
`

const FAKE_VPN = `#!/usr/bin/env node
'use strict'
const fs = require('fs')
const args = process.argv.slice(2)
const log = process.env.FAKE_VPN_LOG
const stateFile = process.env.FAKE_VPN_STATE
const fail = process.env.FAKE_VPN_ACTION_FAIL
function rec(ev, extra) {
  fs.appendFileSync(log, JSON.stringify(Object.assign({
    ev: ev, argv: args, pid: process.pid, t: Date.now()
  }, extra || {})) + '\\n')
}
function read() { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) }
function save(s) { fs.writeFileSync(stateFile, JSON.stringify(s)) }
if (args[0] === 'status') {
  rec('status')
  process.stdout.write(JSON.stringify(read()) + '\\n')
  process.exit(0)
}
if (args[0] === 'connect' || args[0] === 'disconnect') {
  const action = args[0]
  const provider = args[1] || ''
  rec('action', { action: action, provider: provider })
  const snap = read()
  if (fail && fs.existsSync(fail)) {
    const message = 'Permission denied: polkit agent unavailable'
    process.stdout.write(JSON.stringify({
      action: action, provider: provider, ok: false, code: 'permission', error: message,
      providers: snap.providers,
      errors: [{ provider: provider, code: 'permission', message: message }]
    }) + '\\n')
    console.error(message)
    process.exit(1)
  }
  const row = snap.providers.find(p => p.id === provider)
  if (!row) {
    process.stdout.write(JSON.stringify({
      action: action, provider: provider, ok: false, code: 'unknown', error: 'Unknown VPN provider',
      providers: snap.providers, errors: snap.errors || []
    }) + '\\n')
    process.exit(1)
  }
  if (action === 'connect') {
    row.state = 'connected'
    row.server = provider === 'tailscale' ? 'fake-tailnet.ts.net' : 'fake-nordvpn.example'
  } else {
    row.state = 'disconnected'
    row.server = ''
  }
  save(snap)
  process.stdout.write(JSON.stringify({
    action: action, provider: provider, ok: true, code: '', error: '',
    providers: snap.providers, errors: snap.errors || []
  }) + '\\n')
  process.exit(0)
}
process.exit(2)
`

function setupFixture(tmp, opts) {
  const dirs = prepareConfig(tmp)
  const env = baseEnv(dirs)
  const P = {
    wpLog: path.join(dirs.logs, 'wpctl.jsonl'),
    wpState: path.join(tmp, 'wpctl-state.json'),
    wpFail: path.join(tmp, 'wpctl-fail'),
    wpDelayMs: opts.wpDelayMs === undefined ? 350 : opts.wpDelayMs,
    dndLog: path.join(dirs.logs, 'dnd.jsonl'),
    dndState: path.join(tmp, 'dnd-state.json'),
    dndFail: path.join(tmp, 'dnd-fail'),
    brightnessLog: path.join(dirs.logs, 'brightness.jsonl'),
    cameraLog: path.join(dirs.logs, 'camera.jsonl'),
    diskLog: path.join(dirs.logs, 'disks.jsonl'),
    diskState: path.join(tmp, 'disks-state.json'),
    diskRemove: path.join(tmp, 'disk-remove'),
    diskActionFail: path.join(tmp, 'disk-action-fail'),
    vpnLog: path.join(dirs.logs, 'vpn.jsonl'),
    vpnState: path.join(tmp, 'vpn-state.json'),
    vpnActionFail: path.join(tmp, 'vpn-action-fail'),
    statsLog: path.join(dirs.logs, 'stats.jsonl'),
    statsFixture: path.join(tmp, 'stats-fixture.json'),
    probeFixture: path.join(tmp, 'probe-fixture.json')
  }
  for (const key of ['wpLog', 'dndLog', 'brightnessLog', 'cameraLog', 'diskLog', 'vpnLog', 'statsLog']) {
    fs.writeFileSync(P[key], '')
  }
  fs.writeFileSync(P.wpState, JSON.stringify({ volume: 0.4, muted: false }))
  fs.writeFileSync(P.dndState, JSON.stringify({ dnd: false }))
  fs.writeFileSync(P.diskState, JSON.stringify(drivesFixture()))
  fs.writeFileSync(P.vpnState, JSON.stringify({
    providers: [
      { id: 'tailscale', name: 'Tailscale', state: 'connected', server: 'fake-tailnet.ts.net' },
      { id: 'nordvpn', name: 'NordVPN', state: 'disconnected', server: '' }
    ],
    errors: []
  }))
  fs.writeFileSync(P.statsFixture, JSON.stringify(statsFixture()))
  fs.writeFileSync(P.probeFixture, JSON.stringify({
    platform: { system: 'Linux', machine: 'aarch64' },
    tools: {
      wordink: false, 'herdr-app': false, 'snapdex-ctl': false, blip: false,
      cliphist: false, 'wl-copy': false, wpctl: true, brightnessctl: true, tailscale: false, nordvpn: false,
      dayflow: false, 'notify-send': false, 'omarchy-capture-screenrecording': false,
      'omarchy-toggle-notification-silencing': false, 'omarchy-reminder': false,
      'omarchy-shell': true
    },
    cutouts: [],
    model: '',
    power: { batteries: [], backlights: [] }
  }))

  writeExec(path.join(dirs.bin, 'omarchy-shell'), FAKE_DND)
  writeExec(path.join(dirs.bin, 'wpctl'), FAKE_WPCTL)
  writeExec(path.join(dirs.bin, 'brightnessctl'), FAKE_BRIGHTNESSCTL)
  writeExec(path.join(dirs.bin, 'omarchy-capture-webcam-list'), FAKE_CAMERA)
  writeExec(path.join(dirs.bin, 'xdg-open'), `#!/bin/sh\nexit 0\n`)
  writeExec(path.join(dirs.config, 'bin', 'island-probe'), `#!/bin/sh\ncat "$FAKE_PROBE_FIXTURE"\n`)
  writeExec(path.join(dirs.config, 'bin', 'island-disks'), FAKE_DISKS)
  writeExec(path.join(dirs.config, 'bin', 'island-vpn'), FAKE_VPN)
  writeExec(path.join(dirs.config, 'bin', 'island-system-stats'), FAKE_STATS)

  Object.assign(env, {
    FAKE_WPCTL_LOG: P.wpLog,
    FAKE_WPCTL_STATE: P.wpState,
    FAKE_WPCTL_FAIL: P.wpFail,
    FAKE_WPCTL_DELAY_MS: String(P.wpDelayMs),
    FAKE_DND_LOG: P.dndLog,
    FAKE_DND_STATE: P.dndState,
    FAKE_DND_FAIL: P.dndFail,
    FAKE_BRIGHTNESS_LOG: P.brightnessLog,
    FAKE_CAMERA_LOG: P.cameraLog,
    FAKE_DISKS_LOG: P.diskLog,
    FAKE_DISKS_STATE: P.diskState,
    FAKE_DISKS_REMOVE: P.diskRemove,
    FAKE_DISKS_ACTION_FAIL: P.diskActionFail,
    FAKE_VPN_LOG: P.vpnLog,
    FAKE_VPN_STATE: P.vpnState,
    FAKE_VPN_ACTION_FAIL: P.vpnActionFail,
    FAKE_STATS_LOG: P.statsLog,
    FAKE_STATS_FIXTURE: P.statsFixture,
    FAKE_PROBE_FIXTURE: P.probeFixture
  })

  const shellSettings = Object.assign({
    media: false,
    charging: false,
    privacy: false,
    bluetooth: false,
    alerts: false,
    calendar: false,
    reminders: false,
    messages: false,
    shelf: false,
    hud: true,
    driveActivity: true,
    vpnActivity: true
  }, opts.settings || {})
  fs.writeFileSync(path.join(dirs.home, '.config/omarchy/shell.json'), JSON.stringify({
    disabledPlugins: opts.osdDisabled ? ['omarchy.osd'] : [],
    plugins: [Object.assign({ id: 'io.github.duketopceo.island' }, shellSettings)]
  }))
  return { dirs, env, P }
}

function qmlPaths(P) {
  return {
    wpLog: P.wpLog,
    wpFail: P.wpFail,
    dndLog: P.dndLog,
    dndFail: P.dndFail,
    brightnessLog: P.brightnessLog,
    cameraLog: P.cameraLog,
    diskLog: P.diskLog,
    diskRemove: P.diskRemove,
    diskActionFail: P.diskActionFail,
    vpnLog: P.vpnLog,
    vpnActionFail: P.vpnActionFail,
    statsLog: P.statsLog
  }
}

function commonQml(P) {
  return String.raw`
  property var paths: __PATHS__
  FileView { id: wpLogView; path: root.paths.wpLog; watchChanges: true; printErrors: false; blockLoading: true; onFileChanged: reload() }
  FileView { id: dndLogView; path: root.paths.dndLog; watchChanges: true; printErrors: false; blockLoading: true; onFileChanged: reload() }
  FileView { id: brightnessLogView; path: root.paths.brightnessLog; watchChanges: true; printErrors: false; blockLoading: true; onFileChanged: reload() }
  FileView { id: cameraLogView; path: root.paths.cameraLog; watchChanges: true; printErrors: false; blockLoading: true; onFileChanged: reload() }
  FileView { id: diskLogView; path: root.paths.diskLog; watchChanges: true; printErrors: false; blockLoading: true; onFileChanged: reload() }
  FileView { id: vpnLogView; path: root.paths.vpnLog; watchChanges: true; printErrors: false; blockLoading: true; onFileChanged: reload() }
  FileView { id: statsLogView; path: root.paths.statsLog; watchChanges: true; printErrors: false; blockLoading: true; onFileChanged: reload() }
  Process { id: touchDndFail; command: ["/usr/sbin/touch", root.paths.dndFail] }
  Process { id: rmDndFail; command: ["/usr/sbin/rm", "-f", root.paths.dndFail] }
  Process { id: touchWpFail; command: ["/usr/sbin/touch", root.paths.wpFail] }
  Process { id: rmWpFail; command: ["/usr/sbin/rm", "-f", root.paths.wpFail] }
  Process { id: touchDiskFail; command: ["/usr/sbin/touch", root.paths.diskActionFail] }
  Process { id: rmDiskFail; command: ["/usr/sbin/rm", "-f", root.paths.diskActionFail] }
  Process { id: touchDiskRemove; command: ["/usr/sbin/touch", root.paths.diskRemove] }
  Process { id: touchVpnFail; command: ["/usr/sbin/touch", root.paths.vpnActionFail] }
  Process { id: rmVpnFail; command: ["/usr/sbin/rm", "-f", root.paths.vpnActionFail] }

  function probe(k, v) { console.log("PROBE:" + k + ":" + JSON.stringify(v)) }
  function finish() {
    var failed = []
    for (var i = 0; i < root.checks.length; i++) if (!root.checks[i].ok) failed.push(root.checks[i].msg)
    root.probe("RESULT", { failures: root.failures, failed: failed, passed: root.checks.length - root.failures })
    root.probe("DONE", true)
    root.stage = 999
    Qt.quit()
  }
  function check(ok, msg) {
    root.checks.push({ ok: ok === true, msg: msg })
    if (ok !== true) root.failures++
  }
  function byName(item, name) {
    if (!item) return null
    if (item.objectName === name) return item
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var found = root.byName(kids[i], name)
      if (found) return found
    }
    return null
  }
  function collectTexts(item, out) {
    if (!item || item.visible === false) return out
    if (typeof item.text === "string" && item.text.length > 0) out.push(item.text)
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) root.collectTexts(kids[i], out)
    return out
  }
  function texts(item) { return root.collectTexts(item, []) }
  function countText(item, label) {
    var list = root.texts(item)
    var n = 0
    for (var i = 0; i < list.length; i++) if (list[i] === label) n++
    return n
  }
  function hasText(item, label) { return root.texts(item).indexOf(label) >= 0 }
  function hasTextContaining(item, needle) {
    var list = root.texts(item)
    for (var i = 0; i < list.length; i++) if (list[i].indexOf(needle) >= 0) return true
    return false
  }
  function findClickable(item, label) {
    if (!item || item.visible === false) return null
    if (typeof item.text === "string" && item.text === label) {
      var node = item
      while (node) {
        if (typeof node.clicked === "function" && node.enabled !== false && node.visible !== false) return node
        node = node.parent
      }
    }
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var found = root.findClickable(kids[i], label)
      if (found) return found
    }
    return null
  }
  function clickButton(item, label) {
    var b = root.findClickable(item, label)
    root.check(b !== null, "clickable " + label + " exists")
    if (b) b.clicked()
    return b
  }
  function findCard(item) {
    if (!item) return null
    if (item.page !== undefined && item.chips !== undefined && typeof item.heightFor === "function") return item
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var found = root.findCard(kids[i])
      if (found) return found
    }
    return null
  }
  function findPage(item) {
    if (!item) return null
    if (item.section !== undefined && item.stats !== undefined && item.dndAvailable !== undefined &&
        typeof item.heightFor === "function") return item
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var found = root.findPage(kids[i])
      if (found) return found
    }
    return null
  }
  function findMirror(item) {
    if (!item) return null
    if (item.phase !== undefined && item.mirror !== undefined && item.hasCapture !== undefined) return item
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var found = root.findMirror(kids[i])
      if (found) return found
    }
    return null
  }
  function findDrag(item) {
    if (!item) return null
    if (item.objectName === "hudDragArea") return item
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var found = root.findDrag(kids[i])
      if (found) return found
    }
    return null
  }
  function logLines(view) {
    var text = ""
    try { text = String(view.text() || "") } catch (e) { text = "" }
    var out = []
    if (text === "") return out
    var parts = text.split("\n")
    for (var i = 0; i < parts.length; i++) {
      var s = parts[i].replace(/^\s+|\s+$/g, "")
      if (s === "") continue
      try { out.push(JSON.parse(s)) } catch (e) { out.push({ raw: s }) }
    }
    return out
  }
  function countEv(lines, ev) {
    var n = 0
    for (var i = 0; i < lines.length; i++) if (lines[i] && lines[i].ev === ev) n++
    return n
  }
  function countArg(lines, key, value) {
    var n = 0
    for (var i = 0; i < lines.length; i++) {
      var argv = lines[i] && lines[i].argv ? lines[i].argv : []
      if (argv.indexOf(key) >= 0 && (value === undefined || argv.indexOf(value) >= 0)) n++
    }
    return n
  }
  function activitiesWithId(id) {
    var out = []
    var list = root.island.activities || []
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id && list[i].active === true) out.push(list[i])
    }
    return out
  }
  function activitiesJson() {
    try {
      var raw = root.island.activitiesJson()
      if (typeof raw === "string") return JSON.parse(raw)
      return raw || []
    } catch (e) { return [] }
  }
  function activitiesJsonWithId(id) {
    var out = []
    var list = root.activitiesJson()
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) out.push(list[i])
    return out
  }
  function stateObj() {
    try {
      var list = JSON.parse(root.island.stateJson())
      return list.length > 0 ? list[0] : null
    } catch (e) { return null }
  }
`
}

// ---------------- Enabled U7-U11 integration scenario ----------------

function enabledQml(P) {
  return (String.raw`
import QtQuick 6.11
import Quickshell
import Quickshell.Io

Item {
  id: root
  width: 1728
  height: 1117
  property int failures: 0
  property var checks: []
  property int stage: 0
  property int wait: 0
  property int ticks: 0
  property var island: null
  property var win: null
  property var card: null
  property var page: null
  property var settingsPage: null
  property var pill: null
  property var dragArea: null
  property var mirror: null
  property var drivesAct: null
  property bool hudBase: false
  property bool fullscreenSet: false
  property int drivesEntryOnce: 0
  property int statsLeaveCount: 0
  property int vpnEntryBefore: 0
  property int vpnActionStatusBefore: 0
  property int cameraStartCount: 0
  property int wpSetCount: 0
  property int wpFailLogBase: 0
  property var fakeShell: ({ updateEntryInline: function(id, e) { return true } })

  Island {
    id: island
    shell: root.fakeShell
    manifest: ({ id: "io.github.duketopceo.island" })
  }

  Timer {
    interval: 60
    repeat: true
    running: root.stage < 999
    onTriggered: {
      root.ticks++
      root.wait++
      if (root.wait > 280) {
        root.check(false, "stage timeout " + root.stage + " wait=" + root.wait)
        root.probe("DEBUG", {
          stage: root.stage,
          hasWin: !!root.win, hasCard: !!root.card, hasPage: !!root.page,
          shellLen: root.island ? String(root.island.shellText || "").length : -1,
          entry: root.island ? root.island.entryExists : null,
          dndAvailable: root.island ? root.island.dndAvailable : null,
          dndKnown: root.island ? root.island.dndKnown : null,
          dndOn: root.island ? root.island.dndOn : null,
          dndError: root.island ? root.island.dndError : null,
          hudEffective: root.island ? root.island.hudEffective : null,
          volumeAvailable: root.island && root.island.hudSource ? root.island.hudSource.volumeAvailable : null,
          drivesLoaded: root.island && root.island.drivesSource ? root.island.drivesSource.loaded : null,
          drivesLen: root.island && root.island.drivesSource ? root.island.drivesSource.devices.length : null,
          drivesWatching: root.island && root.island.drivesSource ? root.island.drivesSource.watching : null,
          vpnLoaded: root.island && root.island.vpnSource ? root.island.vpnSource.loaded : null,
          vpnLen: root.island && root.island.vpnSource ? root.island.vpnSource.providers.length : null,
          vpnPolling: root.island && root.island.vpnSource ? root.island.vpnSource.polling : null,
          diskLog: root.logLines(diskLogView).length,
          vpnLog: root.logLines(vpnLogView).length,
          wpLog: root.logLines(wpLogView).length,
          winPage: root.win ? root.win.page : null,
          fullscreenNow: root.win ? root.win.fullscreenNow : null,
          modelFullscreen: root.win ? root.win.model.fullscreen : null,
          modelState: root.win ? root.win.model.state : null,
          cardPage: root.card ? root.card.page : null,
          cardShown: root.win ? root.win.cardShown : null,
          cardH: root.win ? root.win.cardH : null,
          settingsVisible: root.card && root.card.pageItem("settings") ? root.card.pageItem("settings").visible : null,
          selectedGroup: root.card && root.card.pageItem("settings") ? root.card.pageItem("settings").selectedGroup : null,
          settingsPage: root.settingsPage ? true : false,
          settings: root.island ? JSON.stringify(root.island.settings) : null
        })
        root.finish()
        return
      }
      try {
        root.step()
      } catch (e) {
        root.check(false, "exception stage " + root.stage + ": " + String(e))
        root.finish()
      }
    }
  }

  function step() {
    if (root.stage === 0) {
      root.island = island
      if (!island || !island.shellText || island.shellText.length === 0) return
      if (!island.entryExists) return
      if (!island.settings || island.settings.driveActivity !== true ||
          island.settings.vpnActivity !== true || island.settings.hud !== true) return
      if (!Quickshell.screens || Quickshell.screens.length === 0) return
      if (!root.win) {
        root.win = island.windowFor(Quickshell.screens[0].name)
        if (!root.win) return
      }
      if (!root.card) {
        root.card = root.findCard(root.win.contentItem)
        if (!root.card) return
      }
      if (!root.page) {
        root.page = root.findPage(root.win.contentItem)
        if (!root.page) return
      }
      if (!root.pill) {
        root.pill = root.findPill ? null : null
        var found = root.findPillItem(root.win.contentItem)
        if (found) root.pill = found
      }
      if (!island.dndAvailable || !island.dndKnown || island.dndOn !== false) return
      if (island.dndError !== "") return
      if (!island.hudEffective) return
      if (!island.hudSource.volumeAvailable) {
        if (!root.hudBase) {
          island.hudSource.ingest({ kind: "volume", value: 0.4, muted: false })
          root.hudBase = true
        }
        return
      }
      var dr = island.drivesSource
      if (!dr || !dr.loaded || dr.devices.length !== 1 || !dr.watching) return
      var vp = island.vpnSource
      if (!vp || !vp.loaded || vp.providers.length !== 2 || !vp.polling) return
      if (root.countEv(root.logLines(diskLogView), "watchStart") < 1) return
      if (root.countEv(root.logLines(vpnLogView), "status") < 1) return
      if (root.logLines(wpLogView).length !== 0) return

      root.check(island.pageAvail.system === true, "pageAvail system true")
      root.check(island.pageLive.system === false, "pageLive system false while closed")
      root.check(island.systemViewLive === false, "systemViewLive false at rest")
      var st = root.stateObj()
      root.check(st !== null, "stateJson readable")
      if (st) {
        root.check(st.system.available === true && st.system.live === false, "state system available/live")
        root.check(st.system.section === "controls", "state system section controls")
        root.check(st.system.drivesEnabled === true && st.system.drivesActive === true &&
          st.system.drivesWatching === true, "state global drives watcher on")
        root.check(st.system.vpnEnabled === true && st.system.vpnActive === true &&
          st.system.vpnPolling === true, "state global vpn poller on")
        root.check(st.dnd.available === true && st.dnd.known === true && st.dnd.on === false,
          "state dnd reconciled off")
      }
      root.check(root.countEv(root.logLines(diskLogView), "watchStart") === 1,
        "one global drives watcher started with Island")
      root.check(root.countEv(root.logLines(diskLogView), "once") === 0,
        "no --once before System drives entry while enabled")
      root.check(root.countEv(root.logLines(vpnLogView), "status") >= 1,
        "global vpn status read at startup")
      root.check(root.logLines(cameraLogView).length === 0, "no camera command at load")
      root.check(root.logLines(statsLogView).length === 0, "no stats command at load")
      root.check(root.logLines(brightnessLogView).length === 0, "no brightness command")
      root.check(root.activitiesWithId("focus").length === 0, "no Focus activity while DND off")
      root.check(root.activitiesWithId("drives").length === 1, "one persistent drives activity present")
      root.check(root.activitiesJsonWithId("focus").length === 0, "activitiesJson no Focus when off")
      root.check(root.activitiesJsonWithId("drives").length === 1, "activitiesJson one drives activity")
      root.win.summon("settings")
      root.stage = 1
      root.wait = 0
      return
    }

    if (root.stage === 1) {
      if (!(root.win.cardShown && root.win.page === "settings" && root.card.page === "settings")) return
      var sp = root.card.pageItem("settings")
      if (!sp || sp.visible !== true) return
      if (root.wait < 3) return
      root.settingsPage = sp
      root.check(sp.selectedGroup === "activities", "settings opens on activities")
      root.clickButton(sp, "System")
      root.stage = 2
      root.wait = 0
      return
    }

    if (root.stage === 2) {
      var sp2 = root.settingsPage
      if (!sp2 || sp2.selectedGroup !== "system") return
      var labels = ["Volume HUD", "Charging", "Privacy dots", "Bluetooth",
        "Drive activity", "VPN activity", "System Controls"]
      for (var li = 0; li < labels.length; li++) {
        root.check(root.countText(sp2, labels[li]) === 1,
          "Settings System label once: " + labels[li] + " got " + root.countText(sp2, labels[li]))
      }
      root.check(root.findClickable(sp2, "System Controls") !== null, "System Controls button present")
      root.clickButton(sp2, "System Controls")
      root.stage = 3
      root.wait = 0
      return
    }

    if (root.stage === 3) {
      if (!(root.win.cardShown && root.win.page === "system" && root.card.page === "system")) return
      if (root.island.systemViewLive !== true || root.island.systemSection !== "controls") return
      var pg = root.page
      if (!(pg && pg.active === true && pg.visible === true && pg.live === true)) return
      if (!(root.win.cardH === 420 && pg.height === 340 && pg.implicitHeight === 340)) return
      root.check(root.card.systemReturnPage === "settings", "System opened from Settings records return page")
      root.check(root.card.heightFor("system") === 420, "Card heightFor system 420")
      root.check(root.card.heightFor("calendar") === 344 && root.card.heightFor("reminders") === 344,
        "calendar/reminders heights unchanged")
      root.check(pg.heightFor(0) === 340 && pg.heightFor(5) === 340, "SystemPage heightFor 340")
      root.check(pg.fullscreen === false && root.card.fullscreen === false, "System fullscreen false at rest")
      root.check(pg.sharedHud === root.island.hudSource, "System uses shared HUD source")
      root.check(pg.sharedDrives === root.island.drivesSource, "System uses shared drives source")
      root.check(pg.sharedVpn === root.island.vpnSource, "System uses shared VPN source")
      root.check(pg.hud === root.island.hudSource && pg.drives === root.island.drivesSource &&
        pg.vpn === root.island.vpnSource, "System public handles are shared sources")
      root.check(root.card.pageItem("system") === pg, "Card hosts SystemPage")
      root.check(root.card.pageItem("calendar") !== null && root.card.pageItem("reminders") !== null,
        "calendar and reminders remain hosted")
      root.check(pg.dndAvailable === true && pg.dndActive === false, "System DND state bound")
      root.check(root.hasText(pg, "Do Not Disturb") && root.hasText(pg, "Focus is off"),
        "Controls shows DND off")
      root.check(root.findClickable(pg, "Off") !== null, "DND Off button present")
      root.check(root.hasText(pg, "Sound & Display") && root.hasText(pg, "Volume") &&
        root.hasText(pg, "Mute") && root.hasText(pg, "40%"), "Controls shows real volume baseline")
      root.check(root.hasText(pg, "Brightness") === false, "Brightness hidden without backlight")
      root.check(root.hasTextContaining(pg, "HUD controls unavailable") === false, "HUD capable controls shown")
      root.check(root.findMirror(root.win.contentItem) === null, "MirrorPage not loaded at System entry")
      root.check(root.logLines(cameraLogView).length === 0, "camera untouched before explicit Camera entry")
      root.check(root.logLines(statsLogView).length === 0, "stats helper idle before Stats entry")
      var st3 = root.stateObj()
      root.check(st3 && st3.system.live === true && st3.system.section === "controls",
        "state system live controls section")
      root.check(st3 && st3.system.drivesWatching === true && st3.system.vpnPolling === true,
        "shared watchers live while System open")
      root.win.fullscreenNow = true
      root.stage = 4
      root.wait = 0
      return
    }

    if (root.stage === 4) {
      if (!(root.page.fullscreen === true && root.card.fullscreen === true)) return
      root.check(root.page.fullscreen === true && root.card.fullscreen === true,
        "fullscreen binding reaches Card and SystemPage")
      root.win.fullscreenNow = false
      root.stage = 5
      root.wait = 0
      return
    }

    if (root.stage === 5) {
      if (!(root.page.fullscreen === false && root.card.fullscreen === false)) return
      root.check(root.page.fullscreen === false, "fullscreen cleared on SystemPage")
      root.check(root.card.systemReturnPage === "settings", "return page retained")
      touchDndFail.running = true
      root.stage = 6
      root.wait = 0
      return
    }

    if (root.stage === 6) {
      if (touchDndFail.running) return
      if (root.wait < 3) return
      root.clickButton(root.page, "Off")
      root.stage = 7
      root.wait = 0
      return
    }

    if (root.stage === 7) {
      if (root.island.dndError.indexOf("DND service denied") < 0) return
      if (root.island.dndOn !== false || root.island.dndError === "" ) return
      if (root.wait < 4) return
      root.check(root.island.dndOn === false, "failed DND write keeps DND off")
      root.check(root.island.dndKnown === true && root.island.dndAvailable === true,
        "DND stays reconciled and available after write failure")
      root.check(root.hasTextContaining(root.page, "DND service denied"), "DND failure error visible")
      root.check(root.hasText(root.page, "Focus is off"), "Focus status stays off after failure")
      root.check(root.activitiesWithId("focus").length === 0, "no Focus activity when DND write failed")
      root.check(root.activitiesJsonWithId("focus").length === 0, "activitiesJson no Focus after failure")
      root.check(root.findClickable(root.page, "Off") !== null, "DND Off button still shown")
      var dndLines7 = root.logLines(dndLogView)
      root.check(root.countArg(dndLines7, "setDnd", "on") === 1, "one failed setDnd on attempted")
      root.check(root.countArg(dndLines7, "isDnd") >= 2, "DND state re-read after failed write")
      var st7 = root.stateObj()
      root.check(st7 && st7.dnd.on === false && st7.dnd.error.indexOf("DND service denied") >= 0,
        "stateJson reports DND write error and actual off")
      rmDndFail.running = true
      root.stage = 8
      root.wait = 0
      return
    }

    if (root.stage === 8) {
      if (rmDndFail.running) return
      if (root.wait < 2) return
      root.clickButton(root.page, "Off")
      root.stage = 9
      root.wait = 0
      return
    }

    if (root.stage === 9) {
      if (!(root.island.dndOn === true && root.island.dndError === "")) return
      if (root.activitiesWithId("focus").length < 1) return
      if (root.page.dndActive !== true) return
      var focus = root.activitiesWithId("focus")
      root.check(focus.length === 1, "exactly one Focus activity while DND on")
      root.check(focus[0].id === "focus" && focus[0].active === true && focus[0].action === "focus",
        "Focus activity shape and action")
      root.check(root.activitiesJsonWithId("focus").length === 1, "activitiesJson exactly one Focus")
      root.check(root.island.focusActivity.active === true && root.island.focusActivity.id === "focus",
        "Island.focusActivity is the persistent one")
      root.check(root.hasText(root.page, "Focus is on"), "Controls shows Focus is on")
      root.check(root.hasText(root.page, "On"), "DND button reads On")
      var dndLines9 = root.logLines(dndLogView)
      root.check(root.countArg(dndLines9, "setDnd", "on") === 2, "successful setDnd on attempted once")
      root.check(root.countArg(dndLines9, "isDnd") >= 3, "DND readback after successful write")
      root.win.closeByIpc()
      root.stage = 10
      root.wait = 0
      return
    }

    if (root.stage === 10) {
      if (root.win.cardShown) return
      if (!(root.island.systemViewLive === false && root.island.pageLive.system === false)) return
      root.check(root.activitiesWithId("focus").length === 1, "Focus persists while card closed")
      root.check(root.activitiesJsonWithId("focus").length === 1, "activitiesJson Focus persists closed")
      var st10 = root.stateObj()
      root.check(st10 && st10.system.live === false && st10.dnd.on === true, "closed state keeps DND/Focus")
      root.win.clickOpening(root.island.focusActivity)
      root.stage = 11
      root.wait = 0
      return
    }

    if (root.stage === 11) {
      if (!(root.win.cardShown && root.win.page === "system" && root.card.page === "system")) return
      if (!(root.page.live === true && root.page.section === "controls")) return
      if (root.page.focusConfirmActive !== true) return
      root.check(root.page.focusConfirmActive === true, "Focus click seeks confirmation")
      root.check(root.hasText(root.page, "Turn off Focus?"), "Focus confirmation prompt visible")
      root.check(root.findClickable(root.page, "Keep") !== null &&
        root.findClickable(root.page, "Turn off") !== null, "Focus confirm Keep/Turn off buttons")
      root.check(root.hasText(root.page, "On") === false || root.findClickable(root.page, "On") === null,
        "DND toggle hidden while confirm is open")
      root.check(root.countArg(root.logLines(dndLogView), "setDnd", "off") === 0,
        "no DND off write before confirmation")
      root.check(root.activitiesWithId("focus").length === 1, "Focus remains active before confirm")
      root.clickButton(root.page, "Keep")
      root.stage = 12
      root.wait = 0
      return
    }

    if (root.stage === 12) {
      if (root.page.focusConfirmActive !== false) return
      if (root.wait < 3) return
      root.check(root.island.dndOn === true && root.island.dndError === "",
        "Keep leaves DND on without write")
      root.check(root.countArg(root.logLines(dndLogView), "setDnd", "off") === 0,
        "Keep issued no DND off command")
      root.check(root.activitiesWithId("focus").length === 1, "Keep leaves Focus activity")
      root.check(root.hasText(root.page, "Focus is off") === false, "Keep does not show off")
      root.win.closeByIpc()
      root.stage = 13
      root.wait = 0
      return
    }

    if (root.stage === 13) {
      if (root.win.cardShown) return
      if (!(root.island.systemViewLive === false)) return
      root.check(root.activitiesWithId("focus").length === 1, "Focus survives second close")
      root.win.clickOpening(root.island.focusActivity)
      root.stage = 14
      root.wait = 0
      return
    }

    if (root.stage === 14) {
      if (!(root.win.cardShown && root.win.page === "system" && root.page.live === true)) return
      if (root.page.focusConfirmActive !== true) return
      root.clickButton(root.page, "Turn off")
      root.stage = 15
      root.wait = 0
      return
    }

    if (root.stage === 15) {
      if (!(root.island.dndOn === false && root.island.dndError === "")) return
      if (root.activitiesWithId("focus").length !== 0) return
      if (root.wait < 4) return
      root.check(root.island.dndOn === false, "confirmed Focus off writes DND off and reads back off")
      root.check(root.island.focusActivity.active === false, "Focus activity deactivates after DND off")
      root.check(root.activitiesWithId("focus").length === 0, "no Focus activity after DND off")
      root.check(root.activitiesJsonWithId("focus").length === 0, "activitiesJson removes Focus after off")
      root.check(root.page.focusConfirmActive === false, "focus confirm closes after off")
      root.check(root.hasText(root.page, "Focus is off"), "Controls shows Focus off after confirmation")
      root.check(root.findClickable(root.page, "Off") !== null, "DND button returns to Off")
      var dndLines15 = root.logLines(dndLogView)
      root.check(root.countArg(dndLines15, "setDnd", "off") === 1, "one confirmed setDnd off command")
      root.check(root.countArg(dndLines15, "isDnd") >= 4, "DND readback after setDnd off")
      var st15 = root.stateObj()
      root.check(st15 && st15.dnd.on === false && st15.dnd.error === "", "state DND off clean")
      root.win.closeByIpc()
      root.stage = 16
      root.wait = 0
      return
    }

    if (root.stage === 16) {
      if (root.win.cardShown) return
      root.check(root.island.systemViewLive === false, "System not live after close")
      var drivesList = root.activitiesWithId("drives")
      root.check(drivesList.length === 1, "drives activity still persistent while closed")
      if (drivesList.length !== 1) { root.finish(); return }
      root.drivesAct = drivesList[0]
      root.check(root.win.activityTarget(root.drivesAct) === "system", "drives activity target system")
      var intent = root.win.systemIntent(root.drivesAct)
      root.check(intent !== null && intent.section === "drives" && intent.focusConfirm === false,
        "drives activity intent section drives")
      root.win.clickOpening(root.drivesAct)
      root.stage = 17
      root.wait = 0
      return
    }

    if (root.stage === 17) {
      if (!(root.win.cardShown && root.win.page === "system" && root.card.page === "system")) return
      if (!(root.page.live === true && root.page.section === "drives")) return
      if (root.island.systemViewLive !== true || root.island.systemSection !== "drives") return
      if (!(root.island.drivesSource.loaded && root.island.drivesSource.devices.length === 1)) return
      if (root.wait < 4) return
      root.check(root.page.section === "drives", "drives activity opens System drives section")
      root.check(root.page.drives === root.island.drivesSource, "drives section uses global source")
      root.check(root.island.drivesSource.watching === true, "global watcher remains running")
      root.check(root.countEv(root.logLines(diskLogView), "watchStart") === 1,
        "no second watcher on drives entry")
      root.drivesEntryOnce = root.countEv(root.logLines(diskLogView), "once")
      root.check(root.drivesEntryOnce >= 1, "enabled section entry refreshes with --once")
      root.check(root.hasText(root.page, "USB STICK"), "drives section renders real device label")
      root.check(root.findClickable(root.page, "Mount") !== null &&
        root.findClickable(root.page, "Unmount") !== null &&
        root.findClickable(root.page, "Eject") !== null, "drive row actions present")
      root.check(root.hasText(root.page, "No removable drives") === false, "drive present not empty")
      var st17 = root.stateObj()
      root.check(st17 && st17.system.section === "drives" && st17.system.drivesWatching === true,
        "state records drives section and watching")
      touchDiskFail.running = true
      root.stage = 18
      root.wait = 0
      return
    }

    if (root.stage === 18) {
      if (touchDiskFail.running) return
      if (root.wait < 2) return
      root.clickButton(root.page, "Unmount")
      root.stage = 19
      root.wait = 0
      return
    }

    if (root.stage === 19) {
      if (root.island.drivesSource.actionError !== "Device is busy") return
      if (root.island.drivesSource.busyPath !== "") return
      if (root.wait < 3) return
      root.check(root.island.drivesSource.actionError === "Device is busy",
        "drive action error preserved from helper")
      root.check(root.hasTextContaining(root.page, "Device is busy"), "drive action error visible")
      root.check(root.island.drivesSource.devices.length === 1, "failed action keeps device snapshot")
      root.check(root.activitiesWithId("drives").length === 1, "drives activity survives failed action")
      rmDiskFail.running = true
      root.stage = 20
      root.wait = 0
      return
    }

    if (root.stage === 20) {
      if (rmDiskFail.running) return
      if (root.wait < 2) return
      root.clickButton(root.page, "Mount")
      root.stage = 21
      root.wait = 0
      return
    }

    if (root.stage === 21) {
      var drv = root.island.drivesSource
      if (drv.busyPath !== "" || drv.actionError !== "") return
      if (!drv.loaded || drv.devices.length !== 1) return
      var d21 = drv.devices[0]
      if (!Array.isArray(d21.targets) || d21.targets.length !== 2) return
      if (d21.targets[0].mounted !== true || d21.targets[1].mounted !== true) return
      if (root.page.mountAvailable(d21) !== false) return
      if (root.wait < 5) return
      root.check(root.countArg(root.logLines(diskLogView), "--action", "mount") === 1,
        "mount action routed through real helper")
      root.check(root.countArg(root.logLines(diskLogView), "--action", "unmount") === 1,
        "failed unmount action routed through real helper")
      root.check(root.hasText(root.page, "Mount") === false, "Mount button gone after mount")
      root.check(root.findClickable(root.page, "Unmount") !== null, "Unmount button present after mount")
      root.check(drv.actionError === "", "action error clears after successful refresh")
      root.check(root.activitiesWithId("drives").length === 1, "drives activity still one after mount")
      touchDiskRemove.running = true
      root.stage = 22
      root.wait = 0
      return
    }

    if (root.stage === 22) {
      if (touchDiskRemove.running) return
      if (root.island.drivesSource.devices.length !== 0) return
      if (root.wait < 5) return
      root.check(root.countEv(root.logLines(diskLogView), "watchRemove") >= 1,
        "watcher emitted removal snapshot")
      root.check(root.island.drivesSource.devices.length === 0, "removed drive absent from source")
      root.check(root.activitiesWithId("drives").length === 0, "removed drive removes activity")
      root.check(root.activitiesJsonWithId("drives").length === 0, "activitiesJson drops drives activity")
      root.check(root.hasText(root.page, "No removable drives"), "drives empty state visible")
      root.check(root.island.drivesSource.watching === true, "watcher continues after removal")
      var vpnBefore = root.countEv(root.logLines(vpnLogView), "status")
      root.vpnEntryBefore = vpnBefore
      root.clickButton(root.page, "VPN")
      root.stage = 23
      root.wait = 0
      return
    }

    if (root.stage === 23) {
      if (!(root.page.live === true && root.page.section === "vpn")) return
      if (root.island.systemSection !== "vpn") return
      var vpnNow = root.countEv(root.logLines(vpnLogView), "status")
      if (vpnNow <= root.vpnEntryBefore) return
      if (!(root.island.vpnSource.loaded && root.island.vpnSource.providers.length === 2)) return
      if (root.wait < 4) return
      root.check(vpnNow > root.vpnEntryBefore, "VPN section entry refreshes shared enabled source")
      root.check(root.page.vpn === root.island.vpnSource, "VPN section uses global source")
      root.check(root.island.vpnSource.polling === true, "enabled VPN poller stays active")
      root.check(root.hasText(root.page, "Tailscale") && root.hasText(root.page, "NordVPN"),
        "VPN renders real providers")
      root.check(root.hasText(root.page, "Refresh") === true, "VPN Refresh control present")
      root.check(root.hasTextContaining(root.page, "Automatic VPN checks are off") === false,
        "enabled VPN section has no disabled notice")
      var vpnTexts = root.texts(root.page)
      var forbidden = ["sudo", "auth", "exit node", "account", "login"]
      for (var fi = 0; fi < forbidden.length; fi++) {
        var hit = false
        for (var ti = 0; ti < vpnTexts.length; ti++) {
          if (vpnTexts[ti].toLowerCase().indexOf(forbidden[fi]) >= 0) hit = true
        }
        root.check(hit === false, "VPN UI excludes " + forbidden[fi])
      }
      root.check(root.island.vpnSource.providers[0].state === "connected" &&
        root.island.vpnSource.providers[1].state === "disconnected", "VPN initial states parsed")
      touchVpnFail.running = true
      root.stage = 24
      root.wait = 0
      return
    }

    if (root.stage === 24) {
      if (touchVpnFail.running) return
      if (root.wait < 2) return
      root.clickButton(root.page, "Connect")
      root.stage = 25
      root.wait = 0
      return
    }

    if (root.stage === 25) {
      var vpErr = root.island.vpnSource.actionError
      if (vpErr.indexOf("Permission denied") < 0) return
      if (root.island.vpnSource.busyProvider !== "") return
      if (root.wait < 4) return
      root.check(root.island.vpnSource.actionError.indexOf("Permission denied") >= 0,
        "VPN action failure preserves helper error")
      root.check(root.hasTextContaining(root.page, "Permission denied"), "VPN action error visible")
      root.check(root.island.vpnSource.providers[1].state === "disconnected",
        "failed VPN action leaves state unchanged")
      root.check(root.countArg(root.logLines(vpnLogView), "connect") === 1,
        "failed connect invoked helper once")
      root.check(root.countArg(root.logLines(vpnLogView), "isDnd") === 0, "no DND in VPN path")
      rmVpnFail.running = true
      root.stage = 26
      root.wait = 0
      return
    }

    if (root.stage === 26) {
      if (rmVpnFail.running) return
      if (root.wait < 2) return
      root.vpnActionStatusBefore = root.countEv(root.logLines(vpnLogView), "status")
      root.clickButton(root.page, "Connect")
      root.stage = 27
      root.wait = 0
      return
    }

    if (root.stage === 27) {
      var vp = root.island.vpnSource
      if (vp.busyProvider !== "" || vp.actionError !== "") return
      if (vp.providers.length !== 2 || vp.providers[1].state !== "connected") return
      var statusAfter = root.countEv(root.logLines(vpnLogView), "status")
      if (statusAfter <= root.vpnActionStatusBefore) return
      if (root.wait < 4) return
      root.check(statusAfter > root.vpnActionStatusBefore, "VPN action re-reads status")
      root.check(vp.actionError === "", "VPN action error clears after success")
      root.check(vp.providers[1].state === "connected", "VPN connect updates provider after re-read")
      root.check(root.countArg(root.logLines(vpnLogView), "connect") === 2,
        "VPN action invoked helper on success attempt")
      root.check(root.hasText(root.page, "Disconnect") === true, "connected provider offers Disconnect")
      root.check(root.island.vpnSource.polling === true, "VPN poller active while section live")
      var vpnStatusBeforeLeave = statusAfter
      root.clickButton(root.page, "Controls")
      root.stage = 28
      root.wait = 0
      return
    }

    if (root.stage === 28) {
      if (!(root.page.live === true && root.page.section === "controls")) return
      if (root.island.vpnSource.active !== true || root.island.vpnSource.polling !== true) return
      if (root.wait < 4) return
      root.check(root.island.vpnSource.active === true && root.island.vpnSource.polling === true,
        "enabled VPN poller stays active after leaving section")
      root.check(root.island.vpnSource.providers.length === 2,
        "enabled VPN source retains providers after leaving section")
      root.check(root.countEv(root.logLines(vpnLogView), "status") === root.vpnActionStatusBefore + 1,
        "no extra poll commands after leaving VPN before interval")
      root.check(root.page.stats.active === false, "stats inactive while on controls")
      root.page.statsInterval = 80
      root.clickButton(root.page, "Stats")
      root.stage = 29
      root.wait = 0
      return
    }

    if (root.stage === 29) {
      if (!(root.page.live === true && root.page.section === "stats")) return
      if (root.page.stats.active !== true) return
      if (!root.page.stats.snapshot) return
      var stLines = root.logLines(statsLogView)
      if (root.countEv(stLines, "call") < 2) return
      if (root.wait < 3) return
      root.check(root.page.stats.active === true, "stats source active on Stats section")
      root.check(root.page.stats.cpuUsage && root.page.stats.cpuUsage.value === 42,
        "stats snapshot parsed from helper")
      root.check(root.countArg(stLines, "--reset") >= 1, "first stats run resets CPU baseline")
      root.check(stLines.length > 0 && stLines[0].argv.indexOf("--reset") >= 0,
        "first stats helper invocation includes --reset")
      root.check(root.hasText(root.page, "42%") && root.hasText(root.page, "50%"),
        "Stats renders real CPU and memory values")
      root.check(root.hasText(root.page, "Balanced") || root.hasText(root.page, "balanced"),
        "Stats renders power profile")
      root.clickButton(root.page, "Controls")
      root.stage = 30
      root.wait = 0
      return
    }

    if (root.stage === 30) {
      if (!(root.page.live === true && root.page.section === "controls")) return
      if (root.page.stats.active !== false || root.page.stats.snapshot !== null) return
      root.check(root.page.stats.active === false, "leaving Stats deactivates helper source")
      root.check(root.page.stats.snapshot === null && root.page.stats.error === "",
        "leaving Stats clears snapshot and error")
      root.statsLeaveCount = root.countEv(root.logLines(statsLogView), "call")
      root.wait = 0
      root.ticks = 0
      root.stage = 31
      return
    }

    if (root.stage === 31) {
      if (root.wait < 6) return
      root.check(root.countEv(root.logLines(statsLogView), "call") === root.statsLeaveCount,
        "stats helper stops firing after leaving section")
      root.clickButton(root.page, "Stats")
      root.stage = 32
      root.wait = 0
      return
    }

    if (root.stage === 32) {
      if (!(root.page.live === true && root.page.section === "stats")) return
      if (root.page.stats.active !== true || !root.page.stats.snapshot) return
      var after = root.countEv(root.logLines(statsLogView), "call")
      if (after <= root.statsLeaveCount) return
      if (root.wait < 3) return
      var lines32 = root.logLines(statsLogView)
      var firstReentry = lines32[root.statsLeaveCount]
      root.check(firstReentry && firstReentry.argv.indexOf("--reset") >= 0,
        "stats re-entry sends fresh --reset baseline")
      root.check(after > root.statsLeaveCount, "stats restarts after re-entry")
      root.clickButton(root.page, "Controls")
      root.stage = 33
      root.wait = 0
      return
    }

    if (root.stage === 33) {
      if (!(root.page.live === true && root.page.section === "controls")) return
      if (root.page.stats.active !== false) return
      if (root.wait < 3) return
      root.check(root.page.stats.active === false, "stats inactive again before camera")
      root.check(root.logLines(cameraLogView).length === 0, "camera still untouched before Camera entry")
      root.check(root.findMirror(root.win.contentItem) === null, "no MirrorPage before Camera entry")
      root.clickButton(root.page, "Camera")
      root.stage = 34
      root.wait = 0
      return
    }

    if (root.stage === 34) {
      if (!(root.page.live === true && root.page.section === "camera")) return
      var m = root.findMirror(root.win.contentItem)
      if (!m) return
      root.mirror = m
      if (m.phase !== "unavailable") return
      if (root.logLines(cameraLogView).length < 1) return
      if (root.wait < 3) return
      root.cameraStartCount = root.logLines(cameraLogView).length
      root.check(root.cameraStartCount === 1, "camera list invoked once on explicit entry")
      root.check(m.active === true && m.visible === true, "MirrorPage active and visible")
      root.check(m.island === root.island, "MirrorPage island bound")
      root.check(m.fullscreen === false, "MirrorPage fullscreen bound false")
      root.check(m.hasCapture === false, "no capture session without camera device")
      root.check(m.phase === "unavailable" && m.title === "Camera unavailable",
        "camera empty list shows unavailable state")
      root.check(root.hasTextContaining(m, "No camera is available"), "camera unavailable hint visible")
      root.clickButton(m, "Back")
      root.stage = 35
      root.wait = 0
      return
    }

    if (root.stage === 35) {
      if (!(root.page.live === true && root.page.section === "controls")) return
      if (root.findMirror(root.win.contentItem) !== null) return
      if (root.wait < 4) return
      root.check(root.win.cardShown === true && root.win.page === "system" && root.card.page === "system",
        "Camera Back stays on System page")
      root.check(root.page.section === "controls", "Camera Back returns to previous section")
      root.check(root.findMirror(root.win.contentItem) === null, "MirrorPage released on Back")
      root.check(root.logLines(cameraLogView).length === root.cameraStartCount,
        "camera command not repeated on release")
      root.clickButton(root.page, "Camera")
      root.stage = 36
      root.wait = 0
      return
    }

    if (root.stage === 36) {
      if (!(root.page.live === true && root.page.section === "camera")) return
      var m36 = root.findMirror(root.win.contentItem)
      if (!m36) return
      if (m36.phase !== "unavailable") return
      root.check(root.logLines(cameraLogView).length === root.cameraStartCount + 1,
        "camera list runs again on explicit reopen")
      root.win.fullscreenNow = true
      root.stage = 37
      root.wait = 0
      return
    }

    if (root.stage === 37) {
      if (!(root.win.fullscreenNow === true && root.page.fullscreen === true && root.card.fullscreen === true)) return
      if (root.findMirror(root.win.contentItem) !== null) return
      if (root.wait < 3) return
      root.check(root.page.section === "controls", "fullscreen release returns System to Controls")
      root.check(root.findMirror(root.win.contentItem) === null,
        "fullscreen releases the active MirrorPage")
      root.check(root.logLines(cameraLogView).length === root.cameraStartCount + 1,
        "no camera command while fullscreen holds release")
      root.check(root.page.fullscreen === true && root.card.fullscreen === true,
        "fullscreen reaches SystemPage and Card while camera active")
      root.win.fullscreenNow = false
      root.stage = 371
      root.wait = 0
      return
    }

    if (root.stage === 371) {
      if (!(root.page.live === true && root.page.section === "controls" && root.page.fullscreen === false)) return
      if (root.card.fullscreen !== false) return
      if (root.wait < 2) return
      root.check(root.findMirror(root.win.contentItem) === null,
        "leaving fullscreen does not restart the released camera")
      root.check(root.logLines(cameraLogView).length === root.cameraStartCount + 1,
        "no camera command after fullscreen clears")
      root.clickButton(root.page, "Camera")
      root.stage = 372
      root.wait = 0
      return
    }

    if (root.stage === 372) {
      if (!(root.page.live === true && root.page.section === "camera")) return
      var m372 = root.findMirror(root.win.contentItem)
      if (!m372 || m372.phase !== "unavailable") return
      if (root.logLines(cameraLogView).length !== root.cameraStartCount + 2) return
      if (root.wait < 2) return
      root.check(m372.fullscreen === false && root.page.fullscreen === false && root.card.fullscreen === false,
        "explicit reopen after fullscreen has fullscreen binding false")
      root.check(root.logLines(cameraLogView).length === root.cameraStartCount + 2,
        "camera re-enumerates once on explicit reopen after fullscreen")
      root.win.closeByIpc()
      root.stage = 38
      root.wait = 0
      return
    }

    if (root.stage === 38) {
      if (root.win.cardShown) return
      if (root.island.systemViewLive !== false) return
      if (root.page.fullscreen !== false) return
      if (root.wait < 4) return
      root.check(root.page.active === false && root.page.live === false,
        "card close deactivates SystemPage")
      root.check(root.page.fullscreen === false && root.card.fullscreen === false,
        "card close clears fullscreen binding")
      root.check(root.findMirror(root.win.contentItem) === null, "no MirrorPage after card close")
      root.check(root.logLines(cameraLogView).length === root.cameraStartCount + 2,
        "camera untouched on card close")
      var pillItem = root.findPillItem(root.win.contentItem)
      if (!pillItem) return
      root.pill = pillItem
      root.check(root.pill.hud === root.island.hudSource, "Pill HUD bound to shared HUD source")
      root.check(root.pill.hudTop === false, "Pill HUD idle before flash")
      root.check(root.pill.hudUsable === false, "Pill HUD controls unusable while hidden")
      root.check(root.pill.hudBrightnessUsable === false, "Pill brightness unusable without backlight")
      root.check(root.logLines(brightnessLogView).length === 0, "no brightness helper invocation")
      root.island.hudSource.ingest({ kind: "volume", value: 0.2, muted: false })
      root.stage = 39
      root.wait = 0
      return
    }

    if (root.stage === 39) {
      var p39 = root.pill
      if (!(p39 && p39.hudTop === true)) return
      if (p39.hudKind !== "volume") return
      var drag = root.findDrag(p39)
      if (!drag) return
      root.dragArea = drag
      root.check(p39.hudTop === true && p39.aid === "hud", "Pill HUD becomes top on volume change")
      root.check(p39.hudVolumeUsable === true && p39.hudUsable === true,
        "Pill HUD volume drag usable")
      root.check(p39.hudError === "", "Pill HUD no error before writes")
      root.check(p39.topActivity.card === "Volume 20%" || p39.topActivity.text === "20%",
        "Pill HUD shows new actual level")
      root.check(drag.enabled === true, "HUD drag area enabled")
      root.check(typeof drag.requestAt === "function" && drag.objectName === "hudDragArea",
        "HUD drag area exposes requestAt")
      root.check(drag.focus === true, "HUD drag area keyboard focusable")
      var bar39 = root.byName(p39, "hudBarArea")
      root.check(p39.dropHeight === 24 && p39.height === p39.bandHeight + 24,
        "Pill HUD drops below the notch")
      root.check(bar39 && bar39.visible === true && bar39.y >= p39.bandHeight,
        "Pill HUD bar sits in the drop row")
      root.check(root.island.hudSource.controls.volume.actual.pct === 20,
        "HUD source actual remains 20 baseline before drag")
      drag.requestAt(p39.hudBarW * 0.5)
      drag.requestAt(p39.hudBarW * 0.7)
      root.stage = 40
      root.wait = 0
      return
    }

    if (root.stage === 40) {
      var hud = root.island.hudSource
      if (hud.volumeBusy !== true) return
      if (!hud.controls.volume.inflight || hud.controls.volume.inflight.pct !== 70) return
      root.check(hud.controls.volume.desired && hud.controls.volume.desired.pct === 70,
        "rapid drag merges to latest target 70")
      root.check(hud.controls.volume.actual.pct === 20, "actual stays previous while pending")
      root.check(root.pill.topActivity.card === "Volume 20%",
        "local echo suppressed while write pending")
      hud.ingest({ kind: "volume", value: 0.2, muted: false })
      root.check(hud.controls.volume.actual.pct === 20 && hud.volumeBusy === true,
        "stale echo inside pending window rejected")
      root.stage = 41
      root.wait = 0
      return
    }

    if (root.stage === 41) {
      var hud41 = root.island.hudSource
      if (hud41.volumeBusy !== false) return
      if (!hud41.controls.volume.actual || hud41.controls.volume.actual.pct !== 70) return
      if (root.pill.topActivity.card !== "Volume 70%") return
      var wl = root.logLines(wpLogView)
      var sets = []
      for (var i = 0; i < wl.length; i++) if (wl[i].argv && wl[i].argv[0] === "set-volume") sets.push(wl[i])
      root.check(sets.length === 1, "rapid drag issues one wpctl set-volume")
      root.check(sets.length === 1 && sets[0].argv[2] === "0.70", "single write uses merged target 0.70")
      root.check(root.countArg(wl, "get-volume") >= 1, "HUD re-reads actual volume after write")
      root.check(hud41.volumeError === "", "HUD no error after successful readback")
      root.check(root.pill.hudError === "", "Pill HUD error clear after success")
      root.wpSetCount = sets.length
      root.wpFailLogBase = wl.length
      touchWpFail.running = true
      root.stage = 42
      root.wait = 0
      return
    }

    if (root.stage === 42) {
      if (touchWpFail.running) return
      if (root.wait < 2) return
      root.check(root.island.hudSource.volumeBusy === false, "HUD idle before failure request")
      root.pill.hudSetFraction(0.35)
      root.stage = 43
      root.wait = 0
      return
    }

    if (root.stage === 43) {
      var hud43 = root.island.hudSource
      if (hud43.volumeError.indexOf("Audio write denied") < 0) return
      if (hud43.volumeBusy !== false) return
      root.check(hud43.volumeBusy === false && hud43.volumeError.indexOf("Audio write denied") >= 0,
        "failed write exposes helper error after readback")
      root.check(hud43.controls.volume.actual.pct === 70 && hud43.volumePct === 70,
        "failed write displays actual previous 70")
      root.check(hud43.controls.volume.desired === null && hud43.controls.volume.inflight === null,
        "failed write clears inflight target")
      root.check(root.pill.hudTop === true && root.pill.topActivity.card === "Volume 70%",
        "Pill shows actual 70 after failed write")
      var errFace = root.byName(root.pill, "hudErrorText")
      root.check(errFace !== null && errFace.visible === true, "Pill HUD error text visible")
      root.check(errFace !== null && String(errFace.text).indexOf("70%") >= 0 &&
        String(errFace.text).indexOf("Audio write denied") >= 0,
        "Pill error text combines actual 70 and error: " + (errFace ? errFace.text : "missing"))
      root.check(root.pill.hudDropW < root.pill.width,
        "Pill error uses a narrow content-fit drop lobe")
      var errLobeLeft = (root.pill.width - root.pill.hudDropW) / 2
      var errLobeRight = errLobeLeft + root.pill.hudDropW
      root.check(errFace !== null && errFace.x >= errLobeLeft &&
        errFace.x + errFace.width <= errLobeRight,
        "Pill error fits inside the narrow lobe")
      root.check(errFace !== null && errFace.y >= root.pill.bandHeight,
        "Pill error sits in the drop row below the notch")
      root.check(root.logLines(wpLogView).length >= root.wpFailLogBase + 2,
        "failed write logged plus readback got " + root.logLines(wpLogView).length +
        " base " + root.wpFailLogBase)
      rmWpFail.running = true
      root.stage = 44
      root.wait = 0
      return
    }

    if (root.stage === 44) {
      if (rmWpFail.running) return
      if (root.wait < 2) return
      root.pill.hudStep(-1)
      root.stage = 45
      root.wait = 0
      return
    }

    if (root.stage === 45) {
      var hud45 = root.island.hudSource
      if (hud45.volumeBusy !== false) return
      if (!hud45.controls.volume.actual || hud45.controls.volume.actual.pct !== 65) return
      if (root.wait < 3) return
      root.check(hud45.controls.volume.actual.pct === 65 && hud45.volumePct === 65,
        "keyboard step changes volume by 5 to 65 and reads back")
      root.check(hud45.volumeError === "", "error clears after successful step readback")
      root.check(root.pill.hudError === "" && root.byName(root.pill, "hudErrorText").visible === false,
        "Pill HUD error hidden after recovery")
      root.check(root.pill.topActivity.card === "Volume 65%", "Pill shows stepped actual 65")
      var wl45 = root.logLines(wpLogView)
      root.check(root.countArg(wl45, "set-volume") === 3, "three set-volume writes total")
      root.check(root.countArg(wl45, "set-volume", "0.65") === 1, "step writes 0.65")
      root.check(root.countArg(wl45, "set-volume", "0.35") === 1, "failed write targeted 0.35")
      root.pill.hudToggleMute()
      root.stage = 46
      root.wait = 0
      return
    }

    if (root.stage === 46) {
      var hud46 = root.island.hudSource
      if (hud46.volumeBusy !== false) return
      if (hud46.volumeMuted !== true) return
      if (root.wait < 3) return
      root.check(hud46.volumeMuted === true, "mute write read back muted")
      root.check(hud46.controls.volume.actual.pct === 65, "mute preserves volume level 65")
      root.check(root.pill.topActivity.card === "Muted" && root.pill.topActivity.text === "Mute",
        "Pill shows muted state")
      root.check(root.countArg(root.logLines(wpLogView), "set-mute", "1") === 1, "set-mute 1 logged")
      root.check(root.countArg(root.logLines(wpLogView), "get-volume") >= 4,
        "get-volume readback after mute")
      root.pill.hudToggleMute()
      root.stage = 47
      root.wait = 0
      return
    }

    if (root.stage === 47) {
      var hud47 = root.island.hudSource
      if (hud47.volumeBusy !== false) return
      if (hud47.volumeMuted !== false) return
      if (root.wait < 3) return
      root.check(hud47.volumeMuted === false, "unmute write read back unmuted")
      root.check(hud47.controls.volume.actual.pct === 65, "unmute preserves volume level 65")
      root.check(hud47.volumeError === "", "HUD error clear at end")
      root.check(root.pill.topActivity.card === "Volume 65%", "Pill returns to Volume 65%")
      root.check(root.countArg(root.logLines(wpLogView), "set-mute", "0") === 1, "set-mute 0 logged")
      root.check(root.logLines(brightnessLogView).length === 0, "brightness still never invoked")
      root.check(root.logLines(cameraLogView).length === root.cameraStartCount + 2,
        "camera count unchanged during HUD flow")
      root.finish()
    }
  }

  function findPillItem(item) {
    if (!item) return null
    if (item.hud !== undefined && item.hudKind !== undefined && item.aid !== undefined &&
        item.hudBarW !== undefined) return item
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var found = root.findPillItem(kids[i])
      if (found) return found
    }
    return null
  }
__COMMON__
}
`).replace('__COMMON__', commonQml(P)).replace('__PATHS__', JSON.stringify(qmlPaths(P)))
}

test('U7-U11 integrated System page, Focus, HUD, drives, VPN, stats, and camera in an isolated session',
  { skip: SKIP_REASON || false, timeout: 90000 }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-system-integration-'))
    let sway = null
    try {
      const { dirs, env, P } = setupFixture(tmp, {
        osdDisabled: true,
        wpDelayMs: 350,
        settings: { hud: true, driveActivity: true, vpnActivity: true }
      })
      sway = await startSway(tmp, dirs, env)
      const { probes } = runQml(dirs, env, enabledQml(P), 80000)
      const result = probes.RESULT || {}
      assert.equal(probes.DONE, true, 'QML probe did not finish')
      assert.equal(result.failures, 0, 'Integration checks failed: ' + JSON.stringify(result.failed) + ' debug=' + JSON.stringify(probes.DEBUG || null))
      assert.ok(result.passed > 80, 'expected substantial checks, got ' + result.passed)

      const wp = readLines(P.wpLog)
      assert.deepEqual(wp.filter(e => e.argv && e.argv[0] === 'set-volume').map(e => e.argv[2]),
        ['0.70', '0.35', '0.65'], 'wpctl volume writes merged and read back')
      assert.deepEqual(wp.filter(e => e.argv && e.argv[0] === 'set-mute').map(e => e.argv[2]),
        ['1', '0'], 'wpctl mute writes')
      assert.ok(wp.filter(e => e.argv && e.argv[0] === 'get-volume').length >= 4,
        'wpctl get-volume readback after writes')
      assert.deepEqual(JSON.parse(fs.readFileSync(P.wpState, 'utf8')), { volume: 0.65, muted: false },
        'fake wpctl state reflects final real write path')

      const dnd = readLines(P.dndLog).map(e => e.argv)
      assert.deepEqual(dnd.filter(a => a[1] === 'setDnd'),
        [['notifications', 'setDnd', 'on'], ['notifications', 'setDnd', 'on'], ['notifications', 'setDnd', 'off']],
        'DND setDnd calls: failed on, success on, confirmed off')
      assert.ok(dnd.filter(a => a[1] === 'isDnd').length >= 4,
        'DND read back after every write')

      const disks = readLines(P.diskLog)
      assert.equal(disks.filter(e => e.ev === 'watchStart').length, 1, 'one global disk watcher')
      assert.equal(disks.filter(e => e.ev === 'action' && e.action === 'unmount').length, 1)
      assert.equal(disks.filter(e => e.ev === 'action' && e.action === 'mount').length, 1)
      assert.ok(disks.filter(e => e.ev === 'watchRemove').length >= 1, 'watcher emitted removal')
      assert.ok(disks.filter(e => e.ev === 'once').length >= 1,
        'enabled drives entry refresh used --once without restarting watcher')

      const vpn = readLines(P.vpnLog)
      assert.deepEqual(vpn.filter(e => e.ev === 'action').map(e => e.action), ['connect', 'connect'],
        'VPN connect attempted twice (failed then succeeded)')
      assert.ok(vpn.filter(e => e.ev === 'status').length >= 4,
        'VPN status read at startup, entry, and after both actions')

      const stats = readLines(P.statsLog)
      assert.ok(stats.length >= 3, 'stats helper ran while section active')
      assert.ok(stats[0].argv.includes('--reset'), 'first stats run includes --reset')
      const resetCount = stats.filter(e => e.argv.includes('--reset')).length
      assert.ok(resetCount >= 2, 'stats re-entry resets baseline again')

      const camera = readLines(P.cameraLog)
      assert.equal(camera.length, 3, 'camera list only on explicit entries and fullscreen exit')
      assert.equal(readLines(P.brightnessLog).length, 0, 'brightness never invoked without backlight')
    } finally {
      if (sway) await stopSway(sway)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

// ---------------- Disabled background + OSD gating ----------------

function disabledQml(P) {
  return (String.raw`
import QtQuick 6.11
import Quickshell
import Quickshell.Io

Item {
  id: root
  width: 1728
  height: 1117
  property int failures: 0
  property var checks: []
  property int stage: 0
  property int wait: 0
  property var island: null
  property var win: null
  property var card: null
  property var page: null
  property int drivesSnapshots: 0
  property int vpnSnapshots: 0
  property int vpnEntryCount: 0
  property var fakeShell: ({ updateEntryInline: function(id, e) { return true } })

  Island {
    id: island
    shell: root.fakeShell
    manifest: ({ id: "io.github.duketopceo.island" })
  }

  Timer {
    interval: 60
    repeat: true
    running: root.stage < 999
    onTriggered: {
      root.wait++
      if (root.wait > 280) {
        root.check(false, "stage timeout " + root.stage)
        root.finish()
        return
      }
      try { root.step() } catch (e) {
        root.check(false, "exception stage " + root.stage + ": " + String(e))
        root.finish()
      }
    }
  }

  function step() {
    if (root.stage === 0) {
      root.island = island
      if (!island || !island.shellText || island.shellText.length === 0) return
      if (!island.entryExists) return
      if (!island.settings || island.settings.driveActivity !== false ||
          island.settings.vpnActivity !== false || island.settings.hud !== true) return
      if (!Quickshell.screens || Quickshell.screens.length === 0) return
      if (!root.win) {
        root.win = island.windowFor(Quickshell.screens[0].name)
        if (!root.win) return
      }
      if (!root.card) {
        root.card = root.findCard(root.win.contentItem)
        if (!root.card) return
      }
      if (!root.page) {
        root.page = root.findPage(root.win.contentItem)
        if (!root.page) return
      }
      if (!island.dndAvailable || !island.dndKnown || island.dndOn !== false) return
      if (root.wait < 8) return
      root.check(island.hudEffective === false, "HUD disabled while Omarchy OSD is enabled")
      root.check(island.hudSource.effective === false, "HUD source not effective with OSD enabled")
      root.check(island.hudSource.volumeAvailable === false && island.hudSource.brightnessAvailable === false,
        "HUD controls unavailable while OSD enabled")
      root.check(island.drivesSource.enabled === false && island.drivesSource.active === false &&
        island.drivesSource.watching === false, "drives watcher off by setting")
      root.check(island.vpnSource.enabled === false && island.vpnSource.active === false &&
        island.vpnSource.polling === false, "VPN poller off by setting")
      root.check(root.logLines(diskLogView).length === 0, "no disk helper command when drives disabled")
      root.check(root.logLines(vpnLogView).length === 0, "no VPN helper command when disabled")
      root.check(root.logLines(wpLogView).length === 0, "no wpctl command when HUD disabled")
      root.check(root.logLines(brightnessLogView).length === 0, "no brightness command when HUD disabled")
      root.check(root.logLines(cameraLogView).length === 0, "no camera command at load")
      root.check(root.logLines(statsLogView).length === 0, "no stats command at load")
      root.check(root.activitiesWithId("drives").length === 0, "no drives activity when disabled")
      root.check(root.activitiesWithId("focus").length === 0, "no Focus activity when DND off")
      root.check(island.pageAvail.system === true && island.pageLive.system === false,
        "System page available but not live")
      root.win.summon("system")
      root.stage = 1
      root.wait = 0
      return
    }

    if (root.stage === 1) {
      if (!(root.win.cardShown && root.win.page === "system" && root.card.page === "system")) return
      if (!(root.page.active === true && root.page.visible === true && root.page.live === true)) return
      if (!(root.win.cardH === 420 && root.page.height === 340)) return
      root.check(root.island.systemViewLive === true && root.island.systemSection === "controls",
        "System deep link marks view live")
      root.check(root.page.section === "controls", "System opens Controls")
      root.check(root.page.height === 340 && root.page.implicitHeight === 340, "System height 340")
      root.check(root.card.heightFor("system") === 420 && root.win.cardH === 420, "Card 420 total")
      root.check(root.hasTextContaining(root.page, "HUD controls unavailable"),
        "HUD capability gating notice shown when OSD active")
      root.check(root.hasText(root.page, "Volume") === false, "no fake Volume controls while gated")
      root.check(root.hasText(root.page, "Brightness") === false, "no fake Brightness controls while gated")
      root.check(root.hasText(root.page, "Mute") === false, "no fake Mute control while gated")
      root.check(root.hasText(root.page, "Do Not Disturb") && root.hasText(root.page, "Focus is off"),
        "DND remains available from real source")
      root.check(root.findClickable(root.page, "Off") !== null, "DND controls real")
      var st1 = root.stateObj()
      root.check(st1 && st1.system.available === true && st1.system.live === true &&
        st1.system.drivesEnabled === false && st1.system.vpnEnabled === false &&
        st1.system.drivesActive === false && st1.system.drivesWatching === false &&
        st1.system.vpnActive === false && st1.system.vpnPolling === false,
        "stateJson reports disabled System sources")
      root.clickButton(root.page, "Drives")
      root.stage = 2
      root.wait = 0
      return
    }

    if (root.stage === 2) {
      if (!(root.page.live === true && root.page.section === "drives")) return
      if (!root.island.drivesSource.loaded || root.island.drivesSource.devices.length !== 1) return
      if (root.wait < 6) return
      root.drivesSnapshots = root.countEv(root.logLines(diskLogView), "once")
      root.check(root.drivesSnapshots === 1, "disabled drives entry takes exactly one --once snapshot")
      root.check(root.countEv(root.logLines(diskLogView), "watchStart") === 0,
        "disabled drives entry starts no watcher")
      root.check(root.island.drivesSource.watching === false, "drives source not watching")
      root.check(root.island.drivesSource.enabled === false && root.island.drivesSource.active === true,
        "disabled drives source active only for section")
      root.check(root.hasText(root.page, "USB STICK") &&
        root.findClickable(root.page, "Unmount") !== null, "disabled section renders snapshot")
      root.check(root.activitiesWithId("drives").length === 0,
        "no drive activity when driveActivity setting disabled")
      root.clickButton(root.page, "Controls")
      root.stage = 3
      root.wait = 0
      return
    }

    if (root.stage === 3) {
      if (!(root.page.live === true && root.page.section === "controls")) return
      if (root.island.drivesSource.active !== false) return
      if (root.wait < 6) return
      root.check(root.countEv(root.logLines(diskLogView), "once") === root.drivesSnapshots,
        "no more disk snapshots after leaving disabled Drives")
      root.check(root.countEv(root.logLines(diskLogView), "watchStart") === 0,
        "still no watcher after leaving disabled Drives")
      root.clickButton(root.page, "VPN")
      root.stage = 4
      root.wait = 0
      return
    }

    if (root.stage === 4) {
      if (!(root.page.live === true && root.page.section === "vpn")) return
      if (root.wait < 7) return
      root.vpnEntryCount = root.countEv(root.logLines(vpnLogView), "status")
      root.check(root.vpnEntryCount === 0,
        "disabled VPN entry performs no automatic status read")
      root.check(root.island.vpnSource.loaded === false &&
        root.island.vpnSource.providers.length === 0,
        "disabled VPN stays unread until explicit Refresh")
      root.check(root.island.vpnSource.active === true && root.island.vpnSource.enabled === false,
        "disabled VPN source active only while section open")
      root.check(root.island.vpnSource.polling === false, "no VPN poll timer while disabled")
      root.check(root.hasTextContaining(root.page, "Automatic VPN checks are off"),
        "disabled VPN notice visible")
      root.check(root.findClickable(root.page, "Refresh") !== null, "manual VPN Refresh present")
      root.clickButton(root.page, "Refresh")
      root.stage = 5
      root.wait = 0
      return
    }

    if (root.stage === 5) {
      if (!root.island.vpnSource.loaded || root.island.vpnSource.providers.length !== 2) return
      if (root.wait < 7) return
      root.vpnSnapshots = root.countEv(root.logLines(vpnLogView), "status")
      root.check(root.vpnSnapshots === 1,
        "manual refresh performs exactly one status read")
      root.check(root.island.vpnSource.polling === false, "manual refresh does not start polling")
      root.check(root.hasText(root.page, "Tailscale") && root.hasText(root.page, "NordVPN"),
        "manual refresh renders provider rows")
      root.check(root.activitiesWithId("drives").length === 0 &&
        root.activitiesWithId("focus").length === 0, "no background activities from disabled settings")
      root.clickButton(root.page, "Controls")
      root.stage = 6
      root.wait = 0
      return
    }

    if (root.stage === 6) {
      if (!(root.page.live === true && root.page.section === "controls")) return
      if (root.island.vpnSource.active !== false) return
      if (root.wait < 7) return
      root.check(root.island.vpnSource.polling === false && root.island.vpnSource.providers.length === 0 &&
        root.island.vpnSource.loaded === false, "disabled VPN source releases state after leaving")
      root.check(root.countEv(root.logLines(vpnLogView), "status") === root.vpnSnapshots,
        "no VPN commands after leaving disabled section")
      root.check(root.countEv(root.logLines(diskLogView), "watchStart") === 0 &&
        root.countEv(root.logLines(diskLogView), "once") === root.drivesSnapshots,
        "no background disk helper commands at end")
      root.check(root.logLines(wpLogView).length === 0 &&
        root.logLines(brightnessLogView).length === 0 &&
        root.logLines(cameraLogView).length === 0 &&
        root.logLines(statsLogView).length === 0,
        "no HUD, camera, or stats helper commands at end")
      root.check(root.win.cardShown && root.card.page === "system", "System card still open")
      root.check(root.page.drives === root.island.drivesSource &&
        root.page.vpn === root.island.vpnSource &&
        root.page.hud === root.island.hudSource, "System handles remain shared")
      root.finish()
    }
  }
__COMMON__
}
`).replace('__COMMON__', commonQml(P)).replace('__PATHS__', JSON.stringify(qmlPaths(P)))
}

test('disabled driveActivity/vpnActivity issue no background commands and OSD gating hides HUD controls',
  { skip: SKIP_REASON || false, timeout: 60000 }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-system-disabled-'))
    let sway = null
    try {
      const { dirs, env, P } = setupFixture(tmp, {
        osdDisabled: false,
        wpDelayMs: 50,
        settings: { hud: true, driveActivity: false, vpnActivity: false }
      })
      sway = await startSway(tmp, dirs, env)
      const { probes } = runQml(dirs, env, disabledQml(P), 50000)
      const result = probes.RESULT || {}
      assert.equal(probes.DONE, true, 'QML probe did not finish')
      assert.equal(result.failures, 0, 'Disabled/gating checks failed: ' + JSON.stringify(result.failed) + ' disks=' + JSON.stringify(readLines(P.diskLog)) + ' vpn=' + JSON.stringify(readLines(P.vpnLog)))
      assert.ok(result.passed > 30, 'expected substantial checks, got ' + result.passed)
      const disks = readLines(P.diskLog)
      assert.equal(disks.filter(e => e.ev === 'once').length, 1, 'one disabled drives snapshot')
      assert.equal(disks.filter(e => e.ev === 'watchStart').length, 0, 'no disabled watcher')
      const vpn = readLines(P.vpnLog)
      assert.equal(vpn.filter(e => e.ev === 'status').length, 1, 'disabled VPN performs one explicit manual read')
      assert.equal(vpn.filter(e => e.ev === 'action').length, 0, 'no disabled VPN actions')
      assert.equal(readLines(P.wpLog).length, 0, 'no wpctl commands while OSD enabled')
      assert.equal(readLines(P.cameraLog).length, 0, 'no camera commands')
      assert.equal(readLines(P.statsLog).length, 0, 'no stats commands')
    } finally {
      if (sway) await stopSway(sway)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

// ---------------- Home idle output and battery states standalone proof ----------------

const HOME_QML = String.raw`
import QtQuick 6.11
import Quickshell
import Quickshell.Io

Item {
  id: root
  width: 720
  height: 224
  property int failures: 0
  property var checks: []
  property var opened: []
  property int stage: 0
  property int wait: 0

  QtObject {
    id: mockIsland
    property bool batteryKnown: root.stage === 2 ? false : true
    property int batteryPercent: 80
    property string batteryStatus: "Discharging"
    property int audioRefresh: 0
    property int audioSet: 0
    property string chosenSink: ""
    property var audioSinks: ([
      { name: "sink-a", label: "Built-in Audio", outputKind: "speakers", current: true }
    ])
    function refreshAudio() { mockIsland.audioRefresh++ }
    function setAudioSink(name) {
      mockIsland.audioSet++
      mockIsland.chosenSink = String(name)
    }
    property bool recordingActive: false
    property var tools: ({})
    property var pageAvail: ({ messages: false, shelf: false })
    property var messages: null
    property var mediaSource: null
    property var calendarSource: null
    property var calendarEvents: []
    property int reminderCount: 0
    property var settings: ({ lyrics: false, reminders: false })
  }

  function check(ok, msg) {
    root.checks.push({ ok: ok === true, msg: msg })
    if (ok !== true) root.failures++
  }
  function byName(item, name) {
    if (!item) return null
    if (item.objectName === name) return item
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var found = root.byName(kids[i], name)
      if (found) return found
    }
    return null
  }
  function finish() {
    var failed = []
    for (var i = 0; i < root.checks.length; i++) if (!root.checks[i].ok) failed.push(root.checks[i].msg)
    console.log("PROBE:RESULT:" + JSON.stringify({
      failures: root.failures, failed: failed, opened: root.opened,
      audioRefresh: mockIsland.audioRefresh, audioSet: mockIsland.audioSet
    }))
    console.log("PROBE:DONE:true")
    root.stage = 99
    Qt.quit()
  }

  HomeView {
    id: home
    anchors.fill: parent
    island: mockIsland
    activity: null
    now: new Date(2026, 11, 29, 10, 0, 0)
  }
  Connections {
    target: home
    function onOpenPage(pageId) { root.opened.push(pageId) }
  }

  Timer {
    interval: 70
    repeat: true
    running: root.stage < 99
    onTriggered: {
      root.wait++
      if (root.wait > 80) { root.check(false, "timeout stage " + root.stage); root.finish(); return }
      if (root.stage === 0) {
        if (root.wait < 3) return
        var battery = root.byName(home, "homeBattery")
        var button = root.byName(home, "homeBatteryButton")
        var output = root.byName(home, "homeOutputButton")
        root.check(home.width === 720 && home.height === 224, "Home grid stays 720x224")
        root.check(home.batteryOk === true, "known battery enables Home entry")
        root.check(battery !== null && battery.visible === true, "Home battery visible when known")
        root.check(button !== null && button.enabled === true, "Home battery button enabled when known")
        root.check(button !== null && typeof button.clicked === "function", "Home battery button clickable")
        root.check(output !== null && output.visible === true && output.enabled === true,
          "idle Home exposes the real output control")
        root.check(home.outputLabel === "Built-in Audio", "output control reads the current sink")
        root.check(home.outputIconName === "volume", "output control uses the sink kind icon")
        if (button) button.clicked(null)
        root.stage = 1
        root.wait = 0
        return
      }
      if (root.stage === 1) {
        if (root.wait < 2) return
        root.check(root.opened.length === 1 && root.opened[0] === "system",
          "known battery click opens System page: " + JSON.stringify(root.opened))
        root.stage = 2
        root.wait = 0
        return
      }
      if (root.stage === 2) {
        if (root.wait < 3) return
        var b2 = root.byName(home, "homeBattery")
        var bt2 = root.byName(home, "homeBatteryButton")
        root.check(home.batteryOk === false, "unknown battery disables Home entry")
        root.check(b2 !== null && b2.visible === false, "Home battery hidden when unknown")
        root.check(bt2 !== null && bt2.enabled === false, "Home battery button disabled when unknown")
        root.check(root.opened.length === 1, "unknown battery emits no openPage")
        root.check(home.width === 720 && home.height === 224, "Home grid unchanged after hide")
        root.stage = 3
        root.wait = 0
        return
      }
      if (root.stage === 3) {
        if (root.wait < 3) return
        var out = root.byName(home, "homeOutputButton")
        root.check(home.batteryState === "discharging", "discharging state derived")
        root.check(home.batteryTone === "neutral", "discharging uses the neutral text tone")
        root.check(home.batteryCharging === false, "discharging shows no charge bolt")
        if (out) out.clicked()
        root.stage = 4
        root.wait = 0
        return
      }
      if (root.stage === 4) {
        if (root.wait < 2) return
        root.check(home.pickerOpen === true, "output control opens the PipeWire picker")
        root.check(mockIsland.audioRefresh >= 1, "opening the picker refreshes real outputs")
        root.check(root.opened.length === 1, "output picker stays inside Home")
        home.chooseSink("sink-a")
        root.check(mockIsland.audioSet === 1 && mockIsland.chosenSink === "sink-a",
          "choosing a sink calls the real setter")
        root.check(home.pickerOpen === false, "choosing a sink closes the picker")
        mockIsland.batteryStatus = "Charging"
        root.stage = 5
        root.wait = 0
        return
      }
      if (root.stage === 5) {
        if (root.wait < 2) return
        root.check(home.batteryState === "charging", "charging state derived")
        root.check(home.batteryTone === "positive", "charging uses the positive tone")
        root.check(home.batteryCharging === true, "charging shows the bolt")
        mockIsland.batteryStatus = "Not charging"
        root.stage = 6
        root.wait = 0
        return
      }
      if (root.stage === 6) {
        if (root.wait < 2) return
        root.check(home.batteryState === "notcharging", "not-charging state derived")
        root.check(home.batteryTone === "warning", "not charging uses the warning tone")
        root.check(home.batteryCharging === false, "not charging shows no bolt")
        mockIsland.batteryPercent = 15
        root.stage = 7
        root.wait = 0
        return
      }
      if (root.stage === 7) {
        if (root.wait < 2) return
        root.check(home.batteryState === "low", "low state derived at 20 percent or less")
        root.check(home.batteryTone === "warning", "low battery uses the warning tone")
        mockIsland.batteryStatus = "Discharging"
        mockIsland.batteryPercent = 8
        root.stage = 8
        root.wait = 0
        return
      }
      if (root.stage === 8) {
        if (root.wait < 2) return
        root.check(home.batteryState === "critical", "critical state derived at 10 percent or less")
        root.check(home.batteryTone === "urgent", "critical battery uses the urgent tone")
        mockIsland.batteryStatus = "Full"
        mockIsland.batteryPercent = 100
        root.stage = 9
        root.wait = 0
        return
      }
      if (root.stage === 9) {
        if (root.wait < 2) return
        root.check(home.batteryState === "full", "full state derived")
        root.check(home.batteryTone === "positive", "full battery uses the positive tone")
        root.finish()
      }
    }
  }
}
`

test('Home idle output and battery state tones use real Island actions',
  { skip: SKIP_REASON || false, timeout: 30000 }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-home-battery-'))
    let sway = null
    try {
      const { dirs, env } = setupFixture(tmp, {
        osdDisabled: true,
        settings: { hud: true, driveActivity: false, vpnActivity: false }
      })
      sway = await startSway(tmp, dirs, env)
      const { probes } = runQml(dirs, env, HOME_QML, 25000)
      const result = probes.RESULT || {}
      assert.equal(probes.DONE, true, 'HomeView probe did not finish')
      assert.equal(result.failures, 0, 'HomeView checks failed: ' + JSON.stringify(result.failed))
      assert.deepEqual(result.opened, ['system'], 'click opens System page only')
      assert.ok(result.audioRefresh >= 1, 'output control refreshes the real sink list')
      assert.equal(result.audioSet, 1, 'output choice reaches setAudioSink')
    } finally {
      if (sway) await stopSway(sway)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

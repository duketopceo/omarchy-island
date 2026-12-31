'use strict'

// Process-deadline, termination and watcher-supervision tests for the drive
// and VPN helpers and their QML sources. These tests are self-contained and do
// not touch the shared System UI harness.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync, execFileSync } = require('node:child_process')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

const ROOT = path.join(__dirname, '..')
const DISKS_QML = fs.readFileSync(path.join(ROOT, 'DrivesSource.qml'), 'utf8')
const VPN_QML = fs.readFileSync(path.join(ROOT, 'VpnSource.qml'), 'utf8')
const DISKS_HELPER = fs.readFileSync(path.join(ROOT, 'bin', 'island-disks'), 'utf8')
const VPN_HELPER = fs.readFileSync(path.join(ROOT, 'bin', 'island-vpn'), 'utf8')
const PYTHON = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim()

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }

async function waitUntil(predicate, timeout = 5000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(20)
  }
  return predicate()
}

function readJsonLines(file) {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
}

function isAlive(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    const close = stat.lastIndexOf(')')
    const state = stat.slice(close + 2, close + 3)
    return state !== 'Z' && state !== 'X'
  } catch (_) {
    return false
  }
}

function writeScript(dir, name, body) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, `#!${PYTHON}\n` + body + '\n', { mode: 0o755 })
  fs.chmodSync(file, 0o755)
  return file
}

function extractNumber(source, pattern, label) {
  const match = source.match(pattern)
  assert.ok(match, `missing ${label}`)
  return Number(match[1])
}

// ---- Static timing contract -------------------------------------------------

test('drive and VPN timeout contracts keep helper deadlines strictly below QML watchdogs', () => {
  const disksDeadline = extractNumber(DISKS_HELPER, /^ACTION_DEADLINE_SECONDS\s*=\s*(\d+)/m, 'disks ACTION_DEADLINE_SECONDS') * 1000
  const disksStep = extractNumber(DISKS_HELPER, /^UDISKS_TIMEOUT\s*=\s*(\d+)/m, 'disks UDISKS_TIMEOUT') * 1000
  const disksQmlTimeout = extractNumber(DISKS_QML, /property int actionTimeoutMs:\s*(\d+)/, 'DrivesSource actionTimeoutMs')
  const disksQmlGrace = extractNumber(DISKS_QML, /property int actionKillGraceMs:\s*(\d+)/, 'DrivesSource actionKillGraceMs')
  assert.ok(disksQmlTimeout > disksDeadline, `DrivesSource actionTimeoutMs (${disksQmlTimeout}) must be strictly above helper action deadline (${disksDeadline})`)
  assert.ok(disksQmlTimeout > disksStep, `DrivesSource actionTimeoutMs (${disksQmlTimeout}) must exceed one udisksctl step timeout (${disksStep})`)
  assert.ok(disksDeadline > disksStep, `helper overall deadline (${disksDeadline}) must exceed one udisksctl step timeout (${disksStep})`)
  assert.ok(disksQmlGrace > 0, 'DrivesSource must keep a positive SIGTERM-to-SIGKILL grace period')

  const vpnRead = extractNumber(VPN_HELPER, /^READ_TIMEOUT_SECONDS\s*=\s*(\d+)/m, 'VPN READ_TIMEOUT_SECONDS') * 1000
  const vpnAction = extractNumber(VPN_HELPER, /^ACTION_TIMEOUT_SECONDS\s*=\s*(\d+)/m, 'VPN ACTION_TIMEOUT_SECONDS') * 1000
  const vpnDeadline = extractNumber(VPN_HELPER, /^ACTION_DEADLINE_SECONDS\s*=\s*(\d+)/m, 'VPN ACTION_DEADLINE_SECONDS') * 1000
  const vpnQmlTimeout = extractNumber(VPN_QML, /property int actionTimeoutMs:\s*(\d+)/, 'VpnSource actionTimeoutMs')
  const vpnQmlGrace = extractNumber(VPN_QML, /property int actionKillGraceMs:\s*(\d+)/, 'VpnSource actionKillGraceMs')
  const vpnUnboundedWorstCase = 2 * 2 * vpnRead + vpnAction
  assert.ok(vpnQmlTimeout > vpnDeadline, `VpnSource actionTimeoutMs (${vpnQmlTimeout}) must be strictly above helper action deadline (${vpnDeadline})`)
  assert.ok(vpnQmlTimeout > vpnUnboundedWorstCase, `VpnSource actionTimeoutMs (${vpnQmlTimeout}) must exceed unbounded pre-status + action + post-status worst case (${vpnUnboundedWorstCase})`)
  assert.ok(vpnDeadline > vpnAction, `helper overall deadline (${vpnDeadline}) must exceed the action step timeout (${vpnAction})`)
  assert.ok(vpnQmlGrace > 0, 'VpnSource must keep a positive SIGTERM-to-SIGKILL grace period')
})

test('QML action watchdogs signal SIGTERM first and only SIGKILL from the grace timer', () => {
  for (const [name, source] of [['DrivesSource.qml', DISKS_QML], ['VpnSource.qml', VPN_QML]]) {
    const stall = source.match(/id:\s*actionStall[\s\S]*?\n  \}/)
    const kill = source.match(/id:\s*actionKill[\s\S]*?\n  \}/)
    assert.ok(stall, `${name} must define actionStall`)
    assert.ok(kill, `${name} must define actionKill`)
    assert.match(stall[0], /actionProc\.signal\(15\)/, `${name} stall must send SIGTERM`)
    assert.doesNotMatch(stall[0], /actionProc\.signal\(9\)/, `${name} stall must not SIGKILL immediately`)
    assert.match(stall[0], /actionKill\.restart\(\)/, `${name} stall must arm the grace kill timer`)
    assert.match(kill[0], /actionProc\.signal\(9\)/, `${name} grace timer must escalate to SIGKILL`)
    assert.match(source, /property int actionTimeoutMs:/, `${name} must expose actionTimeoutMs`)
    assert.match(source, /property int actionKillGraceMs:/, `${name} must expose actionKillGraceMs`)
  }
})

// ---- Helper overall deadlines and termination -------------------------------

function disksFixtureState() {
  return {
    blockdevices: [{
      name: 'sdb', kname: 'sdb', path: '/dev/sdb', type: 'disk',
      subsystems: 'block:usb:scsi', tran: 'usb', rm: true, hotplug: true,
      model: 'USB DISK', vendor: 'Test', size: 16000000000, fstype: null,
      label: null, uuid: null, mountpoints: [], ro: false, 'maj:min': '8:16',
      children: [{
        name: 'sdb1', kname: 'sdb1', path: '/dev/sdb1', type: 'part',
        subsystems: 'block:usb:scsi', tran: 'usb', rm: false, hotplug: true,
        size: 8000000000, fstype: 'vfat', label: 'USB', uuid: 'AAAA-1111',
        mountpoints: [], ro: false, 'maj:min': '8:17'
      }]
    }]
  }
}

const FAKE_LSBLK_SIMPLE = `import json, os, sys
data = json.load(open(os.environ["FAKE_LSBLK_STATE"]))
sys.stdout.write(json.dumps({"blockdevices": data["blockdevices"]}))
`

const FAKE_SLOW_UDISKS = `import json, os, signal, subprocess, sys, time
log = os.environ["FAKE_SLOW_LOG"]
argv = sys.argv[1:]
def record(event, **extra):
    entry = {"event": event, "pid": os.getpid(), "t": time.monotonic()}
    entry.update(extra)
    with open(log, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\\n")
grandchild = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
record("start", argv=argv, grandchild=grandchild.pid)
def on_term(signum, frame):
    record("sigterm")
    if os.environ.get("FAKE_IGNORE_TERM") != "1":
        sys.exit(0)
signal.signal(signal.SIGTERM, on_term)
time.sleep(30)
`

function makeDisksRuntime(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-resilience-disks-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const state = path.join(tmp, 'lsblk.json')
  fs.writeFileSync(state, JSON.stringify(disksFixtureState()))
  const log = path.join(tmp, 'slow.log')
  const lsblk = writeScript(tmp, 'lsblk-fake', FAKE_LSBLK_SIMPLE)
  const udisks = writeScript(tmp, 'udisksctl-fake', FAKE_SLOW_UDISKS)
  const root = path.join(tmp, 'root')
  fs.mkdirSync(root)
  const env = { ...process.env, FAKE_LSBLK_STATE: state, FAKE_SLOW_LOG: log }
  return { tmp, log, lsblk, udisks, root, env }
}

test('island-disks enforces one overall action deadline and kills the helper child group', async (t) => {
  const fx = makeDisksRuntime(t)
  const started = Date.now()
  const res = spawnSync(PYTHON, [
    path.join(ROOT, 'bin', 'island-disks'),
    '--action', 'mount', '--device', '/dev/sdb1',
    '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root,
    '--action-deadline-ms', '300'
  ], { env: { ...fx.env, FAKE_IGNORE_TERM: '1' }, encoding: 'utf8', timeout: 8000 })
  const elapsed = Date.now() - started
  assert.equal(res.status, 1, res.stderr)
  const result = JSON.parse(res.stdout)
  assert.equal(result.ok, false)
  assert.match(result.error, /drive action timed out/)
  assert.ok(elapsed < 4000, `deadline should finish promptly, took ${elapsed}ms`)
  const events = readJsonLines(fx.log)
  const start = events.find(e => e.event === 'start')
  assert.ok(start, 'fake udisksctl should have started')
  assert.ok(events.some(e => e.event === 'sigterm'), 'helper should try SIGTERM before escalating')
  assert.equal(isAlive(start.pid), false, 'udisksctl child must be gone after the deadline')
  assert.equal(isAlive(start.grandchild), false, 'udisksctl descendants must be gone after the deadline')
})

test('SIGTERM to island-disks during an action cleans up the child process group', async (t) => {
  const fx = makeDisksRuntime(t)
  const child = spawn(PYTHON, [
    path.join(ROOT, 'bin', 'island-disks'),
    '--action', 'mount', '--device', '/dev/sdb1',
    '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root,
    '--action-deadline-ms', '10000'
  ], { env: { ...fx.env, FAKE_IGNORE_TERM: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let exited = false
  child.on('exit', () => { exited = true })
  t.after(() => { try { child.kill('SIGKILL') } catch (_) {} })
  const ready = await waitUntil(() => readJsonLines(fx.log).some(e => e.event === 'start'), 4000)
  assert.ok(ready, 'fake udisksctl should have started')
  const start = readJsonLines(fx.log).find(e => e.event === 'start')
  child.kill('SIGTERM')
  const gone = await waitUntil(() => exited, 2000)
  assert.ok(gone, 'helper should exit promptly on SIGTERM during an action')
  assert.equal(child.exitCode, 143)
  assert.equal(isAlive(start.pid), false, 'udisksctl child must not be orphaned')
  assert.equal(isAlive(start.grandchild), false, 'udisksctl grandchild must not be orphaned')
})

const FAKE_VPN_REAL = `import json, os, signal, subprocess, sys, time
log = os.environ["FAKE_VPN_SLOW_LOG"]
argv = sys.argv[1:]
def record(event, **extra):
    entry = {"event": event, "pid": os.getpid(), "t": time.monotonic()}
    entry.update(extra)
    with open(log, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\\n")
if argv == ["status", "--json"]:
    if os.environ.get("FAKE_VPN_SLOW_STATUS") == "1":
        record("status-slow", argv=argv)
        time.sleep(30)
    sys.stdout.write(open(os.environ["FAKE_TS_STATE"], encoding="utf-8").read())
    sys.exit(0)
if argv == ["up"]:
    grandchild = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    record("start", argv=argv, grandchild=grandchild.pid)
    def on_term(signum, frame):
        record("sigterm")
        if os.environ.get("FAKE_IGNORE_TERM") != "1":
            sys.exit(0)
    signal.signal(signal.SIGTERM, on_term)
    time.sleep(30)
sys.exit(3)
`

const TS_STOPPED = {
  BackendState: 'Stopped',
  HaveNodeKey: true,
  Self: { HostName: 'omarchy-max', DNSName: 'omarchy-max.tailaf1559.ts.net.' }
}

function makeVpnRuntime(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-resilience-vpn-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const bin = path.join(tmp, 'bin')
  fs.mkdirSync(bin)
  const state = path.join(tmp, 'ts.json')
  fs.writeFileSync(state, JSON.stringify(TS_STOPPED))
  const log = path.join(tmp, 'vpn.log')
  writeScript(bin, 'tailscale', FAKE_VPN_REAL)
  const env = { ...process.env, PATH: bin, FAKE_TS_STATE: state, FAKE_VPN_SLOW_LOG: log }
  return { tmp, log, env }
}

test('island-vpn enforces one overall action deadline and kills the CLI child group', async (t) => {
  const fx = makeVpnRuntime(t)
  const started = Date.now()
  const res = spawnSync(PYTHON, [
    path.join(ROOT, 'bin', 'island-vpn'), '--action-deadline-ms', '300', 'connect', 'tailscale'
  ], { env: { ...fx.env, FAKE_IGNORE_TERM: '1' }, encoding: 'utf8', timeout: 8000 })
  const elapsed = Date.now() - started
  assert.equal(res.status, 1, res.stderr)
  const result = JSON.parse(res.stdout)
  assert.equal(result.ok, false)
  assert.equal(result.code, 'timeout')
  assert.match(result.error, /timed out/i)
  assert.ok(elapsed < 4000, `deadline should finish promptly, took ${elapsed}ms`)
  const events = readJsonLines(fx.log)
  const start = events.find(e => e.event === 'start')
  assert.ok(start, 'fake tailscale action should have started')
  assert.equal(isAlive(start.pid), false, 'tailscale action child must be gone after the deadline')
  assert.equal(isAlive(start.grandchild), false, 'tailscale descendants must be gone after the deadline')
})

test('island-vpn bounds pre-action status reads by the same overall deadline', async (t) => {
  const fx = makeVpnRuntime(t)
  const started = Date.now()
  const res = spawnSync(PYTHON, [
    path.join(ROOT, 'bin', 'island-vpn'), '--action-deadline-ms', '350', 'connect', 'tailscale'
  ], { env: { ...fx.env, FAKE_VPN_SLOW_STATUS: '1', FAKE_IGNORE_TERM: '1' }, encoding: 'utf8', timeout: 8000 })
  const elapsed = Date.now() - started
  assert.equal(res.status, 1, res.stderr)
  const result = JSON.parse(res.stdout)
  assert.equal(result.ok, false)
  assert.equal(result.code, 'timeout')
  assert.match(result.error, /timed out/i)
  assert.ok(elapsed < 4000, `pre-action read deadline should finish promptly, took ${elapsed}ms`)
  const events = readJsonLines(fx.log)
  const status = events.find(e => e.event === 'status-slow')
  assert.ok(status, 'slow status read should have started')
  assert.equal(events.some(e => e.event === 'start'), false, 'action must not start after the deadline is exhausted')
  assert.equal(isAlive(status.pid), false, 'slow status child must be gone after the deadline')
})

test('SIGTERM to island-vpn during an action kills the new-session CLI child group', async (t) => {
  const fx = makeVpnRuntime(t)
  const child = spawn(PYTHON, [
    path.join(ROOT, 'bin', 'island-vpn'), '--action-deadline-ms', '10000', 'connect', 'tailscale'
  ], { env: { ...fx.env, FAKE_IGNORE_TERM: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let exited = false
  child.on('exit', () => { exited = true })
  t.after(() => { try { child.kill('SIGKILL') } catch (_) {} })
  const ready = await waitUntil(() => readJsonLines(fx.log).some(e => e.event === 'start'), 4000)
  assert.ok(ready, 'fake tailscale action should have started')
  const start = readJsonLines(fx.log).find(e => e.event === 'start')
  child.kill('SIGTERM')
  const gone = await waitUntil(() => exited, 2000)
  assert.ok(gone, 'helper should exit promptly on SIGTERM during an action')
  assert.equal(child.exitCode, 143)
  assert.equal(isAlive(start.pid), false, 'tailscale action child must not be orphaned')
  assert.equal(isAlive(start.grandchild), false, 'tailscale grandchild must not be orphaned')
})

// ---- Headless QML integration ----------------------------------------------

const COMMONS = '/usr/share/omarchy/shell/Commons'
function commandExists(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim() !== ''
}
function qmlSkipReason() {
  if (!commandExists('quickshell')) return 'quickshell is not installed'
  if (!commandExists('sway')) return 'sway is not installed'
  if (!fs.existsSync(COMMONS)) return 'omarchy shell Commons is not installed'
  return ''
}
const QML_SKIP = qmlSkipReason()

async function startQmlHarness(prefix) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const runtime = path.join(tmp, 'runtime')
  const home = path.join(tmp, 'home')
  const config = path.join(tmp, 'config')
  const logs = path.join(tmp, 'logs')
  for (const dir of [runtime, config, logs,
    path.join(home, '.config'), path.join(home, '.local/state'), path.join(home, '.cache'),
    path.join(config, 'bin')]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  for (const file of ['DrivesSource.qml', 'VpnSource.qml', 'Drives.js', 'Vpn.js', 'SystemControls.js']) {
    fs.copyFileSync(path.join(ROOT, file), path.join(config, file))
  }
  fs.symlinkSync(COMMONS, path.join(config, 'Commons'), 'dir')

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
    FAKE_PROC_LOG: path.join(logs, 'process.log'),
    FAKE_WATCH_LOG: path.join(logs, 'watch.log'),
    FAKE_WATCH_COUNT: path.join(logs, 'watch.count')
  }
  delete env.HYPRLAND_INSTANCE_SIGNATURE
  delete env.HYPRLAND_SOCKET
  delete env.SWAYSOCK

  const swayConf = path.join(tmp, 'sway.conf')
  fs.writeFileSync(swayConf, 'output HEADLESS-1 resolution 1024x768 pos 0 0 scale 1\nexec_always true\n')
  const outFd = fs.openSync(path.join(logs, 'sway.log'), 'w')
  const errFd = fs.openSync(path.join(logs, 'sway.err'), 'w')
  const sway = spawn('sway', ['-c', swayConf], { env, stdio: ['ignore', outFd, errFd] })
  fs.closeSync(outFd)
  fs.closeSync(errFd)
  const socket = path.join(runtime, 'wayland-1')
  if (!await waitUntil(() => fs.existsSync(socket), 6000)) {
    try { sway.kill('SIGKILL') } catch (_) {}
    throw new Error('headless sway did not create wayland-1')
  }
  function reset() {
    for (const file of [env.FAKE_PROC_LOG, env.FAKE_WATCH_LOG, env.FAKE_WATCH_COUNT]) fs.rmSync(file, { force: true })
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
  return { tmp, config, env, run, reset, stop }
}

function writeFakeHelper(harness, name, body) {
  writeScript(path.join(harness.config, 'bin'), name, body)
}

function probeQml(body) {
  return `
import QtQuick 6.11
import Quickshell
import Quickshell.Io

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 320; implicitHeight: 200

  property string stage: "start"
  property real markedAt: 0

  function probe(label, value) {
    console.log("PROBE:" + label + ":" + JSON.stringify(value))
  }
  function fail(msg) {
    console.log("PROBE:ERROR:" + JSON.stringify(String(msg)))
    console.log("PROBE:DONE:true")
  }
  ${body}
}
`
}

const FAKE_DISKS_QML_HELPER = `import json, os, signal, sys, time
log = os.environ["FAKE_PROC_LOG"]
watch_log = os.environ["FAKE_WATCH_LOG"]
count_file = os.environ["FAKE_WATCH_COUNT"]
argv = sys.argv[1:]
snapshot = json.dumps({
    "ok": True, "source": "lsblk", "error": "",
    "devices": [{
        "path": "/dev/sdb", "name": "sdb", "label": "USB", "model": "USB DISK",
        "vendor": "Test", "size": 16000000000, "transport": "usb",
        "removable": True, "mounted": False, "mountpoints": [], "mountPath": "",
        "swap": False,
        "targets": [{
            "path": "/dev/sdb1", "name": "sdb1", "type": "part", "label": "USB",
            "fstype": "vfat", "uuid": "AAAA-1111", "size": 8000000000,
            "readOnly": False, "mounted": False, "mountpoints": [],
            "mountPath": "", "swap": False
        }],
        "partitions": [{
            "path": "/dev/sdb1", "name": "sdb1", "type": "part", "label": "USB",
            "fstype": "vfat", "uuid": "AAAA-1111", "size": 8000000000,
            "readOnly": False, "mounted": False, "mountpoints": [],
            "mountPath": "", "swap": False
        }]
    }]
})
def record(path, event, **extra):
    entry = {"event": event, "pid": os.getpid(), "t": time.monotonic()}
    entry.update(extra)
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\\n")
if "--once" in argv or not argv:
    sys.stdout.write(snapshot)
    sys.exit(0)
if "--action" in argv:
    record(log, "start", argv=argv)
    def on_term(signum, frame):
        record(log, "sigterm")
    signal.signal(signal.SIGTERM, on_term)
    time.sleep(30)
    sys.exit(0)
if "--watch" in argv:
    n = 1
    if os.path.exists(count_file):
        try:
            n = int(open(count_file).read().strip()) + 1
        except ValueError:
            n = 1
    open(count_file, "w").write(str(n))
    record(watch_log, "watch-start", n=n, argv=argv)
    mode = os.environ.get("FAKE_WATCH_MODE", "recover")
    if mode == "recover":
        if n <= 2:
            sys.exit(1)
    elif mode == "stable":
        if n == 1:
            sys.exit(1)
        time.sleep(float(os.environ.get("FAKE_WATCH_RUN_MS", "220")) / 1000.0)
        record(watch_log, "watch-exit", n=n)
        sys.exit(1)
    def on_watch_term(signum, frame):
        record(watch_log, "watch-stop", n=n)
        sys.exit(0)
    signal.signal(signal.SIGTERM, on_watch_term)
    sys.stdout.write(snapshot + "\\n")
    sys.stdout.flush()
    while True:
        time.sleep(0.5)
sys.exit(3)
`

const FAKE_VPN_QML_HELPER = `import json, os, signal, sys, time
log = os.environ["FAKE_PROC_LOG"]
argv = sys.argv[1:]
def record(event, **extra):
    entry = {"event": event, "pid": os.getpid(), "t": time.monotonic()}
    entry.update(extra)
    with open(log, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\\n")
if argv == ["status"]:
    sys.stdout.write(json.dumps({
        "providers": [{"id": "tailscale", "name": "Tailscale", "state": "disconnected", "server": ""}],
        "errors": []
    }))
    sys.exit(0)
if argv[:1] == ["connect"]:
    record("start", argv=argv)
    def on_term(signum, frame):
        record("sigterm")
    signal.signal(signal.SIGTERM, on_term)
    time.sleep(30)
    sys.exit(0)
sys.exit(3)
`

let h
test.before(async () => {
  if (QML_SKIP) return
  h = await startQmlHarness('island-resilience-qml-')
})
test.after(async () => {
  if (h) await h.stop()
})

test('DrivesSource action stall sends SIGTERM first and SIGKILL only after the grace period', { skip: QML_SKIP || false }, async () => {
  h.reset()
  writeFakeHelper(h, 'island-disks', FAKE_DISKS_QML_HELPER)
  const qml = probeQml(`
  DrivesSource {
    id: drives
    active: false
    enabled: false
    actionTimeoutMs: 180
    actionKillGraceMs: 420
  }

  Timer {
    interval: 15
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        drives.active = true
        win.stage = "waitLoaded"
        return
      }
      if (win.stage === "waitLoaded") {
        if (!drives.loaded || drives.devices.length === 0) return
        win.probe("loaded", {
          path: drives.devices[0].path,
          targets: drives.devices[0].targets.length
        })
        drives.mountDrive(drives.devices[0])
        win.markedAt = Date.now()
        win.stage = "waitStall"
        return
      }
      if (win.stage === "waitStall") {
        if (drives.actionError === "") return
        win.probe("atTimeout", {
          running: drives.actionRunning,
          error: drives.actionError,
          sinceStart: Date.now() - win.markedAt
        })
        win.markedAt = Date.now()
        win.stage = "waitGrace"
        return
      }
      if (win.stage === "waitGrace") {
        if (drives.actionRunning) return
        win.probe("afterGrace", {
          running: drives.actionRunning,
          error: drives.actionError,
          busy: drives.busyPath,
          elapsed: Date.now() - win.markedAt
        })
        win.stage = "done"
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml)
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.atTimeout.running, true, 'SIGTERM at stall must not synchronously clear the process')
  assert.match(probes.atTimeout.error, /timed out/)
  assert.ok(probes.atTimeout.sinceStart >= 120, `stall fired too early: ${probes.atTimeout.sinceStart}ms`)
  assert.equal(probes.afterGrace.running, false)
  assert.ok(probes.afterGrace.elapsed >= 300, `SIGKILL must wait for the grace period, took ${probes.afterGrace.elapsed}ms`)
  const events = readJsonLines(h.env.FAKE_PROC_LOG)
  const start = events.find(e => e.event === 'start')
  const term = events.find(e => e.event === 'sigterm')
  assert.ok(start, 'fake drive action should have started')
  assert.ok(term, 'drive action helper must receive SIGTERM before SIGKILL')
  assert.ok(term.t >= start.t + 0.1, 'SIGTERM must be sent at the stall deadline, not immediately after start')
  assert.equal(isAlive(start.pid), false, 'SIGKILL after grace must terminate the ignored SIGTERM helper')
})

test('VpnSource action stall sends SIGTERM first and SIGKILL only after the grace period', { skip: QML_SKIP || false }, async () => {
  h.reset()
  writeFakeHelper(h, 'island-vpn', FAKE_VPN_QML_HELPER)
  const qml = probeQml(`
  VpnSource {
    id: vpn
    active: false
    enabled: true
    interval: 60000
    actionTimeoutMs: 180
    actionKillGraceMs: 420
  }

  Timer {
    interval: 15
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        vpn.active = true
        win.stage = "waitLoaded"
        return
      }
      if (win.stage === "waitLoaded") {
        if (!vpn.loaded || vpn.providers.length === 0) return
        win.probe("loaded", { providers: vpn.providers.length })
        vpn.connect("tailscale")
        win.markedAt = Date.now()
        win.stage = "waitStall"
        return
      }
      if (win.stage === "waitStall") {
        if (vpn.actionError === "") return
        win.probe("atTimeout", {
          running: vpn.actionRunning,
          error: vpn.actionError,
          busyProvider: vpn.busyProvider,
          sinceStart: Date.now() - win.markedAt
        })
        win.markedAt = Date.now()
        win.stage = "waitGrace"
        return
      }
      if (win.stage === "waitGrace") {
        if (vpn.actionRunning) return
        win.probe("afterGrace", {
          running: vpn.actionRunning,
          error: vpn.actionError,
          busyProvider: vpn.busyProvider,
          elapsed: Date.now() - win.markedAt
        })
        win.stage = "done"
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml)
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.atTimeout.running, true, 'SIGTERM at stall must not synchronously clear the process')
  assert.match(probes.atTimeout.error, /timed out/)
  assert.equal(probes.atTimeout.busyProvider, '')
  assert.ok(probes.atTimeout.sinceStart >= 120, `stall fired too early: ${probes.atTimeout.sinceStart}ms`)
  assert.equal(probes.afterGrace.running, false)
  assert.ok(probes.afterGrace.elapsed >= 300, `SIGKILL must wait for the grace period, took ${probes.afterGrace.elapsed}ms`)
  const events = readJsonLines(h.env.FAKE_PROC_LOG)
  const start = events.find(e => e.event === 'start')
  const term = events.find(e => e.event === 'sigterm')
  assert.ok(start, 'fake VPN action should have started')
  assert.ok(term, 'VPN action helper must receive SIGTERM before SIGKILL')
  assert.ok(term.t >= start.t + 0.1, 'SIGTERM must be sent at the stall deadline, not immediately after start')
  assert.equal(isAlive(start.pid), false, 'SIGKILL after grace must terminate the ignored SIGTERM helper')
})

test('DrivesSource restarts a failed watcher with backoff, recovers, and does not restart after disable', { skip: QML_SKIP || false }, async () => {
  h.reset()
  writeFakeHelper(h, 'island-disks', FAKE_DISKS_QML_HELPER)
  const qml = probeQml(`
  DrivesSource {
    id: drives
    active: true
    enabled: true
    watchBackoffMinMs: 180
    watchBackoffMaxMs: 720
    watchStableMs: 10000
  }

  Timer {
    interval: 15
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        win.stage = "waitRecovered"
        return
      }
      if (win.stage === "waitRecovered") {
        if (!drives.watching || !drives.loaded) return
        win.probe("recovered", {
          watching: drives.watching,
          watchToken: drives.watchToken,
          backoffMs: drives.watchBackoffMs
        })
        drives.enabled = false
        win.stage = "afterDisable"
        win.markedAt = Date.now()
        return
      }
      if (win.stage === "afterDisable") {
        if (Date.now() - win.markedAt < 900) return
        win.probe("afterDisable", {
          watching: drives.watching,
          enabled: drives.enabled,
          watchToken: drives.watchToken
        })
        win.stage = "done"
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml, { FAKE_WATCH_MODE: 'recover' })
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.recovered.watching, true)
  assert.equal(probes.recovered.watchToken, 3, 'two failed watchers must be retried until the third stays up')
  assert.equal(probes.afterDisable.watching, false)
  assert.equal(probes.afterDisable.watchToken, probes.recovered.watchToken + 1, 'disable should invalidate the watcher token once and launch nothing else')
  const events = readJsonLines(h.env.FAKE_WATCH_LOG)
  const starts = events.filter(e => e.event === 'watch-start')
  assert.equal(starts.length, 3, 'watcher starts should stay at three after disable')
  assert.ok(starts[0].t <= starts[1].t && starts[1].t < starts[2].t)
  assert.ok(starts[1].t - starts[0].t >= 0.12, 'first retry should wait for the minimum backoff')
  assert.ok(starts[2].t - starts[1].t >= 0.25, 'second retry should wait for doubled backoff')
  assert.ok(events.some(e => e.event === 'watch-stop'), 'disabling should stop the live watcher')
})

test('DrivesSource resets watcher backoff after a stable run', { skip: QML_SKIP || false }, async () => {
  h.reset()
  writeFakeHelper(h, 'island-disks', FAKE_DISKS_QML_HELPER)
  const qml = probeQml(`
  DrivesSource {
    id: drives
    active: true
    enabled: true
    watchBackoffMinMs: 120
    watchBackoffMaxMs: 480
    watchStableMs: 150
  }

  Timer {
    interval: 15
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === "start") {
        win.stage = "waitThird"
        return
      }
      if (win.stage === "waitThird") {
        if (drives.watchToken < 3) return
        win.stage = "settle"
        win.markedAt = Date.now()
        return
      }
      if (win.stage === "settle") {
        if (Date.now() - win.markedAt < 100) return
        win.probe("third", {
          watchToken: drives.watchToken,
          backoffMs: drives.watchBackoffMs,
          watching: drives.watching
        })
        drives.enabled = false
        win.stage = "finish"
        win.markedAt = Date.now()
        return
      }
      if (win.stage === "finish") {
        if (Date.now() - win.markedAt < 120) return
        win.stage = "done"
        win.probe("DONE", true)
        Qt.quit()
      }
    }
  }
`)
  const { probes, output } = h.run(qml, { FAKE_WATCH_MODE: 'stable', FAKE_WATCH_RUN_MS: '220' })
  assert.equal(probes.ERROR, undefined, output)
  assert.equal(probes.third.watchToken, 3)
  assert.equal(probes.third.backoffMs, 240, 'stable run should reset backoff to minimum then advance one step')
  const events = readJsonLines(h.env.FAKE_WATCH_LOG)
  assert.ok(events.filter(e => e.event === 'watch-start').length >= 3)
  assert.ok(events.some(e => e.event === 'watch-exit' && e.n === 2), 'second watcher should have run long enough to count as stable')
})

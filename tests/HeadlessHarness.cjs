// Isolated Quickshell + sway harness for live theme and multi-display QA.
// Everything runs under a temporary HOME and headless compositor.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

const repoRoot = path.resolve(__dirname, '..')
const commonsDir = '/usr/share/omarchy/shell/Commons'

function commandExists(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim() !== ''
}

const skipReason = !commandExists('quickshell')
  ? 'quickshell is not installed'
  : (!commandExists('sway') ? 'sway is not installed'
    : (!fs.existsSync(commonsDir) ? 'omarchy shell Commons is not installed' : ''))

function prepareConfig(tmp, withBin) {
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
  if (withBin) fs.cpSync(path.join(repoRoot, 'bin'), path.join(dirs.config, 'bin'), { recursive: true })
  fs.symlinkSync(commonsDir, path.join(dirs.config, 'Commons'), 'dir')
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

function writeSwayConfig(tmp, outputs) {
  const conf = path.join(tmp, 'sway.conf')
  const lines = (outputs || ['output HEADLESS-1 resolution 1728x1117 pos 0 0 scale 1'])
  lines.push('exec_always true')
  fs.writeFileSync(conf, lines.join('\n') + '\n')
  return conf
}

async function startSway(tmp, dirs, env, outputs) {
  const conf = writeSwayConfig(tmp, outputs)
  const out = fs.openSync(path.join(dirs.logs, 'sway.log'), 'w')
  const err = fs.openSync(path.join(dirs.logs, 'sway.err'), 'w')
  const sway = spawn('sway', ['-c', conf], { env, stdio: ['ignore', out, err] })
  fs.closeSync(out)
  fs.closeSync(err)
  const ready = await waitFor(() => fs.existsSync(path.join(dirs.runtime, 'wayland-1')) &&
    fs.readdirSync(dirs.runtime).some(n => n.startsWith('sway-ipc.') && n.endsWith('.sock')), 6000)
  if (!ready) {
    try { sway.kill('SIGKILL') } catch (_) {}
    const stderr = fs.existsSync(path.join(dirs.logs, 'sway.err'))
      ? fs.readFileSync(path.join(dirs.logs, 'sway.err'), 'utf8') : ''
    throw new Error('headless sway did not start: ' + stderr.slice(-1000))
  }
  const socket = fs.readdirSync(dirs.runtime)
    .find(n => n.startsWith('sway-ipc.') && n.endsWith('.sock'))
  env.SWAYSOCK = path.join(dirs.runtime, socket)
  env.WAYLAND_DISPLAY = 'wayland-1'
  return sway
}

async function stopSway(sway) {
  try { sway.kill('SIGTERM') } catch (_) {}
  await waitFor(() => sway.exitCode !== null || sway.signalCode !== null, 2000)
  try { sway.kill('SIGKILL') } catch (_) {}
}

function swayMsg(env, args) {
  const r = spawnSync('swaymsg', args, { env, encoding: 'utf8', timeout: 8000 })
  if (r.status !== 0) throw new Error('swaymsg failed: ' + (r.stderr || r.stdout))
  return r.stdout
}

function parseProbes(text) {
  const clean = String(text || '').replace(/\x1b\[[0-9;]*m/g, '')
  const probes = {}
  for (const line of clean.split(/\r?\n/)) {
    const m = line.match(/PROBE:([^:]+):(.*)$/)
    if (!m) continue
    let value = m[2]
    try { value = JSON.parse(value) } catch (_) {}
    probes[m[1]] = value
  }
  return { probes, clean }
}

function assertProbeDone(res, clean) {
  if (res.error) throw new Error('quickshell failed to run: ' + res.error.message + '\n' + clean.slice(-3000))
  if (res.status !== 0) {
    throw new Error('quickshell probe failed (status ' + res.status + ', signal ' + res.signal + ')\n' + clean.slice(-5000))
  }
}

function runQml(dirs, env, qml, timeout) {
  const file = path.join(dirs.config, 'shell.qml')
  fs.writeFileSync(file, qml)
  const res = runIsolatedSync('quickshell', ['-n', '-p', file], {
    env, encoding: 'utf8', timeout: timeout || 20000, maxBuffer: 8 * 1024 * 1024
  })
  const { probes, clean } = parseProbes(`${res.stdout || ''}\n${res.stderr || ''}`)
  assertProbeDone(res, clean)
  if (probes.DONE !== true) throw new Error('quickshell probe did not finish\n' + clean.slice(-5000))
  return { probes, clean, raw: `${res.stdout || ''}\n${res.stderr || ''}` }
}

module.exports = {
  repoRoot, commonsDir, commandExists, skipReason, prepareConfig, baseEnv,
  sleep, waitFor, writeSwayConfig, startSway, stopSway, swayMsg,
  parseProbes, assertProbeDone, runQml
}

'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')

const helper = path.join(__dirname, '..', 'bin', 'island-vpn')
const PYTHON = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim()

const TS_RUNNING = {
  Version: '1.104.7',
  TUN: true,
  BackendState: 'Running',
  HaveNodeKey: true,
  Self: { HostName: 'omarchy-max', DNSName: 'omarchy-max.tailaf1559.ts.net.', Online: true },
  Health: [],
  Created: '2026-12-29T10:00:00Z',
  Uptime: '2 hours'
}
const TS_STOPPED = {
  BackendState: 'Stopped',
  HaveNodeKey: true,
  Self: { HostName: 'omarchy-max', DNSName: 'omarchy-max.tailaf1559.ts.net.' },
  Uptime: 'ignored'
}
const TS_NEEDS_LOGIN = { BackendState: 'NeedsLogin', HaveNodeKey: false, AuthURL: 'https://login.example' }
const TS_STOPPED_NO_KEY = { BackendState: 'Stopped', HaveNodeKey: false, Self: { HostName: 'ghost' } }

const PREAMBLE = `import json, os, sys
argv = sys.argv[1:]
name = os.path.basename(sys.argv[0])
log = os.environ.get("ISLAND_TEST_LOG")
if log:
    with open(log, "a", encoding="utf-8") as f:
        f.write(json.dumps({"cmd": name, "argv": argv}) + "\\n")
`

function makeEnv(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-vpn-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin)
  const log = path.join(dir, 'calls.log')
  return { dir, bin, log, env: { ...process.env, PATH: bin, ISLAND_TEST_LOG: log } }
}

function fake(dir, bin, name, body) {
  const file = path.join(bin, name)
  fs.writeFileSync(file, `#!${PYTHON}\n` + PREAMBLE + body + '\n', { mode: 0o755 })
  fs.chmodSync(file, 0o755)
  return file
}

function fixture(dir, name, value) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
  return file
}

function run(env, args) {
  const res = spawnSync(PYTHON, [helper, ...args], { env, encoding: 'utf8' })
  let json = null
  try { json = JSON.parse(res.stdout) } catch (e) {}
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json }
}

function calls(log) {
  if (!fs.existsSync(log)) return []
  return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
}

function clearLog(log) {
  if (fs.existsSync(log)) fs.unlinkSync(log)
}

function assertNoEscalation(log) {
  const banned = /^(sudo|sudoedit|doas|pkexec|su|run0)$/
  for (const call of calls(log)) {
    assert.equal(banned.test(call.cmd), false, `unexpected escalation command ${call.cmd}`)
    assert.equal(call.argv.includes('-c'), false)
    for (const arg of call.argv) assert.equal(banned.test(arg), false, `unexpected escalation arg ${arg}`)
  }
}

function keyNames(value, out = []) {
  if (Array.isArray(value)) for (const item of value) keyNames(item, out)
  else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      out.push(key)
      keyNames(value[key], out)
    }
  }
  return out
}

function assertNoDuration(json) {
  const banned = new Set(['uptime', 'duration', 'elapsed', 'since', 'connectedAt', 'connectedSince', 'startedAt'])
  for (const key of keyNames(json)) assert.equal(banned.has(key), false, `unexpected duration field ${key}`)
  assert.equal(/uptime|duration|elapsed/i.test(JSON.stringify(json)), false)
}

test('absent providers produce no rows, no errors, and no commands', (t) => {
  const { env, log } = makeEnv(t)
  const status = run(env, ['status'])
  assert.equal(status.status, 0)
  assert.deepEqual(status.json, { providers: [], errors: [] })
  assert.deepEqual(calls(log), [])

  const action = run(env, ['connect', 'tailscale'])
  assert.equal(action.status, 1)
  assert.equal(action.json.ok, false)
  assert.equal(action.json.code, 'unavailable')
  assert.equal(action.json.providers.length, 0)
  assert.equal(action.json.errors.length, 0)
  assert.match(action.json.error, /Tailscale is not available/)
  assert.deepEqual(calls(log), [])
})

test('helper accepts injected command paths without PATH discovery', (t) => {
  const { dir, env, log } = makeEnv(t)
  const tools = path.join(dir, 'tools')
  fs.mkdirSync(tools)
  const statusFile = fixture(dir, 'ts.json', TS_RUNNING)
  const ts = fake(dir, tools, 'tailscale', `
if argv == ["status", "--json"]:
    sys.stdout.write(open(${JSON.stringify(statusFile)}, encoding="utf-8").read())
    sys.exit(0)
sys.exit(3)
`)
  const res = run(env, ['--tailscale', ts, '--nordvpn', path.join(tools, 'missing-nordvpn'), 'status'])
  assert.equal(res.status, 0)
  assert.deepEqual(res.json.providers, [{ id: 'tailscale', name: 'Tailscale', state: 'connected', server: 'omarchy-max' }])
  assert.deepEqual(res.json.errors, [])
  assert.deepEqual(calls(log), [{ cmd: 'tailscale', argv: ['status', '--json'] }])
})

test('tailscale running JSON renders state and device name with no duration', (t) => {
  const { dir, bin, env, log } = makeEnv(t)
  const statusFile = fixture(dir, 'ts.json', TS_RUNNING)
  fake(dir, bin, 'tailscale', `
if argv == ["status", "--json"]:
    sys.stdout.write(open(${JSON.stringify(statusFile)}, encoding="utf-8").read())
    sys.exit(0)
sys.exit(3)
`)
  const res = run(env, ['status'])
  assert.equal(res.status, 0)
  assert.deepEqual(res.json, {
    providers: [{ id: 'tailscale', name: 'Tailscale', state: 'connected', server: 'omarchy-max' }],
    errors: []
  })
  assert.deepEqual(Object.keys(res.json.providers[0]).sort(), ['id', 'name', 'server', 'state'])
  assertNoDuration(res.json)
  assert.deepEqual(calls(log), [{ cmd: 'tailscale', argv: ['status', '--json'] }])
})

test('tailscale stopped node connects only when configured and status is re-read', (t) => {
  const { dir, bin, env, log } = makeEnv(t)
  const stateFile = fixture(dir, 'ts-state.json', TS_STOPPED)
  const runningFile = fixture(dir, 'ts-running.json', TS_RUNNING)
  fake(dir, bin, 'tailscale', `
state_file = ${JSON.stringify(stateFile)}
running_file = ${JSON.stringify(runningFile)}
if argv == ["status", "--json"]:
    sys.stdout.write(open(state_file, encoding="utf-8").read())
    sys.exit(0)
if argv == ["up"]:
    import shutil
    shutil.copyfile(running_file, state_file)
    sys.exit(0)
sys.exit(3)
`)
  const status = run(env, ['status'])
  assert.equal(status.status, 0)
  assert.deepEqual(status.json.providers, [{ id: 'tailscale', name: 'Tailscale', state: 'disconnected', server: 'omarchy-max' }])
  assert.deepEqual(status.json.errors, [])

  clearLog(log)
  const res = run(env, ['connect', 'tailscale'])
  assert.equal(res.status, 0)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.action, 'connect')
  assert.equal(res.json.provider, 'tailscale')
  assert.equal(res.json.code, '')
  assert.equal(res.json.error, '')
  assert.deepEqual(res.json.providers, [{ id: 'tailscale', name: 'Tailscale', state: 'connected', server: 'omarchy-max' }])
  assert.deepEqual(res.json.errors, [])
  assert.deepEqual(calls(log).map(c => [c.cmd, c.argv]), [
    ['tailscale', ['status', '--json']],
    ['tailscale', ['up']],
    ['tailscale', ['status', '--json']]
  ])
  assertNoEscalation(log)
})

test('tailscale stopped without a node key or needing login is omitted and cannot connect', (t) => {
  for (const body of [TS_STOPPED_NO_KEY, TS_NEEDS_LOGIN]) {
    const { dir, bin, env, log } = makeEnv(t)
    const statusFile = fixture(dir, 'ts.json', body)
    fake(dir, bin, 'tailscale', `
if argv == ["status", "--json"]:
    sys.stdout.write(open(${JSON.stringify(statusFile)}, encoding="utf-8").read())
    sys.exit(0)
sys.exit(3)
`)
    const status = run(env, ['status'])
    assert.equal(status.status, 0)
    assert.deepEqual(status.json, { providers: [], errors: [] })

    const action = run(env, ['connect', 'tailscale'])
    assert.equal(action.status, 1)
    assert.equal(action.json.ok, false)
    assert.equal(action.json.code, 'unavailable')
    assert.equal(action.json.providers.length, 0)
    assert.equal(action.json.errors.length, 0)
    assert.equal(calls(log).some(c => c.argv.includes('up')), false)
  }
})

test('successful connect that leaves state stopped reports the re-read state', (t) => {
  const { dir, bin, env, log } = makeEnv(t)
  const stateFile = fixture(dir, 'ts-state.json', TS_STOPPED)
  fake(dir, bin, 'tailscale', `
state_file = ${JSON.stringify(stateFile)}
if argv == ["status", "--json"]:
    sys.stdout.write(open(state_file, encoding="utf-8").read())
    sys.exit(0)
if argv == ["up"]:
    sys.exit(0)
sys.exit(3)
`)
  const res = run(env, ['connect', 'tailscale'])
  assert.equal(res.status, 0)
  assert.equal(res.json.ok, true)
  assert.deepEqual(res.json.providers, [{ id: 'tailscale', name: 'Tailscale', state: 'disconnected', server: 'omarchy-max' }])
  assert.equal(calls(log).filter(c => c.argv.join(' ') === 'up').length, 1)
  assert.equal(calls(log).filter(c => c.argv.join(' ') === 'status --json').length, 2)
})

test('tailscale disconnect runs down with fixed argv and re-reads stopped state', (t) => {
  const { dir, bin, env, log } = makeEnv(t)
  const stateFile = fixture(dir, 'ts-state.json', TS_RUNNING)
  const stoppedFile = fixture(dir, 'ts-stopped.json', TS_STOPPED)
  fake(dir, bin, 'tailscale', `
state_file = ${JSON.stringify(stateFile)}
stopped_file = ${JSON.stringify(stoppedFile)}
if argv == ["status", "--json"]:
    sys.stdout.write(open(state_file, encoding="utf-8").read())
    sys.exit(0)
if argv == ["down"]:
    import shutil
    shutil.copyfile(stopped_file, state_file)
    sys.exit(0)
sys.exit(3)
`)
  const res = run(env, ['disconnect', 'tailscale'])
  assert.equal(res.status, 0)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.action, 'disconnect')
  assert.deepEqual(res.json.providers, [{ id: 'tailscale', name: 'Tailscale', state: 'disconnected', server: 'omarchy-max' }])
  assert.deepEqual(calls(log).map(c => [c.cmd, c.argv]), [
    ['tailscale', ['status', '--json']],
    ['tailscale', ['down']],
    ['tailscale', ['status', '--json']]
  ])
  assertNoEscalation(log)
})

test('tailscale read permission failure is visible and hides the row', (t) => {
  const { dir, bin, env } = makeEnv(t)
  fake(dir, bin, 'tailscale', `
sys.stderr.write("Access denied: checkprefs access denied\\nUse 'sudo tailscale set --operator=$USER' once.\\n")
sys.exit(1)
`)
  const res = run(env, ['status'])
  assert.equal(res.status, 0)
  assert.deepEqual(res.json.providers, [])
  assert.equal(res.json.errors.length, 1)
  assert.equal(res.json.errors[0].provider, 'tailscale')
  assert.equal(res.json.errors[0].code, 'permission')
  assert.match(res.json.errors[0].message, /Access denied/)
})

test('tailscale connect permission failure stays visible and state stays disconnected', (t) => {
  const { dir, bin, env, log } = makeEnv(t)
  const stateFile = fixture(dir, 'ts-state.json', TS_STOPPED)
  fake(dir, bin, 'tailscale', `
state_file = ${JSON.stringify(stateFile)}
if argv == ["status", "--json"]:
    sys.stdout.write(open(state_file, encoding="utf-8").read())
    sys.exit(0)
if argv == ["up"]:
    sys.stderr.write("Access denied: checkprefs access denied\\nUse 'sudo tailscale set --operator=$USER' once.\\n")
    sys.exit(1)
sys.exit(3)
`)
  const res = run(env, ['connect', 'tailscale'])
  assert.equal(res.status, 1)
  assert.equal(res.json.ok, false)
  assert.equal(res.json.code, 'permission')
  assert.match(res.json.error, /Access denied/)
  assert.deepEqual(res.json.providers, [{ id: 'tailscale', name: 'Tailscale', state: 'disconnected', server: 'omarchy-max' }])
  assert.deepEqual(calls(log).map(c => [c.cmd, c.argv]), [
    ['tailscale', ['status', '--json']],
    ['tailscale', ['up']],
    ['tailscale', ['status', '--json']]
  ])
  assertNoEscalation(log)
})

test('malformed provider output is omitted with explicit errors', (t) => {
  const { dir, bin, env } = makeEnv(t)
  fake(dir, bin, 'tailscale', `
sys.stdout.write("not json")
sys.exit(0)
`)
  fake(dir, bin, 'nordvpn', `
sys.stdout.write("Status: Exploded\\nUptime: 3 hours\\n")
sys.exit(0)
`)
  const res = run(env, ['status'])
  assert.equal(res.status, 0)
  assert.deepEqual(res.json.providers, [])
  assert.deepEqual(res.json.errors.map(e => [e.provider, e.code]), [
    ['tailscale', 'malformed'],
    ['nordvpn', 'malformed']
  ])
  assertNoDuration(res.json)
})

test('nordvpn connected reports the provider server and disconnected has none', (t) => {
  const { dir, bin, env, log } = makeEnv(t)
  const stateFile = fixture(dir, 'nv-state.txt', 'Status: Connected\nHostname: us9367.nordvpn.com\nIP: 1.2.3.4\nUptime: 2 hours 30 minutes\n')
  fake(dir, bin, 'nordvpn', `
state_file = ${JSON.stringify(stateFile)}
if argv == ["status"]:
    sys.stdout.write(open(state_file, encoding="utf-8").read())
    sys.exit(0)
sys.exit(3)
`)
  let res = run(env, ['status'])
  assert.equal(res.status, 0)
  assert.deepEqual(res.json, {
    providers: [{ id: 'nordvpn', name: 'NordVPN', state: 'connected', server: 'us9367.nordvpn.com' }],
    errors: []
  })
  assertNoDuration(res.json)
  assert.deepEqual(calls(log), [{ cmd: 'nordvpn', argv: ['status'] }])

  clearLog(log)
  fs.writeFileSync(stateFile, 'Status: Disconnected\n')
  res = run(env, ['status'])
  assert.deepEqual(res.json.providers, [{ id: 'nordvpn', name: 'NordVPN', state: 'disconnected', server: '' }])

  fs.writeFileSync(stateFile, 'Status: Connected\nCurrent server: us8688.nordvpn.com\n')
  res = run(env, ['status'])
  assert.equal(res.json.providers[0].server, 'us8688.nordvpn.com')
})

test('nordvpn unauthenticated hides the provider and refuses connect without running it', (t) => {
  const { dir, bin, env, log } = makeEnv(t)
  fake(dir, bin, 'nordvpn', `
sys.stderr.write("You are not logged in.\\n")
sys.exit(1)
`)
  let res = run(env, ['status'])
  assert.equal(res.status, 0)
  assert.deepEqual(res.json, { providers: [], errors: [] })

  clearLog(log)
  res = run(env, ['connect', 'nordvpn'])
  assert.equal(res.status, 1)
  assert.equal(res.json.ok, false)
  assert.equal(res.json.code, 'unavailable')
  assert.equal(res.json.providers.length, 0)
  assert.equal(res.json.errors.length, 0)
  assert.match(res.json.error, /NordVPN is not available/)
  assert.deepEqual(calls(log), [{ cmd: 'nordvpn', argv: ['status'] }])
})

test('nordvpn connect and disconnect run fixed argv, re-read state, and never escalate', (t) => {
  const { dir, bin, env, log } = makeEnv(t)
  const stateFile = fixture(dir, 'nv-state.txt', 'Status: Disconnected\n')
  const connectedFile = fixture(dir, 'nv-connected.txt', 'Status: Connected\nHostname: us9367.nordvpn.com\n')
  fake(dir, bin, 'nordvpn', `
state_file = ${JSON.stringify(stateFile)}
connected_file = ${JSON.stringify(connectedFile)}
if argv == ["status"]:
    sys.stdout.write(open(state_file, encoding="utf-8").read())
    sys.exit(0)
if argv == ["connect"]:
    import shutil
    shutil.copyfile(connected_file, state_file)
    sys.exit(0)
if argv == ["disconnect"]:
    with open(state_file, "w", encoding="utf-8") as f:
        f.write("Status: Disconnected\\n")
    sys.exit(0)
sys.exit(3)
`)
  let res = run(env, ['connect', 'nordvpn'])
  assert.equal(res.status, 0)
  assert.equal(res.json.ok, true)
  assert.deepEqual(res.json.providers, [{ id: 'nordvpn', name: 'NordVPN', state: 'connected', server: 'us9367.nordvpn.com' }])
  assert.deepEqual(calls(log).map(c => [c.cmd, c.argv]), [
    ['nordvpn', ['status']],
    ['nordvpn', ['connect']],
    ['nordvpn', ['status']]
  ])
  assertNoEscalation(log)

  clearLog(log)
  res = run(env, ['connect', 'nordvpn'])
  assert.equal(res.status, 1)
  assert.equal(res.json.ok, false)
  assert.equal(res.json.code, 'state')
  assert.deepEqual(calls(log).map(c => [c.cmd, c.argv]), [['nordvpn', ['status']]])

  clearLog(log)
  res = run(env, ['disconnect', 'nordvpn'])
  assert.equal(res.status, 0)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.action, 'disconnect')
  assert.deepEqual(res.json.providers, [{ id: 'nordvpn', name: 'NordVPN', state: 'disconnected', server: '' }])
  assert.deepEqual(calls(log).map(c => [c.cmd, c.argv]), [
    ['nordvpn', ['status']],
    ['nordvpn', ['disconnect']],
    ['nordvpn', ['status']]
  ])
  assertNoEscalation(log)
})

test('nordvpn permission failure connect stays visible and state stays disconnected', (t) => {
  const { dir, bin, env, log } = makeEnv(t)
  const stateFile = fixture(dir, 'nv-state.txt', 'Status: Disconnected\n')
  fake(dir, bin, 'nordvpn', `
state_file = ${JSON.stringify(stateFile)}
if argv == ["status"]:
    sys.stdout.write(open(state_file, encoding="utf-8").read())
    sys.exit(0)
if argv == ["connect"]:
    sys.stderr.write("Whoops! Permission denied accessing /run/nordvpn/nordvpnd.sock\\nPermission denied. Please grant necessary permissions before using the application by executing the following commands:\\nsudo usermod -aG nordvpn $USER\\n")
    sys.exit(1)
sys.exit(3)
`)
  const res = run(env, ['connect', 'nordvpn'])
  assert.equal(res.status, 1)
  assert.equal(res.json.ok, false)
  assert.equal(res.json.code, 'permission')
  assert.match(res.json.error, /Permission denied/)
  assert.match(res.json.error, /nordvpn/i)
  assert.deepEqual(res.json.providers, [{ id: 'nordvpn', name: 'NordVPN', state: 'disconnected', server: '' }])
  assert.deepEqual(calls(log).map(c => [c.cmd, c.argv]), [
    ['nordvpn', ['status']],
    ['nordvpn', ['connect']],
    ['nordvpn', ['status']]
  ])
  assertNoEscalation(log)
})

test('nordvpn read permission failure surfaces an explicit error without a row', (t) => {
  const { dir, bin, env } = makeEnv(t)
  fake(dir, bin, 'nordvpn', `
sys.stderr.write("Permission denied accessing /run/nordvpn/nordvpnd.sock\\n")
sys.exit(1)
`)
  const res = run(env, ['status'])
  assert.equal(res.status, 0)
  assert.deepEqual(res.json.providers, [])
  assert.deepEqual(res.json.errors.map(e => [e.provider, e.code]), [['nordvpn', 'permission']])
  assert.match(res.json.errors[0].message, /Permission denied/)
})

test('status reads both installed providers in fixed order without actions', (t) => {
  const { dir, bin, env, log } = makeEnv(t)
  const tsFile = fixture(dir, 'ts.json', TS_RUNNING)
  fake(dir, bin, 'tailscale', `
if argv == ["status", "--json"]:
    sys.stdout.write(open(${JSON.stringify(tsFile)}, encoding="utf-8").read())
    sys.exit(0)
sys.exit(3)
`)
  fake(dir, bin, 'nordvpn', `
if argv == ["status"]:
    sys.stdout.write("Status: Disconnected\\n")
    sys.exit(0)
sys.exit(3)
`)
  const res = run(env, ['status'])
  assert.equal(res.status, 0)
  assert.deepEqual(res.json.providers, [
    { id: 'tailscale', name: 'Tailscale', state: 'connected', server: 'omarchy-max' },
    { id: 'nordvpn', name: 'NordVPN', state: 'disconnected', server: '' }
  ])
  assert.deepEqual(calls(log).map(c => [c.cmd, c.argv]), [
    ['tailscale', ['status', '--json']],
    ['nordvpn', ['status']]
  ])
  assertNoEscalation(log)
})

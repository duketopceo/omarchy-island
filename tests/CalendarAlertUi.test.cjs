'use strict'

// Headless UI/runtime coverage for the calendar next-event alert producer,
// its Join/Dismiss controls, DND suppression, dismissal persistence, and the
// media action token. Every external helper is a temp-dir fake.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

const REPO = path.resolve(__dirname, '..')
const COMMONS = '/usr/share/omarchy/shell/Commons'

function commandExists(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim() !== ''
}
const SKIP = !commandExists('quickshell')
  ? 'quickshell is not installed'
  : (!commandExists('sway') ? 'sway is not installed'
    : (!fs.existsSync(COMMONS) ? 'omarchy shell Commons is not installed' : ''))

const NOW = new Date(2026, 11, 29, 10, 0, 0).getTime()
const MIN = 60 * 1000
const EVENT_START = NOW + 20 * MIN
const EVENT_END = EVENT_START + 30 * MIN
const GOOD_URL = 'https://meet.google.com/abc-defg-hij'

const FIXTURE = {
  source: 'test',
  events: [
    { id: 'ev-all', title: 'Holiday', start: NOW - 60 * MIN, end: NOW + 60 * MIN, allDay: true },
    { id: 'ev-standup', title: 'Standup', start: EVENT_START, end: EVENT_END,
      url: GOOD_URL, location: 'Room 4', allDay: false }
  ]
}

const FAKE_CAL = `#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
if (process.env.FAKE_CAL_LOG) fs.appendFileSync(process.env.FAKE_CAL_LOG, JSON.stringify(process.argv.slice(2)) + '\\n')
process.stdout.write(fs.readFileSync(process.env.FAKE_CAL_FIXTURE, 'utf8'))
`

const FAKE_XDG_OPEN = `#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
if (process.env.FAKE_OPEN_LOG) fs.appendFileSync(process.env.FAKE_OPEN_LOG, JSON.stringify(process.argv.slice(2)) + '\\n')
`

const FAKE_DND = `#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const args = process.argv.slice(2)
const stateFile = process.env.FAKE_DND_STATE
const log = process.env.FAKE_DND_LOG
if (log) fs.appendFileSync(log, JSON.stringify(args) + '\\n')
function read() { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch (_) { return { dnd: false } } }
function save(s) { fs.writeFileSync(stateFile, JSON.stringify(s)) }
if (args[0] !== 'notifications') process.exit(0)
if (args[1] === 'isDnd') { console.log(read().dnd ? 'on' : 'off'); process.exit(0) }
if (args[1] === 'setDnd' || args[1] === 'toggleDnd') {
  const s = read()
  if (args[1] === 'toggleDnd') s.dnd = !s.dnd
  else s.dnd = String(args[2] || '').toLowerCase() === 'on'
  save(s)
  console.log(s.dnd ? 'on' : 'off')
  process.exit(0)
}
process.exit(2)
`

const FAKE_PROBE = JSON.stringify({
  platform: { system: 'Linux', machine: 'aarch64' },
  tools: {
    wordink: false, 'herdr-app': false, 'snapdex-ctl': false, blip: false,
    cliphist: false, 'wl-copy': false, wpctl: false, tailscale: false, nordvpn: false,
    dayflow: false, 'notify-send': false, 'omarchy-capture-screenrecording': false,
    'omarchy-toggle-notification-silencing': false, 'omarchy-reminder': false,
    'omarchy-shell': true
  },
  cutouts: [], model: '', power: { batteries: [], backlights: [] }
})

function writeExec(file, text) {
  fs.writeFileSync(file, text)
  fs.chmodSync(file, 0o755)
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }

async function waitFor(fn, timeout) {
  const deadline = Date.now() + (timeout || 6000)
  while (Date.now() < deadline) {
    if (fn()) return true
    await sleep(25)
  }
  return fn()
}

function prepare(tmp, opts) {
  const dirs = {
    runtime: path.join(tmp, 'runtime'),
    home: path.join(tmp, 'home'),
    config: path.join(tmp, 'config'),
    bin: path.join(tmp, 'bin'),
    logs: path.join(tmp, 'logs')
  }
  for (const d of [dirs.runtime, dirs.config, dirs.bin, dirs.logs,
    path.join(dirs.home, '.config/omarchy'),
    path.join(dirs.home, '.local/state/omarchy/notifications'),
    path.join(dirs.home, '.local/state/omarchy-island'),
    path.join(dirs.home, '.cache')]) fs.mkdirSync(d, { recursive: true })
  for (const name of fs.readdirSync(REPO)) {
    if (!/\.(qml|js|json)$/.test(name)) continue
    fs.copyFileSync(path.join(REPO, name), path.join(dirs.config, name))
  }
  fs.cpSync(path.join(REPO, 'bin'), path.join(dirs.config, 'bin'), { recursive: true })
  fs.symlinkSync(COMMONS, path.join(dirs.config, 'Commons'), 'dir')

  writeExec(path.join(dirs.config, 'bin', 'island-probe'), `#!/bin/sh\ncat "$FAKE_PROBE_FIXTURE"\n`)
  writeExec(path.join(dirs.config, 'bin', 'island-calendar'), FAKE_CAL)
  writeExec(path.join(dirs.bin, 'omarchy-shell'), FAKE_DND)
  writeExec(path.join(dirs.bin, 'xdg-open'), FAKE_XDG_OPEN)

  const probeFile = path.join(tmp, 'probe.json')
  fs.writeFileSync(probeFile, FAKE_PROBE)
  const calFixture = path.join(tmp, 'calendar.json')
  const fixture = opts.fixture || FIXTURE
  fs.writeFileSync(calFixture, JSON.stringify(fixture))
  const dndState = path.join(tmp, 'dnd-state.json')
  fs.writeFileSync(dndState, JSON.stringify({ dnd: opts.dnd === true }))
  const openLog = path.join(dirs.logs, 'open.log')
  const calLog = path.join(dirs.logs, 'cal.log')
  const dndLog = path.join(dirs.logs, 'dnd.log')
  for (const f of [openLog, calLog, dndLog]) fs.writeFileSync(f, '')

  const settings = Object.assign({
    media: false, charging: false, privacy: false, bluetooth: false,
    hud: false, alerts: true, calendar: true, reminders: false,
    messages: false, shelf: false, lyrics: false, weekStart: 1,
    hideAllDay: false, driveActivity: false, vpnActivity: false
  }, opts.settings || {})
  fs.writeFileSync(path.join(dirs.home, '.config/omarchy/shell.json'), JSON.stringify({
    plugins: [Object.assign({ id: 'io.github.duketopceo.island' }, settings)]
  }))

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
    PATH: dirs.bin + path.delimiter + dirs.config + path.delimiter + process.env.PATH,
    FAKE_PROBE_FIXTURE: probeFile,
    FAKE_CAL_FIXTURE: calFixture,
    FAKE_CAL_LOG: calLog,
    FAKE_OPEN_LOG: openLog,
    FAKE_DND_STATE: dndState,
    FAKE_DND_LOG: dndLog
  })
  for (const key of ['DBUS_SESSION_BUS_ADDRESS', 'DBUS_SESSION_BUS_PID', 'DBUS_SESSION_BUS_WINDOWID',
    'DBUS_STARTER_ADDRESS', 'DBUS_STARTER_BUS_TYPE']) delete env[key]
  env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=' + path.join(dirs.runtime, 'no-session-bus')

  return { dirs, env, openLog, calLog, dndLog, dndState, fixture, calFixture }
}

async function startSway(tmp, dirs, env) {
  const conf = path.join(tmp, 'sway.conf')
  fs.writeFileSync(conf, 'output HEADLESS-1 resolution 1728x1117 pos 0 0 scale 1\nexec_always true\n')
  const out = fs.openSync(path.join(dirs.logs, 'sway.log'), 'w')
  const err = fs.openSync(path.join(dirs.logs, 'sway.err'), 'w')
  const sway = spawn('sway', ['-c', conf], { env, stdio: ['ignore', out, err] })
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
  const res = runIsolatedSync('quickshell', ['-n', '-p', file], {
    env, encoding: 'utf8', timeout: timeout || 30000, maxBuffer: 12 * 1024 * 1024
  })
  const clean = `${res.stdout || ''}\n${res.stderr || ''}`.replace(/\x1b\[[0-9;]*m/g, '')
  const probes = {}
  for (const line of clean.split(/\r?\n/)) {
    const m = line.match(/PROBE:([^:]+):(.*)$/)
    if (!m) continue
    let value = m[2]
    try { value = JSON.parse(value) } catch (_) {}
    probes[m[1]] = value
  }
  if (res.error) throw new Error('quickshell failed to run: ' + res.error.message + '\n' + clean.slice(-3000))
  if (res.status !== 0 || probes.DONE !== true) {
    throw new Error('quickshell probe failed (status ' + res.status + ', signal ' + res.signal + ')\n' + clean.slice(-7000))
  }
  return probes
}

function jsonLines(file) {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
}

const FULL_QML = String.raw`
import QtQuick 6.11
import Quickshell

Item {
  id: root
  width: 1728
  height: 1117

  property real nowMs: ${NOW}
  property real eventStart: ${EVENT_START}
  property real eventEnd: ${EVENT_END}
  property var checks: []
  property int failures: 0
  property int stage: 0
  property int wait: 0
  property bool finished: false
  property var win: null
  property var alertView: null
  property var sampleJoins: []
  property var sampleDismisses: []

  function check(ok, label) {
    checks.push({ ok: !!ok, label: label })
    if (!ok) failures++
    return !!ok
  }
  function finish() {
    if (finished) return
    finished = true
    console.log("PROBE:result:" + JSON.stringify({
      failures: failures, passed: checks.length - failures,
      failed: checks.filter(function(c) { return !c.ok })
    }))
    console.log("PROBE:DONE:true")
    Qt.quit()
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
  function hasText(item, label) { return root.collectTexts(item, []).indexOf(label) >= 0 }
  function nextStage(n) { root.stage = n; root.wait = 0 }

  Island {
    id: island
    shell: ({ updateEntryInline: function(id, e) { return true } })
    manifest: ({ id: "io.github.duketopceo.island" })
  }

  AlertView {
    id: sampleAlert
    x: 0
    y: 0
    width: 208
    height: 26
    alert: null
    onJoinRequested: function(url) { root.sampleJoins.push(url) }
    onDismissRequested: function(key) { root.sampleDismisses.push(key) }
  }

  Component.onCompleted: {
    var cal = island.calendarSource
    cal.frozen = true
    cal.now = root.nowMs
  }

  Timer {
    interval: 75
    repeat: true
    running: true
    onTriggered: {
      if (root.finished) return
      root.wait++
      if (root.wait > 220) {
        root.check(false, "timeout at stage " + root.stage)
        root.finish()
        return
      }
      try {
        var cal = island.calendarSource
        if (root.stage === 0) {
          if (island.shellText.length === 0 || !island.entryExists) return
          if (Quickshell.screens.length === 0) return
          if (!root.win) root.win = island.windowFor(Quickshell.screens[0].name)
          if (!root.win) return
          if (cal.loading || !cal.loaded || cal.events.length !== 2) return
          if (!island.dndKnown) return
          if (root.wait < 5) return
          root.check(island.settings.calendar === true, "calendar enabled")
          root.check(island.settings.alerts === true, "alerts enabled")
          root.check(island.alertModel.items.length === 0, "no alert before lead boundary")
          root.check(root.win.alertShown === null, "window compact before lead boundary")
          root.check(Object.keys(cal.alertedKeys).length === 0, "no event key consumed before lead")
          root.check(cal.activity.active === true, "calendar activity live before lead")
          cal.now = root.eventStart - 600000
          root.nextStage(1)
        } else if (root.stage === 1) {
          if (island.alertModel.items.length !== 1) return
          var item = island.alertModel.items[0]
          root.check(item.kind === "calendar", "alert kind calendar")
          root.check(item.key === "ev-standup", "alert key raw event key: " + item.key)
          root.check(item.title === "Standup", "alert title")
          root.check(Array.isArray(item.actions) && item.actions.length === 2, "alert carries join+dismiss actions")
          if (item.actions && item.actions.length === 2) {
            root.check(item.actions[0].action === "join" && item.actions[0].key === "ev-standup", "join keyed by raw event key")
            root.check(item.actions[0].url === ${JSON.stringify(GOOD_URL)}, "join URL allowlisted")
            root.check(item.actions[0].argv.length === 2 && item.actions[0].argv[0] === "xdg-open", "join argv")
            root.check(item.actions[1].action === "dismiss" && item.actions[1].key === "ev-standup", "dismiss keyed by raw event key")
          }
          var keys = Object.keys(cal.alertedKeys)
          root.check(keys.length === 1 && keys[0] === "ev-standup", "only timed event key consumed: " + JSON.stringify(keys))
          if (!root.win.alertShown) return
          if (!root.alertView) root.alertView = root.byName(root.win.contentItem, "alertView")
          if (!root.alertView) return
          var joinBtn = root.byName(root.alertView, "alertJoinButton")
          var dismissBtn = root.byName(root.alertView, "alertDismissButton")
          if (!joinBtn || !dismissBtn) return
          root.check(root.win.alertShown.key === "ev-standup", "window shows calendar alert")
          root.check(root.win.mode === "alert", "window mode alert: " + root.win.mode)
          root.check(root.alertView.calendarAlert === true, "AlertView calendar mode")
          root.check(joinBtn.visible === true, "Join button visible")
          root.check(dismissBtn.visible === true, "Dismiss button visible")
          root.check(root.hasText(joinBtn, "Join"), "Join label rendered")
          root.check(root.hasText(dismissBtn, "Dismiss"), "Dismiss label rendered")
          root.check(root.win.hotZoneTapEnabled === false, "hot-zone tap disabled while alert shown")
          joinBtn.clicked()
          root.nextStage(2)
        } else if (root.stage === 2) {
          if (root.wait < 4) return
          root.check(root.win.alertShown !== null, "Join keeps alert open")
          root.check(island.alertModel.items.length === 1, "Join does not consume alert")
          cal.now = root.eventStart - 540000
          cal.refresh()
          root.nextStage(3)
        } else if (root.stage === 3) {
          if (root.wait < 5) return
          root.check(island.alertModel.items.length === 1, "later poll does not duplicate alert")
          root.check(Object.keys(cal.alertedKeys).length === 1, "later poll does not re-fire producer")
          var dismissBtn2 = root.byName(root.alertView, "alertDismissButton")
          root.check(dismissBtn2 !== null && dismissBtn2.visible === true, "Dismiss still visible")
          dismissBtn2.clicked()
          root.nextStage(4)
        } else if (root.stage === 4) {
          if (island.alertModel.items.length !== 0) return
          if (root.win.alertShown !== null) return
          root.check(island.alertModel.dismissed["ev-standup"] === true, "dismiss stored by raw event key")
          root.check(root.win.mode === "compact", "window returns compact after dismiss")
          root.check(root.win.hotZoneTapEnabled === true, "hot-zone tap restored after alert")
          cal.now = root.eventStart - 480000
          cal.refresh()
          root.nextStage(5)
        } else if (root.stage === 5) {
          if (root.wait < 5) return
          root.check(island.alertModel.items.length === 0, "refresh after dismiss keeps alert dismissed")
          root.check(root.win.alertShown === null, "refresh after dismiss shows nothing")
          root.check(island.alertModel.dismissed["ev-standup"] === true, "dismissal persists across refresh")
          root.check(Object.keys(cal.alertedKeys).length === 1, "refresh does not re-fire event")
          cal.now = root.eventEnd + 60000
          cal.refresh()
          root.nextStage(6)
        } else if (root.stage === 6) {
          if (root.wait < 5) return
          root.check(island.alertModel.items.length === 0, "expired event does not re-alert")
          root.check(root.win.alertShown === null, "expired event keeps window compact")
          root.check(Object.keys(cal.alertedKeys).length === 1, "expiry leaves single consumed key")
          root.check(island.act("media", "toggle", 0) === "invalid", "refused media toggle returns invalid")
          root.check(island.act("media", "next", 0) === "invalid", "refused media next returns invalid")
          root.check(island.act("bogus", "x", 0) === "unknown", "unknown class token unchanged")
          sampleAlert.alert = {
            kind: "calendar", title: "Standup", detail: "10:20 - 10:50", glyph: "g", key: "ev-standup",
            actions: [
              { action: "join", key: "ev-standup", url: ${JSON.stringify(GOOD_URL)}, argv: ["xdg-open", ${JSON.stringify(GOOD_URL)}] },
              { action: "dismiss", key: "ev-standup" }
            ]
          }
          root.nextStage(7)
        } else if (root.stage === 7) {
          if (root.wait < 3) return
          var sj = root.byName(sampleAlert, "alertJoinButton")
          var sd = root.byName(sampleAlert, "alertDismissButton")
          root.check(sj !== null && sj.visible === true, "sample calendar Join visible")
          root.check(sd !== null && sd.visible === true, "sample calendar Dismiss visible")
          root.check(root.hasText(sj, "Join") && root.hasText(sd, "Dismiss"), "sample labels")
          sj.clicked()
          sd.clicked()
          root.check(root.sampleJoins.length === 1 && root.sampleJoins[0] === ${JSON.stringify(GOOD_URL)}, "sample Join emits URL")
          root.check(root.sampleDismisses.length === 1 && root.sampleDismisses[0] === "ev-standup", "sample Dismiss emits raw key")
          sampleAlert.alert = {
            kind: "calendar", title: "Call", detail: "11:00 - 11:30", glyph: "g", key: "ev-bad",
            actions: [{ action: "dismiss", key: "ev-bad" }]
          }
          root.nextStage(8)
        } else if (root.stage === 8) {
          if (root.wait < 3) return
          var sj2 = root.byName(sampleAlert, "alertJoinButton")
          var sd2 = root.byName(sampleAlert, "alertDismissButton")
          root.check(sampleAlert.canJoin === false && sampleAlert.canDismiss === true, "invalid URL allows dismiss only")
          root.check(sj2 !== null && sj2.visible === false, "invalid URL hides Join")
          root.check(sd2 !== null && sd2.visible === true, "invalid URL keeps Dismiss")
          sampleAlert.alert = { kind: "mic", title: "Mic muted", detail: "Microphone off", glyph: "", key: "mic:1" }
          root.nextStage(9)
        } else if (root.stage === 9) {
          if (root.wait < 3) return
          var sj3 = root.byName(sampleAlert, "alertJoinButton")
          var sd3 = root.byName(sampleAlert, "alertDismissButton")
          root.check(sampleAlert.hasActions === false, "non-calendar has no actions")
          root.check(sj3 !== null && sj3.visible === false, "non-calendar hides Join")
          root.check(sd3 !== null && sd3.visible === false, "non-calendar hides Dismiss")
          var tx = root.collectTexts(sampleAlert, [])
          root.check(tx.indexOf("Mic muted") >= 0 && tx.indexOf("Microphone off") >= 0, "non-calendar detail unchanged")
          root.check(tx.indexOf("Join") < 0 && tx.indexOf("Dismiss") < 0, "non-calendar renders no action labels")
          root.finish()
        }
      } catch (e) {
        root.check(false, "exception: " + String(e))
        root.finish()
      }
    }
  }
}
`

test('calendar alert fires once at lead boundary, wires Join/Dismiss, persists dismissal, and media refuses invalid', { skip: SKIP || false, timeout: 45000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-calendar-alert-'))
  let sway = null
  try {
    const h = prepare(tmp, { dnd: false, settings: { media: false } })
    sway = await startSway(tmp, h.dirs, h.env)
    const probes = runQml(h.dirs, h.env, FULL_QML, 32000)
    const result = probes.result
    assert.ok(result, 'missing probe result')
    assert.equal(result.failures, 0, JSON.stringify(result.failed, null, 2))
    assert.ok(result.passed >= 45, 'expected broad alert checks, got ' + result.passed)
    const opened = jsonLines(h.openLog)
    assert.deepEqual(opened[0], [GOOD_URL], 'Join opens the allowlisted URL through xdg-open')
    assert.equal(opened.length, 1, 'Join clicked once opened once')
  } finally {
    if (sway) await stopSway(sway)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

const DND_FIXTURE = {
  source: 'test',
  events: [
    { id: 'ev-dnd', title: 'Focus Review', start: NOW + 5 * MIN, end: NOW + 40 * MIN,
      url: 'https://meet.google.com/abc-defg-hij', allDay: false }
  ]
}

const DND_QML = String.raw`
import QtQuick 6.11
import Quickshell

Item {
  id: root
  width: 1728
  height: 1117

  property real nowMs: ${NOW}
  property real eventEnd: ${NOW + 40 * MIN}
  property var checks: []
  property int failures: 0
  property int stage: 0
  property int wait: 0
  property bool finished: false
  property var win: null

  function check(ok, label) {
    checks.push({ ok: !!ok, label: label })
    if (!ok) failures++
    return !!ok
  }
  function finish() {
    if (finished) return
    finished = true
    console.log("PROBE:result:" + JSON.stringify({
      failures: failures, passed: checks.length - failures,
      failed: checks.filter(function(c) { return !c.ok })
    }))
    console.log("PROBE:DONE:true")
    Qt.quit()
  }
  function nextStage(n) { root.stage = n; root.wait = 0 }

  Island {
    id: island
    shell: ({ updateEntryInline: function(id, e) { return true } })
    manifest: ({ id: "io.github.duketopceo.island" })
  }

  Component.onCompleted: {
    var cal = island.calendarSource
    cal.frozen = true
    cal.now = root.nowMs
  }

  Timer {
    interval: 75
    repeat: true
    running: true
    onTriggered: {
      if (root.finished) return
      root.wait++
      if (root.wait > 220) {
        var calDiag = island.calendarSource
        root.check(false, "timeout at stage " + root.stage + " " + JSON.stringify({
          loading: calDiag.loading, loaded: calDiag.loaded, events: calDiag.events.length,
          keys: Object.keys(calDiag.alertedKeys), dndKnown: island.dndKnown, dndOn: island.dndOn,
          dismissed: island.alertModel.dismissed, items: island.alertModel.items.length,
          win: root.win ? !!root.win : false, shell: island.shellText.length,
          entry: island.entryExists, screens: Quickshell.screens.length,
          activity: calDiag.activity ? calDiag.activity.active : null
        }))
        root.finish()
        return
      }
      try {
        var cal = island.calendarSource
        if (root.stage === 0) {
          if (island.shellText.length === 0 || !island.entryExists) return
          if (Quickshell.screens.length === 0) return
          if (!root.win) root.win = island.windowFor(Quickshell.screens[0].name)
          if (!root.win) return
          if (cal.loading || !cal.loaded || cal.events.length !== 1) return
          if (!island.dndKnown) return
          if (island.alertModel.dismissed["ev-dnd"] !== true) return
          root.check(island.dndOn === true, "DND reconciled on")
          root.check(island.alertModel.items.length === 0, "DND suppresses transient alert")
          root.check(root.win.alertShown === null, "DND keeps alert window hidden")
          root.check(cal.activity.active === true, "calendar activity stays live under DND")
          var keys = Object.keys(cal.alertedKeys)
          root.check(keys.length === 1 && keys[0] === "ev-dnd", "DND consumes event key once")
          root.check(island.toggleDnd() === true, "DND toggle accepted")
          root.nextStage(1)
        } else if (root.stage === 1) {
          if (!island.dndKnown || island.dndOn !== false) return
          root.check(island.dndOn === false, "DND cleared")
          cal.now = root.nowMs + 60000
          cal.refresh()
          island.refreshDnd()
          root.nextStage(2)
        } else if (root.stage === 2) {
          if (root.wait < 8) return
          root.check(island.alertModel.items.length === 0, "clearing DND does not replay alert")
          root.check(root.win.alertShown === null, "window stays compact after DND clears")
          root.check(island.alertModel.dismissed["ev-dnd"] === true, "suppressed key stays consumed")
          root.check(Object.keys(cal.alertedKeys).length === 1, "poll after DND clear does not re-fire")
          root.check(cal.activity.active === true, "activity remains live after DND clear")
          cal.now = root.eventEnd + 60000
          cal.refresh()
          root.nextStage(3)
        } else if (root.stage === 3) {
          if (root.wait < 6) return
          root.check(island.alertModel.items.length === 0, "expired suppressed event does not alert")
          root.check(Object.keys(cal.alertedKeys).length === 1, "expiry keeps single key")
          root.finish()
        }
      } catch (e) {
        root.check(false, "exception: " + String(e))
        root.finish()
      }
    }
  }
}
`

test('DND suppresses the calendar alert while activity stays live and clearing DND never replays it', { skip: SKIP || false, timeout: 45000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-calendar-dnd-'))
  let sway = null
  try {
    const h = prepare(tmp, { dnd: true, fixture: DND_FIXTURE, settings: { media: false } })
    sway = await startSway(tmp, h.dirs, h.env)
    const probes = runQml(h.dirs, h.env, DND_QML, 32000)
    const result = probes.result
    assert.ok(result, 'missing probe result')
    assert.equal(result.failures, 0, JSON.stringify(result.failed, null, 2))
    assert.ok(result.passed >= 12, 'expected DND checks, got ' + result.passed)
  } finally {
    if (sway) await stopSway(sway)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

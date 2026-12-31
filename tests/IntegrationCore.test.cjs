// Integration coverage for U3-U6 wiring in the shared Island shell.
// Runs pure logic checks plus isolated headless renders; never touches live config.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

const repoRoot = path.resolve(__dirname, '..')
const SettingsGroups = require(path.join(repoRoot, 'SettingsGroups.js'))
const Pages = require(path.join(repoRoot, 'Pages.js'))
const Reminder = require(path.join(repoRoot, 'Reminder.js'))
const shelfSource = fs.readFileSync(path.join(repoRoot, 'ShelfSource.qml'), 'utf8')

test('settings groups keep six owned tabs and U3-U6 defaults', () => {
  assert.equal(SettingsGroups.GROUPS.length, 6)
  const ids = SettingsGroups.GROUPS.map(g => g.id)
  assert.deepEqual(ids, ['activities', 'appearance', 'media', 'calendar', 'shelf', 'system'])
  const owner = new Map()
  for (const group of SettingsGroups.GROUPS) {
    for (const row of (group.toggles || []).concat(group.choices || []).concat(group.steppers || [])) {
      assert.equal(owner.has(row.key), false, `duplicate setting owner: ${row.key}`)
      owner.set(row.key, group.id)
    }
  }
  assert.equal(owner.get('lyrics'), 'media')
  assert.equal(owner.get('hideAllDay'), 'calendar')
  assert.equal(owner.get('weekStart'), 'calendar')
  assert.equal(owner.get('shelfPersist'), 'shelf')
  assert.equal(owner.get('shelfReverse'), 'shelf')
  assert.equal(SettingsGroups.defaultFor('lyrics'), false)
  assert.equal(SettingsGroups.defaultFor('hideAllDay'), false)
  assert.equal(SettingsGroups.defaultFor('shelfPersist'), true)
  assert.equal(SettingsGroups.defaultFor('shelfReverse'), false)
  assert.equal(SettingsGroups.choiceDefault('weekStart'), 1)
  const week = SettingsGroups.GROUPS.find(g => g.id === 'calendar').choices.find(r => r.key === 'weekStart')
  assert.deepEqual(week.options.map(o => o.value), [1, 0])
  assert.deepEqual(week.options.map(o => o.label), ['Monday', 'Sunday'])
})

test('page registry exposes calendar and reminders without chip pollution', () => {
  assert.deepEqual(Pages.PAGE_IDS, ['music', 'messages', 'shelf', 'settings'])
  assert.equal(Pages.normalize('now'), 'music')
  assert.equal(Pages.normalize('home'), 'music')
  assert.equal(Pages.normalize('calendar'), 'calendar')
  assert.equal(Pages.normalize('reminders'), 'reminders')
  const chips = Pages.chips({ messages: true, shelf: true }).chips
  assert.deepEqual(chips, ['music', 'messages', 'shelf', 'settings'])
  assert.equal(chips.includes('calendar'), false)
  assert.equal(chips.includes('reminders'), false)
  assert.equal(Pages.exists('calendar'), true)
  assert.equal(Pages.exists('reminders'), true)
  assert.equal(Pages.reachable('calendar', {}), 'calendar')
  assert.equal(Pages.reachable('reminders', {}), 'reminders')
  assert.equal(Pages.reachable('calendar', { calendar: false }), 'calendar')
  assert.equal(Pages.reachable('reminders', { reminders: false }), 'reminders')
  assert.equal(Pages.reachable('bogus', {}), 'music')
})

test('reminder pending count matches activity semantics', () => {
  const now = 1800000000000
  const data = {
    reminders: [
      { at: Math.floor(now / 1000) + 60, message: 'future one' },
      { at: Math.floor(now / 1000) + 120, message: 'future two' },
      { at: Math.floor(now / 1000) - 10, message: 'past' }
    ]
  }
  const activity = Reminder.activity(data, now)
  assert.equal(activity.active, true)
  assert.equal(Reminder.pendingCount(data, now), 2)
  assert.equal(Reminder.pendingCount(null, now), 0)
  assert.equal(Reminder.pendingCount({ reminders: [{ at: Math.floor(now / 1000) - 5 }] }, now), 0)
})

test('sources expose persistent shelf and lyrics wiring in Island terms', () => {
  assert.match(shelfSource, /persistEnabled/)
  assert.match(shelfSource, /reverseOrder/)
})

function commandExists(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim() !== ''
}
const COMMONS = '/usr/share/omarchy/shell/Commons'
const SKIP_REASON = !commandExists('quickshell')
  ? 'quickshell is not installed'
  : (!commandExists('sway') ? 'sway is not installed' : (!fs.existsSync(COMMONS) ? 'omarchy shell Commons is not installed' : ''))

function writeExec(file, text) {
  fs.writeFileSync(file, text)
  fs.chmodSync(file, 0o755)
}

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
    env, encoding: 'utf8', timeout: timeout || 20000, maxBuffer: 8 * 1024 * 1024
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
  if (res.error) throw new Error('quickshell failed to run: ' + res.error.message + '\n' + clean.slice(-3000))
  if (res.status !== 0 || probes.DONE !== true) {
    throw new Error('quickshell probe failed (status ' + res.status + ', signal ' + res.signal + ')\n' + clean.slice(-5000))
  }
  return { probes, clean }
}

const HOME_QML = String.raw`
import QtQuick 6.11
import Quickshell

Item {
  id: root
  width: 720
  height: 224

  property var acts: []
  property var opened: []
  property var joined: []
  property var dismissed: []
  property var checks: []
  property int failures: 0
  property int stage: 0
  property int wait: 0
  property date fixedNow: new Date(2026, 11, 29, 10, 0, 0)
  property var settingsData: ({ lyrics: true, reminders: true, weekStart: 0, hideAllDay: true })
  property var lyricsData: ({
    state: "synced", synced: true,
    lines: [
      { timeMs: 0, text: "First line" },
      { timeMs: 1000, text: "Active plain line" },
      { timeMs: 2000, text: "Last line" }
    ],
    activeIndex: 1, activeText: "Active plain line", message: "", error: ""
  })
  property var eventsData: [
    { id: "all-day-1", title: "Holiday", allDay: true,
      start: new Date(2026, 11, 29).getTime(), end: new Date(2026, 11, 30).getTime() },
    { id: "timed-1", title: "Standup", allDay: false,
      start: new Date(2026, 11, 29, 11, 0).getTime(), end: new Date(2026, 11, 29, 11, 30).getTime(),
      url: "https://meet.google.com/abc-defg-hij" }
  ]
  property var mediaData: ({
    id: "media", active: true, priority: 65, text: "Integration Song", glyph: "", card: "Integration Song",
    artist: "Test Artist", subtitle: "Test Artist", identity: "Player", desktopEntry: "", art: "",
    playing: true, position: 30, length: 200,
    canControl: true, canSeek: true, canGoPrevious: true, canTogglePlaying: true, canGoNext: true,
    positionSupported: true,
    shuffle: false, canShuffle: true, shuffleSupported: true,
    loopState: "none", loopLabel: "Off", canLoop: true, loopSupported: true,
    rate: 1, rateLabel: "1×", minRate: 0.5, maxRate: 2, canRate: true,
    dbusName: "org.example.Player"
  })

  function capable(overrides) {
    var p = {
      id: "media", active: true, priority: 65, text: "Integration Song", glyph: "", card: "Integration Song",
      artist: "Test Artist", subtitle: "Test Artist", identity: "Player", desktopEntry: "", art: "",
      playing: true, position: 30, length: 200,
      canControl: true, canSeek: true, canGoPrevious: true, canTogglePlaying: true, canGoNext: true,
      positionSupported: true,
      shuffle: false, canShuffle: true, shuffleSupported: true,
      loopState: "none", loopLabel: "Off", canLoop: true, loopSupported: true,
      rate: 1, rateLabel: "1×", minRate: 0.5, maxRate: 2, canRate: true,
      dbusName: "org.example.Player"
    }
    if (overrides) for (var k in overrides) p[k] = overrides[k]
    return p
  }

  function check(ok, msg) {
    checks.push({ ok: !!ok, msg: msg })
    if (!ok) failures++
  }
  function byName(item, name) {
    if (!item) return null
    if (item.objectName === name) return item
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var found = byName(kids[i], name)
      if (found) return found
    }
    return null
  }
  function collectTexts(item, out) {
    if (!item || item.visible === false) return
    if (typeof item.text === "string" && item.text.length > 0) out.push(item.text)
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) collectTexts(kids[i], out)
  }
  function texts(item) {
    var out = []
    collectTexts(item, out)
    return out
  }
  function finish() {
    console.log("PROBE:DONE:true")
    console.log("PROBE:result:" + JSON.stringify({
      failures: failures, failed: checks.filter(function(c) { return !c.ok }),
      passed: checks.length - failures, acts: acts, opened: opened, joined: joined, dismissed: dismissed
    }))
    stage = 99
    Qt.quit()
  }

  QtObject {
    id: mockIsland
    property var settings: root.settingsData
    property var mediaSource: ({ lyricsView: root.lyricsData })
    property var calendarSource: calSourceObj
    property var calendarEvents: root.eventsData
    property int reminderCount: 2
    property bool recordingActive: false
    property var tools: []
    property var pageAvail: ({})
    property var messages: null
    property bool batteryKnown: false
    property int batteryPercent: 0
    property string batteryStatus: ""
  }
  QtObject {
    id: calSourceObj
    property int weekStart: 0
    property int weekOffset: 0
    property var events: []
    function join(url) { root.joined.push(url); return "ok" }
    function dismiss(key) { root.dismissed.push(key); return "ok" }
  }

  HomeView {
    id: home
    anchors.fill: parent
    island: mockIsland
    activity: root.mediaData
    now: root.fixedNow
  }
  Connections {
    target: home
    function onAct(actionId, action, value) { root.acts.push([actionId, action, value]) }
    function onOpenPage(pageId) { root.opened.push(pageId) }
  }

  Timer {
    interval: 80
    repeat: true
    running: true
    onTriggered: {
      root.wait++
      try {
        if (root.stage === 0) {
          if (root.wait < 4) return
          var controls = root.byName(home, "homeMediaControls")
          var lyrics = root.byName(home, "homeLyrics")
          var panel = root.byName(home, "homeCalendarPanel")
          var reminders = root.byName(home, "homeRemindersEntry")
          root.check(home.width === 720, "home width 720")
          root.check(home.height === 224, "home height 224")
          root.check(controls !== null, "controls exist")
          root.check(lyrics !== null, "lyrics exist")
          root.check(panel !== null, "calendar panel exists")
          root.check(reminders !== null, "reminders entry exists")
          if (!controls || !lyrics || !panel || !reminders) { root.finish(); return }

          root.check(controls.visible === true, "controls visible")
          root.check(controls.x === 20, "controls x 20: " + controls.x)
          root.check(controls.width === 256, "controls width 256: " + controls.width)
          root.check(controls.y === 38, "controls y 38: " + controls.y)
          root.check(lyrics.visible === true, "lyrics visible")
          root.check(lyrics.x === controls.x, "lyrics aligns controls x")
          root.check(lyrics.width === controls.width, "lyrics matches controls width")
          root.check(lyrics.y === controls.y + controls.implicitHeight + 2, "lyrics below controls gap 2")
          root.check(lyrics.height === 44, "lyrics height 44")
          var lp = lyrics.mapToItem(home, 0, 0)
          var cp = controls.mapToItem(home, 0, 0)
          root.check(lp.y + lyrics.height <= home.bodyBottom, "lyrics within 144 body: " + (lp.y + lyrics.height))
          root.check(cp.x === 172 && cp.y === 112, "controls grid position " + cp.x + "," + cp.y)
          root.check(panel.visible === true, "calendar panel visible")
          root.check(panel.x === 480 && panel.y === 72 && panel.width === 216 && panel.height === 144,
            "calendar geometry " + panel.x + "," + panel.y + " " + panel.width + "x" + panel.height)
          root.check(cp.x + controls.width <= panel.x, "controls do not overlap calendar")
          root.check(panel.weekStart === 0, "weekStart 0 reached panel")
          root.check(panel.hideAllDay === true, "hideAllDay reached panel")
          root.check(new Date(panel.weekDays[0].start).getDay() === 0 && new Date(panel.weekDays[0].start).getDate() === 27,
            "Sunday week starts Dec 27")
          var ptx = root.texts(panel)
          root.check(ptx.indexOf("Standup") >= 0, "timed event visible in panel")
          root.check(ptx.indexOf("Holiday") === -1, "all-day hidden in Home panel")

          root.check(reminders.visible === true, "reminders entry visible")
          var htx = root.texts(home)
          root.check(htx.indexOf("Reminders · 2") >= 0, "reminders count text " + JSON.stringify(htx))
          var active = root.byName(lyrics, "activeLyricLine")
          root.check(active !== null && active.text === "Active plain line", "active lyric text")
          root.check(active !== null && active.textFormat === Text.PlainText, "lyric plain text")

          reminders.clicked()
          panel.calendarRequested()
          panel.joinRequested("https://meet.google.com/abc-defg-hij")
          panel.dismissRequested("event-key")
          root.check(root.opened.indexOf("reminders") >= 0, "reminders entry opens reminders")
          root.check(root.opened.indexOf("calendar") >= 0, "calendar request opens calendar")
          root.check(root.joined[0] === "https://meet.google.com/abc-defg-hij", "join forwards to source")
          root.check(root.dismissed[0] === "event-key", "dismiss forwards to source")

          var pairs = [
            ["shuffleButton", "shuffle"], ["previousButton", "previous"],
            ["toggleButton", "toggle"], ["nextButton", "next"],
            ["loopButton", "loop"], ["rateButton", "rate"]
          ]
          for (var i = 0; i < pairs.length; i++) {
            var b = root.byName(controls, pairs[i][0])
            root.check(b !== null && b.visible === true && b.enabled === true, "capable button " + pairs[i][0])
            if (b) b.clicked()
          }
          controls.seekRequested(75)
          for (var j = 0; j < pairs.length; j++) {
            var hit = root.acts[j]
            root.check(hit && hit[0] === "media" && hit[1] === pairs[j][1] && hit[2] === 0,
              "act route " + pairs[j][1] + ": " + JSON.stringify(hit))
          }
          var seekHit = root.acts[pairs.length]
          root.check(seekHit && seekHit[0] === "media" && seekHit[1] === "seek" && seekHit[2] === 75,
            "seek route absolute seconds: " + JSON.stringify(seekHit))

          root.settingsData = ({ lyrics: false, reminders: true, weekStart: 0, hideAllDay: true })
          root.stage = 1; root.wait = 0
        } else if (root.stage === 1) {
          if (root.wait < 4) return
          var controls1 = root.byName(home, "homeMediaControls")
          var lyrics1 = root.byName(home, "homeLyrics")
          root.check(home.lyricsShown === false, "lyrics off collapses")
          root.check(lyrics1.visible === false && lyrics1.height === 0, "lyrics hidden height 0")
          root.check(controls1.y === 60, "controls returns to 60 without lyrics")
          root.check(root.byName(home, "homeRemindersEntry").visible === true, "reminders still visible")
          root.settingsData = ({ lyrics: true, reminders: true, weekStart: 1, hideAllDay: false })
          root.stage = 2; root.wait = 0
        } else if (root.stage === 2) {
          if (root.wait < 4) return
          var panel2 = root.byName(home, "homeCalendarPanel")
          root.check(new Date(panel2.weekDays[0].start).getDay() === 1 && new Date(panel2.weekDays[0].start).getDate() === 28,
            "Monday week starts Dec 28")
          var ptx2 = root.texts(panel2)
          root.check(ptx2.indexOf("Holiday") >= 0, "all-day visible when hideAllDay off")
          root.settingsData = ({ lyrics: true, reminders: false, weekStart: 1, hideAllDay: false })
          root.stage = 3; root.wait = 0
        } else if (root.stage === 3) {
          if (root.wait < 4) return
          root.check(root.byName(home, "homeRemindersEntry").visible === false, "reminders entry follows setting")
          root.mediaData = root.capable({
            canShuffle: false, shuffleSupported: false,
            canLoop: false, loopSupported: false,
            canRate: false, minRate: 1, maxRate: 1, rate: 1,
            canGoPrevious: false, canGoNext: false, canTogglePlaying: false,
            canSeek: false, positionSupported: false, length: 0
          })
          root.stage = 4; root.wait = 0
        } else if (root.stage === 4) {
          if (root.wait < 4) return
          var c4 = root.byName(home, "homeMediaControls")
          var names = ["shuffleButton", "previousButton", "toggleButton", "nextButton", "loopButton", "rateButton"]
          for (var n = 0; n < names.length; n++) {
            var bn = root.byName(c4, names[n])
            root.check(bn !== null && bn.visible === false && bn.enabled === false, "incapable hides " + names[n])
          }
          root.check(root.byName(c4, "progressRow").visible === false, "incapable hides progress")
          root.check(root.byName(c4, "seekBar").enabled === false, "incapable disables seek")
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

test('headless Home render wires media controls, opt-in lyrics, calendar panel, and reminders entry', { skip: SKIP_REASON || false, timeout: 40000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-home-wire-'))
  let sway = null
  try {
    const dirs = prepareConfig(tmp, false)
    const env = baseEnv(dirs)
    sway = await startSway(tmp, dirs, env)
    const { probes } = runQml(dirs, env, HOME_QML, 25000)
    const result = probes.result
    assert.ok(result, 'missing Home probe result')
    assert.equal(result.failures, 0, JSON.stringify(result.failed, null, 2))
    assert.ok(result.passed >= 35, 'expected broad Home checks, got ' + result.passed)
  } finally {
    if (sway) await stopSway(sway)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('isolated full Island workflow wires U3-U6 pages, actions, persistence, and settings', { skip: SKIP_REASON || false, timeout: 60000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-full-wire-'))
  let sway = null
  try {
    const dirs = prepareConfig(tmp, true)
    const env = baseEnv(dirs)
    const calLog = path.join(dirs.logs, 'calendar.log')
    const remLog = path.join(dirs.logs, 'reminders.log')
    const openLog = path.join(dirs.logs, 'open.log')
    const copyLog = path.join(dirs.logs, 'copy.log')
    env.FAKE_CAL_LOG = calLog
    env.FAKE_REM_LOG = remLog
    env.FAKE_OPEN_LOG = openLog
    env.FAKE_COPY_LOG = copyLog

    const nowMs = Date.now()
    const d = new Date(nowMs)
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const dayEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
    const timedStart = Math.max(dayStart + 1000, nowMs - 5 * 60000)
    const timedEnd = Math.max(nowMs + 25 * 60000, timedStart + 30 * 60000)
    const calFixture = path.join(tmp, 'calendar-fixture.json')
    fs.writeFileSync(calFixture, JSON.stringify({
      source: 'omarchy',
      events: [
        { id: 'holiday', title: 'Holiday', allDay: true, start: dayStart, end: dayEnd },
        { id: 'standup', title: 'Standup', allDay: false, start: timedStart, end: timedEnd,
          url: 'https://meet.google.com/abc-defg-hij', location: 'Room 1', description: 'Daily sync' }
      ]
    }))
    writeExec(path.join(dirs.config, 'bin/island-calendar'), `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
with open(os.environ["FAKE_CAL_LOG"], "a") as f:
    f.write(json.dumps(args) + "\\n")
def arg_value(flag):
    i = args.index(flag)
    return int(args[i + 1])
start = arg_value("--start")
end = arg_value("--end")
with open(${JSON.stringify(calFixture)}) as f:
    fixture = json.load(f)
events = [e for e in fixture["events"] if int(e["end"]) > start and int(e["start"]) < end]
print(json.dumps({"source": fixture.get("source", "omarchy"), "events": events}))
`)

    const nowSec = Math.floor(Date.now() / 1000)
    const remFixture = path.join(tmp, 'reminders-fixture.json')
    const remDoc = {
      count: 3, active: true, tooltip: '3 reminders', reminders: [
        { unit: 'tea.timer', timer: 'tea.timer', minutes: 5, message: 'Tea', label: 'Tea',
          at: nowSec + 300, atTime: '10:05' },
        { unit: 'stretch.timer', timer: 'stretch.timer', minutes: 15, message: 'Stretch', label: 'Stretch',
          at: nowSec + 900, atTime: '10:15' },
        { unit: 'old.timer', timer: 'old.timer', minutes: 1, message: 'OldPast', label: 'OldPast',
          at: nowSec - 10, atTime: '09:50' }
      ]
    }
    fs.writeFileSync(remFixture, JSON.stringify(remDoc))
    writeExec(path.join(dirs.bin, 'omarchy-reminder'), `#!/usr/bin/env python3
import json, os, sys, time
args = sys.argv[1:]
with open(os.environ["FAKE_REM_LOG"], "a") as f:
    f.write(json.dumps(args) + "\\n")
path = ${JSON.stringify(remFixture)}
with open(path) as f:
    doc = json.load(f)
def save():
    with open(path + ".tmp", "w") as f:
        json.dump(doc, f, separators=(",", ":"))
    os.replace(path + ".tmp", path)
cmd = args[0] if args else ""
if cmd == "show":
    print(json.dumps(doc))
    sys.exit(0)
if cmd == "-i":
    print("overlay")
    sys.exit(0)
if cmd == "clear":
    doc.update(count=0, active=False, tooltip="", reminders=[])
    save()
    sys.exit(0)
if cmd.isdigit() and int(cmd) > 0:
    minutes = int(cmd)
    message = args[1] if len(args) > 1 else ""
    stamp = int(time.time()) + minutes * 60
    label = message if message else str(minutes) + " min"
    doc["reminders"].append({
        "unit": "new-" + str(int(time.time() * 1000)), "timer": "new.timer",
        "minutes": minutes, "message": message, "label": label,
        "at": stamp, "atTime": time.strftime("%H:%M", time.localtime(stamp))
    })
    doc["count"] = len(doc["reminders"])
    doc["active"] = True
    save()
    sys.exit(0)
sys.stderr.write("invalid reminder command\\n")
sys.exit(2)
`)
    writeExec(path.join(dirs.bin, 'omarchy-shell'), '#!/bin/sh\nprintf \'off\\n\'\nexit 0\n')
    writeExec(path.join(dirs.bin, 'xdg-open'), `#!/usr/bin/env python3
import json, os, sys
with open(os.environ["FAKE_OPEN_LOG"], "a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\\n")
`)
    writeExec(path.join(dirs.bin, 'wl-copy'), `#!/usr/bin/env python3
import json, os, sys
with open(os.environ["FAKE_COPY_LOG"], "a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\\n")
`)

    const alpha = path.join(tmp, 'alpha.txt')
    const beta = path.join(tmp, 'beta.txt')
    fs.writeFileSync(alpha, 'alpha')
    fs.writeFileSync(beta, 'beta')
    const storePath = path.join(dirs.home, '.local/state/omarchy-island/shelf.json')
    const seed = JSON.stringify({ version: 1, items: [
      { path: alpha, at: nowMs - 2000 }, { path: beta, at: nowMs - 1000 }
    ] }) + '\n'
    fs.writeFileSync(storePath, seed)
    fs.chmodSync(storePath, 0o600)
    const marker = path.join(tmp, 'shelf.marker')
    const realShelf = path.join(dirs.config, 'bin/island-shelf')
    const backedShelf = path.join(dirs.config, 'bin/island-shelf.real')
    fs.renameSync(realShelf, backedShelf)
    const shq = s => "'" + String(s).replace(/'/g, "'\\''") + "'"
    writeExec(realShelf, `#!/bin/sh
if [ -e ${shq(marker)} ]; then
  sleep 0.35
  printf '{broken'
  exit 0
fi
exec ${shq(backedShelf)} "$@"
`)

    fs.writeFileSync(path.join(dirs.home, '.config/omarchy/shell.json'), JSON.stringify({
      plugins: [{
        id: 'io.github.duketopceo.island', lyrics: true, weekStart: 0, hideAllDay: true,
        calendar: true, reminders: true, shelf: true, shelfPersist: true, shelfReverse: true
      }]
    }))

    const FULL_QML = String.raw`
import QtQuick 6.11
import Quickshell
import Quickshell.Io

Item {
  id: root
  width: 1728
  height: 1117

  property var fakeShell: ({ updateEntryInline: function(id, e) { return true } })
  property string markerPath: ${JSON.stringify(marker)}
  property var checks: []
  property int failures: 0
  property int stage: 0
  property int wait: 0
  property bool finished: false
  property var win: null
  property var card: null
  property var home: null
  property int remBefore: 0
  property string back1: ""
  property string back2: ""
  property string reloadRet: ""
  property bool sawBusy: false
  property bool removeStarted: false
  property string lastShelfError: ""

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
  function hasText(item, label) {
    return root.collectTexts(item, []).indexOf(label) >= 0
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
  function findHome(item) {
    if (!item) return null
    if (item.bodyBottom !== undefined && item.hasMedia !== undefined && item.lyricsShown !== undefined) return item
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) {
      var found = root.findHome(kids[i])
      if (found) return found
    }
    return null
  }
  function rowPaths(rows) {
    var out = []
    if (!rows) return out
    for (var i = 0; i < rows.length; i++) out.push(String(rows[i].path))
    return out
  }
  function eventById(list, id) {
    if (!list) return null
    for (var i = 0; i < list.length; i++)
      if (list[i] && String(list[i].id) === id) return list[i]
    return null
  }
  function clickButton(item, label) {
    var b = root.findClickable(item, label)
    root.check(b !== null, "clickable " + label + " exists")
    if (b) b.clicked()
    return b
  }

  Island {
    id: island
    shell: root.fakeShell
    manifest: ({ id: "io.github.duketopceo.island" })
  }

  Process {
    id: touchMarker
    command: ["/usr/sbin/touch", root.markerPath]
    onExited: function(exitCode) {
      root.check(exitCode === 0, "marker created")
      root.reloadRet = island.shelfReload()
      root.stage = 21
      root.wait = 0
    }
  }
  Process {
    id: removeMarker
    command: ["/usr/sbin/rm", "-f", root.markerPath]
    onExited: function(exitCode) {
      root.check(exitCode === 0, "marker removed")
      root.reloadRet = island.shelfReload()
      root.stage = 22
      root.wait = 0
    }
  }

  Timer {
    interval: 75
    repeat: true
    running: true
    onTriggered: {
      if (root.finished) return
      root.wait++
      if (root.wait > 140) {
        root.check(false, "timeout at stage " + root.stage)
        root.finish()
        return
      }
      try {
        var w = root.win
        var c = root.card
        var home = root.home
        if (root.stage === 0) {
          if (island.shellText.length === 0 || !island.entryExists) return
          if (Quickshell.screens.length === 0) return
          if (!w) {
            w = island.windowFor(Quickshell.screens[0].name)
            if (!w) return
            root.win = w
          }
          if (!c) {
            c = root.findCard(w.contentItem)
            if (!c) return
            root.card = c
          }
          if (!home) {
            home = root.findHome(c)
            if (!home) return
            root.home = home
          }
          var cal = island.calendarSource
          var rem = island.reminderSource
          var shelf = island.shelfSource
          if (island.reminderCount !== 2) return
          if (cal.loading || !cal.loaded || cal.events.length !== 2) return
          if (shelf.busy || shelf.loading || !shelf.loaded || shelf.rows.length !== 2) return
          root.check(island.settings.lyrics === true, "lyrics setting loaded")
          root.check(island.settings.weekStart === 0, "weekStart setting loaded")
          root.check(island.settings.hideAllDay === true, "hideAllDay setting loaded")
          root.check(island.settings.shelfPersist === true, "shelfPersist setting loaded")
          root.check(island.settings.shelfReverse === true, "shelfReverse setting loaded")
          root.check(island.mediaSource.lyricsEnabled === true, "media lyricsEnabled follows setting")
          root.check(island.mediaSource.cardShown === false, "media cardShown closed initially")
          root.check(cal.weekStart === 0, "calendar weekStart follows setting")
          root.check(shelf.persistEnabled === true, "shelf persistence follows setting")
          root.check(shelf.reverseOrder === true, "shelf reverse follows setting")
          root.check(JSON.stringify(root.rowPaths(island.shelfRows)) === JSON.stringify([${JSON.stringify(alpha)}, ${JSON.stringify(beta)}]),
            "reverse shelf rows are oldest first")
          root.check(JSON.stringify(island.shelfPathsInRows([${JSON.stringify(beta)}, ${JSON.stringify(alpha)}])) ===
            JSON.stringify([${JSON.stringify(alpha)}, ${JSON.stringify(beta)}]), "shelfPathsInRows uses visible order")
          root.check(cal.activity.active === true && cal.activity.key === "standup", "calendar activity keyed by event")
          root.check(rem.count === 2 && rem.activity.active === true, "reminder source count and activity")
          root.check(island.pageAvail.calendar === true && island.pageAvail.reminders === true,
            "calendar and reminders pages available")
          root.check(island.tools["omarchy-reminder"] === true, "reminder tool probed on isolated PATH")
          w.summon("music")
          root.stage = 1; root.wait = 0
          return
        }
        if (root.stage === 1) {
          if (!(w.cardShown && w.page === "music" && w.cardH === 224 && w.cardW === 720 &&
                c.visible === true && c.page === "music" && island.mediaSource.cardShown === true)) return
          root.check(w.page === "music" && w.cardH === 224 && w.cardW === 720, "music card geometry 720x224")
          root.check(island.mediaSource.cardShown === true, "media cardShown reflects open card")
          root.check(root.byName(home, "homeMediaControls") !== null, "Home media controls present")
          root.check(root.byName(home, "homeLyrics") !== null, "Home lyrics view present")
          root.check(root.byName(home, "homeCalendarPanel") !== null, "Home calendar panel present")
          root.check(root.byName(home, "homeRemindersEntry") !== null, "Home reminders entry present")
          w.anyHover = true
          w.send({ type: "enter", hovered: true })
          root.check(w.model.pointerInside === true, "first enter ends summon grace period")
          root.check(root.findClickable(home, "Reminders · 2") !== null, "Home reminders entry shows real count")
          root.clickButton(home, "Reminders · 2")
          root.stage = 2; root.wait = 0
          return
        }
        if (root.stage === 2) {
          var pg = c.pageItem("reminders")
          if (!(w.page === "reminders" && c.page === "reminders" && pg && pg.visible === true &&
                !pg.busy && pg.loaded && pg.count === 2 && w.cardH === 344)) return
          root.check(pg.count === 2 && pg.rows.length === 2, "reminders page loaded real rows")
          root.check(w.cardH === 344 && c.heightFor("calendar") === 344 && c.heightFor("reminders") === 344,
            "calendar and reminders card height 344")
          root.check(c.remindersReturnPage === "music", "reminders opened from Home returns to music")
          var ids = ["messages", "shelf", "settings", "calendar", "reminders"]
          for (var i = 0; i < ids.length; i++) root.check(c.pageItem(ids[i]) !== null, "pageItem " + ids[i])
          root.check(c.pageItem("music") === null, "pageItem has no music page")
          root.check(root.hasText(pg, "Tea") && root.hasText(pg, "Stretch"), "reminders render pending titles")
          root.check(!root.hasText(pg, "OldPast"), "reminders hide past rows")
          root.clickButton(pg, "Back")
          root.stage = 3; root.wait = 0
          return
        }
        if (root.stage === 3) {
          if (!(w.page === "music" && w.focusEvent === null && home.visible === true)) return
          var panel = root.byName(home, "homeCalendarPanel")
          root.check(panel !== null && panel.visible === true, "Home calendar panel visible")
          panel.calendarRequested()
          root.stage = 4; root.wait = 0
          return
        }
        if (root.stage === 4) {
          var cp = c.pageItem("calendar")
          if (!(w.page === "calendar" && c.page === "calendar" && cp && cp.visible === true && !cp.loading &&
                cp.detailEvent === null && w.cardH === 344)) return
          root.check(w.cardH === 344, "calendar card height 344")
          root.check(cp.detailEvent === null && w.focusEvent === null, "calendar opens without detail focus")
          root.check(root.hasText(cp, "Holiday") && root.hasText(cp, "Standup"), "full calendar shows all-day and timed")
          var ev = root.eventById(island.calendarEvents, "standup")
          root.check(ev !== null, "standup event present")
          if (ev) root.check(cp.openEvent(ev) === true, "calendar openEvent accepts real event")
          root.stage = 5; root.wait = 0
          return
        }
        if (root.stage === 5) {
          var cp5 = c.pageItem("calendar")
          if (!(cp5.detailEvent !== null && cp5.visible === true)) return
          root.check(root.hasText(cp5, "Standup") && root.hasText(cp5, "Room 1") &&
            root.hasText(cp5, "Daily sync"), "event detail shows real fields")
          root.check(root.hasText(cp5, "Join meeting") && root.hasText(cp5, "Dismiss alert"),
            "event detail actions visible")
          root.clickButton(cp5, "Join meeting")
          root.check(cp5.lastJoin === "ok" && cp5.lastRoute === "source", "join routed through CalendarSource")
          root.check(cp5.routeJoin("javascript:alert(1)") === "invalid", "javascript join rejected")
          root.check(cp5.routeJoin("https://evil.example/hook") === "invalid", "non-allowlisted join host rejected")
          root.clickButton(cp5, "Dismiss alert")
          root.check(island.alertModel.dismissed["standup"] === true, "dismiss writes Alert dismissal key")
          root.check(cp5.routeDismiss("") === "invalid", "empty dismiss key rejected")
          root.check(cp5.back() === "detail" && cp5.detailEvent === null, "back closes detail first")
          root.check(cp5.back() === "page", "second back leaves calendar once detail closed")
          root.stage = 6; root.wait = 0
          return
        }
        if (root.stage === 6) {
          if (!(w.page === "music" && w.focusEvent === null && home.visible === true)) return
          var panel6 = root.byName(home, "homeCalendarPanel")
          panel6.calendarRequested()
          root.stage = 7; root.wait = 0
          return
        }
        if (root.stage === 7) {
          var cp7 = c.pageItem("calendar")
          if (!(w.page === "calendar" && c.page === "calendar" && cp7 && cp7.visible === true &&
                cp7.detailEvent === null)) return
          var rtab = root.byName(c, "calendarRemindersButton")
          root.check(rtab !== null && rtab.visible === true && rtab.enabled !== false,
            "calendar header reminders entry clickable")
          if (rtab) rtab.clicked()
          root.stage = 8; root.wait = 0
          return
        }
        if (root.stage === 8) {
          var pg8 = c.pageItem("reminders")
          if (!(w.page === "reminders" && c.page === "reminders" && pg8 && pg8.visible === true &&
                !pg8.busy && pg8.loaded && pg8.count === 2)) return
          root.check(c.remindersReturnPage === "calendar", "reminders opened from Calendar returns to calendar")
          root.check(root.hasText(pg8, "Tea") && root.hasText(pg8, "Stretch"), "reminders reopened with real rows")
          root.check(!root.hasText(pg8, "OldPast"), "past reminder still excluded")
          root.remBefore = pg8.count
          root.clickButton(pg8, "Open Omarchy")
          root.stage = 9; root.wait = 0
          return
        }
        if (root.stage === 9) {
          var pg9 = c.pageItem("reminders")
          if (pg9.busy || pg9.lastResult !== "done") return
          root.check(pg9.count === 2 && pg9.rows.length === 2 && pg9.count === root.remBefore,
            "overlay leaves rows unchanged without optimistic mutation")
          root.check(pg9.create(0, "Bad") === "invalid", "zero minutes rejected locally")
          root.check(pg9.error.indexOf("Minutes must be greater than zero") >= 0, "zero minutes error surfaced")
          root.check(!pg9.busy, "invalid create does not launch CLI")
          pg9.minutesText = "25"
          pg9.messageText = "Call"
          root.stage = 10; root.wait = 0
          return
        }
        if (root.stage === 10) {
          var pg10 = c.pageItem("reminders")
          if (!(pg10.minutesText === "25" && pg10.messageText === "Call" && !pg10.busy)) return
          root.clickButton(pg10, "Add")
          root.stage = 11; root.wait = 0
          return
        }
        if (root.stage === 11) {
          var pg11 = c.pageItem("reminders")
          if (pg11.busy || !(pg11.loaded && pg11.count === 3 && island.reminderCount === 3 &&
                island.reminderSource.count === 3 && pg11.error === "")) return
          root.check(pg11.rows.length === 3 && island.reminderCount === 3, "create refreshes CLI rows and count")
          root.check(root.hasText(pg11, "Call") && !root.hasText(pg11, "Bad"), "created reminder rendered from CLI")
          root.check(pg11.minutesText === "" && pg11.messageText === "", "successful create clears form")
          root.check(island.reminderSource.activity.active === true, "reminder activity remains active")
          root.clickButton(pg11, "Clear all")
          root.stage = 12; root.wait = 0
          return
        }
        if (root.stage === 12) {
          var pg12 = c.pageItem("reminders")
          if (pg12.busy || !(pg12.loaded && pg12.count === 0 && pg12.rows.length === 0 &&
                island.reminderCount === 0 && island.reminderSource.count === 0 &&
                island.reminderSource.activity.active === false)) return
          root.check(root.hasText(pg12, "No reminders") && !root.hasText(pg12, "Tea") &&
            !root.hasText(pg12, "Stretch") && !root.hasText(pg12, "Call"), "clear removes real rows and shows empty state")
          root.clickButton(pg12, "Back")
          root.stage = 13; root.wait = 0
          return
        }
        if (root.stage === 13) {
          if (w.page !== "calendar") return
          root.check(true, "reminders Back returned to calendar")
          w.closeByIpc()
          root.stage = 14; root.wait = 0
          return
        }
        if (root.stage === 14) {
          var cal14 = island.calendarSource
          if (w.cardShown || island.opened) return
          if (cal14.loading || !cal14.loaded || cal14.events.length !== 2 || cal14.activity.active !== true) return
          root.check(island.mediaSource.cardShown === false, "media cardShown clears on close")
          root.check(cal14.weekOffset === 0, "calendar stays on current week")
          root.check(cal14.activity.key === "standup", "calendar activity current after close")
          w.clickOpening(cal14.activity)
          root.stage = 15; root.wait = 0
          return
        }
        if (root.stage === 15) {
          var cp15 = c.pageItem("calendar")
          if (!(w.cardShown && w.page === "calendar" && c.page === "calendar" && cp15 && cp15.visible === true &&
                cp15.detailEvent !== null && w.focusEvent !== null)) return
          root.check(w.focusEvent !== null && String(w.focusEvent.id || w.focusEvent.key) === "standup",
            "calendar activity click focuses standup event")
          root.check(root.hasText(cp15, "Join meeting"), "focused event opens detail on Calendar page")
          root.back1 = cp15.back()
          root.back2 = cp15.back()
          root.check(root.back1 === "detail" && root.back2 === "page", "calendar back sequence detail then page")
          root.stage = 16; root.wait = 0
          return
        }
        if (root.stage === 16) {
          if (!(w.page === "music" && w.focusEvent === null && w.cardShown)) return
          w.summon("calendar")
          root.stage = 17; root.wait = 0
          return
        }
        if (root.stage === 17) {
          var cp17 = c.pageItem("calendar")
          if (!(w.page === "calendar" && cp17 && cp17.visible === true)) return
          var nextOffset = cp17.goWeek(1)
          root.check(nextOffset === 1 && island.calendarSource.weekOffset === 1, "browse week advances calendar")
          w.closeByIpc()
          root.stage = 18; root.wait = 0
          return
        }
        if (root.stage === 18) {
          var cal18 = island.calendarSource
          if (w.cardShown || cal18.loading || !cal18.loaded || cal18.events.length !== 2) return
          root.check(cal18.weekOffset === 0, "card close resets browsed calendar week")
          root.check(cal18.activity.active === true && cal18.activity.key === "standup", "reset restores current activity")
          w.summon("shelf")
          root.stage = 19; root.wait = 0
          return
        }
        if (root.stage === 19) {
          var sp19 = c.pageItem("shelf")
          if (!(w.page === "shelf" && c.page === "shelf" && sp19 && sp19.visible === true &&
                !sp19.busy && !sp19.loading && island.shelfLoaded === true && sp19.rows.length === 2 &&
                w.cardH === c.heightFor("shelf", c.countFor("shelf")))) return
          root.check(JSON.stringify(root.rowPaths(island.shelfRows)) === JSON.stringify([${JSON.stringify(alpha)}, ${JSON.stringify(beta)}]),
            "Shelf page rows oldest-first when reversed")
          root.check(root.hasText(sp19, "alpha.txt") && root.hasText(sp19, "beta.txt"), "Shelf rows show real files")
          root.check(root.hasText(sp19, "2 files"), "Shelf count status matches rows")
          root.check(sp19.selectedCount === 0 && sp19.actionsEnabled === true, "Shelf ready with no selection")
          root.clickButton(sp19, "Select All")
          root.stage = 20; root.wait = 0
          return
        }
        if (root.stage === 20) {
          var sp20 = c.pageItem("shelf")
          if (!(sp20.selectedCount === 2 && sp20.actionsEnabled === true && root.hasText(sp20, "2 selected"))) return
          var openBtn = root.findClickable(sp20, "Open")
          var copyBtn = root.findClickable(sp20, "Copy Paths")
          var removeBtn = root.findClickable(sp20, "Remove")
          root.check(openBtn !== null && openBtn.enabled !== false, "Shelf Open enabled with selection")
          root.check(copyBtn !== null && copyBtn.enabled !== false, "Shelf Copy Paths enabled with selection")
          root.check(removeBtn !== null && removeBtn.enabled !== false, "Shelf Remove enabled with selection")
          if (openBtn) openBtn.clicked()
          if (copyBtn) copyBtn.clicked()
          root.check(island.shelfOpen(${JSON.stringify(alpha)}) === "ok", "shelfOpen wrapper opens real path")
          var names = ["shelfDrop", "shelfOpen", "shelfOpenMany", "shelfShow", "shelfCopy", "shelfCopyPaths",
            "shelfRemove", "shelfRemoveMany", "shelfClear", "shelfReload", "shelfRefresh", "shelfPathsInRows"]
          var missing = []
          for (var ni = 0; ni < names.length; ni++)
            if (typeof island[names[ni]] !== "function") missing.push(names[ni])
          root.check(missing.length === 0, "all shelf wrappers exposed" + (missing.length ? ": " + missing.join(",") : ""))
          touchMarker.running = true
          root.stage = 21; root.wait = 0
          return
        }
        if (root.stage === 21) {
          var sp21 = c.pageItem("shelf")
          if (root.removeStarted) return
          if (!root.sawBusy) {
            root.sawBusy = true
            root.check(island.shelfBusy === true && island.shelfLoading === true &&
              sp21.busy === true && sp21.loading === true, "shelf reload exposes busy/loading during helper")
            root.wait = 0
            return
          }
          if (island.shelfBusy || island.shelfLoading || sp21.busy || sp21.loading) return
          root.lastShelfError = String(island.shelfError || "")
          root.check(root.lastShelfError !== "", "invalid helper answer exposes error")
          root.check(sp21.error === root.lastShelfError, "ShelfPage mirrors shelf source error")
          root.check(root.hasText(sp21, root.lastShelfError), "ShelfPage renders error text")
          root.check(sp21.rows.length === 2 && JSON.stringify(root.rowPaths(island.shelfRows)) ===
            JSON.stringify([${JSON.stringify(alpha)}, ${JSON.stringify(beta)}]), "failed reload keeps visible rows")
          removeMarker.running = true
          root.removeStarted = true
          root.stage = 21; root.wait = 0
          return
        }
        if (root.stage === 22) {
          var sp22 = c.pageItem("shelf")
          if (island.shelfBusy || island.shelfLoading || sp22.busy || sp22.loading) return
          if (!(island.shelfError === "" && sp22.error === "" && sp22.rows.length === 2)) return
          root.check(sp22.rows.length === 2 && island.shelfError === "" && island.shelfBusy === false &&
            island.shelfLoading === false, "shelf reload recovers after valid helper answer")
          root.check(root.lastShelfError !== "" && !root.hasText(sp22, root.lastShelfError), "shelf error clears on recovery")
          w.summon("settings")
          root.stage = 23; root.wait = 0
          return
        }
        if (root.stage === 23) {
          var st = c.pageItem("settings")
          if (!(w.page === "settings" && c.page === "settings" && st && st.visible === true)) return
          var tabs = ["Activities", "Appearance", "Media", "Calendar", "Shelf", "System"]
          for (var ti = 0; ti < tabs.length; ti++)
            root.check(root.findClickable(st, tabs[ti]) !== null, "settings tab " + tabs[ti])
          root.clickButton(st, "Media")
          root.stage = 24; root.wait = 0
          return
        }
        if (root.stage === 24) {
          var st24 = c.pageItem("settings")
          if (st24.selectedGroup !== "media") return
          root.check(root.hasText(st24, "Lyrics (opt-in)"), "Media settings has opt-in lyrics toggle")
          root.check(root.hasText(st24, "Web album art") && root.hasText(st24, "Media"), "Media settings existing rows kept")
          root.clickButton(st24, "Calendar")
          root.stage = 25; root.wait = 0
          return
        }
        if (root.stage === 25) {
          var st25 = c.pageItem("settings")
          if (st25.selectedGroup !== "calendar") return
          root.check(root.hasText(st25, "Hide all-day on Home"), "Calendar settings has hide-all-day toggle")
          root.check(root.hasText(st25, "Week starts") && root.hasText(st25, "Monday") && root.hasText(st25, "Sunday"),
            "Calendar settings has week start choice")
          root.check(root.hasText(st25, "Reminders"), "Calendar settings has reminders toggle")
          root.clickButton(st25, "Shelf")
          root.stage = 26; root.wait = 0
          return
        }
        if (root.stage === 26) {
          var st26 = c.pageItem("settings")
          if (st26.selectedGroup !== "shelf") return
          root.check(root.hasText(st26, "Keep shelf across restarts"), "Shelf settings has persistence toggle")
          root.check(root.hasText(st26, "Reverse shelf order"), "Shelf settings has reverse toggle")
          root.check(root.hasText(st26, "Shelf"), "Shelf settings group titled")
          root.finish()
          return
        }
      } catch (e) {
        root.check(false, "exception stage " + root.stage + ": " + String(e))
        root.finish()
      }
    }
  }

}
`
    sway = await startSway(tmp, dirs, env)
    const { probes } = runQml(dirs, env, FULL_QML, 45000)
    const result = probes.result
    assert.ok(result, 'missing full Island probe result')
    assert.equal(result.failures, 0, JSON.stringify(result.failed, null, 2))
    assert.ok(result.passed >= 110, 'expected broad full workflow checks, got ' + result.passed)

    const readJsonLines = file => fs.existsSync(file)
      ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
      : []
    const hasLine = (lines, expected) => lines.some(a => JSON.stringify(a) === JSON.stringify(expected))

    assert.ok(await waitFor(() => readJsonLines(calLog).some(a => a[0] === '--start' && a[2] === '--end'), 2000),
      'calendar helper should receive start/end range')

    assert.ok(await waitFor(() => readJsonLines(remLog).some(a => a[0] === 'show' && a[1] === '--json'), 2000),
      'reminder show --json should run')
    const remLogs = readJsonLines(remLog)
    assert.ok(hasLine(remLogs, ['-i']), 'overlay command should run')
    assert.ok(hasLine(remLogs, ['25', 'Call']), 'create command should run')
    assert.ok(hasLine(remLogs, ['clear']), 'clear command should run')
    assert.equal(remLogs.some(a => a[0] === '0'), false, 'invalid zero-minute create must not launch CLI')

    assert.ok(await waitFor(() => hasLine(readJsonLines(openLog), ['https://meet.google.com/abc-defg-hij']), 2000),
      'join should call xdg-open with validated URL')
    assert.ok(await waitFor(() => hasLine(readJsonLines(openLog), [alpha]) &&
      hasLine(readJsonLines(openLog), [beta]), 2000), 'Shelf Open should call xdg-open for both rows')
    assert.ok(await waitFor(() => {
      const lines = readJsonLines(copyLog)
      return lines.some(a => a[0] === '--' && a[1].indexOf(alpha) >= 0 && a[1].indexOf(beta) >= 0)
    }, 2000), 'Shelf Copy Paths should call wl-copy with both paths')

    assert.equal(fs.readFileSync(storePath, 'utf8'), seed, 'shelf store bytes must be unchanged after invalid reload')
    assert.equal(fs.statSync(storePath).mode & 0o777, 0o600, 'shelf store mode remains 0600')
  } finally {
    if (sway) await stopSway(sway)
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

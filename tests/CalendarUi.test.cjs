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
  'CalendarSource.qml',
  'CalendarHomePanel.qml',
  'CalendarPage.qml',
  'EventDetail.qml',
  'RemindersPage.qml',
  'Face.qml',
  'DnButton.qml',
  'EmptyState.qml',
  'NotchIcon.qml'
]
const JS_FILES = [
  'Theme.js','Calendar.js', 'Reminders.js', 'Reminder.js', 'Fonts.js']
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

function at(y, m, d, h = 0, min = 0) {
  return new Date(y, m, d, h, min).getTime()
}

function calendarFixture() {
  return {
    source: 'omarchy',
    events: [
      { id: 'a', title: 'All day <b>planning</b>', start: at(2026, 11, 29), end: at(2026, 11, 30), allDay: true },
      {
        id: 'b',
        title: 'Standup',
        start: at(2026, 11, 29, 11, 0),
        end: at(2026, 11, 29, 11, 30),
        url: 'https://meet.google.com/abc-defg-hij',
        location: 'Room 4',
        description: 'Daily sync\nBring notes',
        allDay: false
      },
      { id: 'c', title: 'Lunch', start: at(2026, 11, 29, 12, 0), end: at(2026, 11, 29, 13, 0), location: 'Cafe', allDay: false },
      { id: 'd', title: 'New Year', start: at(2026, 11, 31), end: at(2027, 0, 1), allDay: true },
      {
        id: 'e',
        title: 'Next month review',
        start: at(2027, 0, 8, 14, 0),
        end: at(2027, 0, 8, 15, 0),
        url: 'https://zoom.us/j/12345',
        location: 'Zoom',
        description: 'Roadmap review',
        allDay: false
      },
      { id: 'f', title: 'Later in Jan', start: at(2027, 0, 20, 9, 0), end: at(2027, 0, 20, 10, 0), allDay: false }
    ]
  }
}

const FAKE_CAL = `#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const mode = process.env.FAKE_CAL_MODE || 'ok'
const log = process.env.FAKE_CAL_LOG
if (log) fs.appendFileSync(log, JSON.stringify(process.argv.slice(1)) + '\\n')
if (mode === 'slow') {
  setTimeout(run, 350)
} else {
  run()
}
function run() {
  if (mode === 'invalid') {
    process.stdout.write('not json')
    return
  }
  if (mode === 'error') {
    process.stdout.write(JSON.stringify({ source: 'none', events: [], error: 'range failed' }) + '\\n')
    return
  }
  const fixture = JSON.parse(fs.readFileSync(process.env.FAKE_CAL_FIXTURE, 'utf8'))
  const args = process.argv.slice(2)
  let start = null
  let end = null
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--start') start = Number(args[i + 1])
    if (args[i] === '--end') end = Number(args[i + 1])
  }
  if (Number.isFinite(start) && Number.isFinite(end)) {
    fixture.events = fixture.events.filter(e => e.end > start && e.start < end)
  }
  process.stdout.write(JSON.stringify(fixture) + '\\n')
}
`

const FAKE_XDG_OPEN = `#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
if (process.env.FAKE_OPEN_LOG) {
  fs.appendFileSync(process.env.FAKE_OPEN_LOG, JSON.stringify(process.argv.slice(2)) + '\\n')
}
`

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

function readJsonLines(file) {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
}

async function startHarness(prefix) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const runtime = path.join(tmp, 'runtime')
  const home = path.join(tmp, 'home')
  const config = path.join(tmp, 'config')
  const bin = path.join(tmp, 'bin')
  const logs = path.join(tmp, 'logs')
  for (const dir of [runtime, config, bin, logs, path.join(home, '.config'), path.join(home, '.local/state'), path.join(home, '.cache')]) {
    fs.mkdirSync(dir, { recursive: true })
  }

  for (const file of QML_FILES.concat(JS_FILES)) {
    fs.copyFileSync(path.join(ROOT, file), path.join(config, file))
  }
  fs.symlinkSync(COMMONS, path.join(config, 'Commons'), 'dir')

  const calHelper = path.join(bin, 'fake-cal')
  fs.writeFileSync(calHelper, FAKE_CAL)
  fs.chmodSync(calHelper, 0o755)
  const openHelper = path.join(bin, 'xdg-open')
  fs.writeFileSync(openHelper, FAKE_XDG_OPEN)
  fs.chmodSync(openHelper, 0o755)

  const fixture = path.join(tmp, 'fixture.json')
  fs.writeFileSync(fixture, JSON.stringify(calendarFixture()))
  const noneFixture = path.join(tmp, 'none.json')
  fs.writeFileSync(noneFixture, JSON.stringify({ source: 'none', events: [] }))

  const swayConf = path.join(tmp, 'sway.conf')
  fs.writeFileSync(swayConf, 'output HEADLESS-1 resolution 1728x1117 pos 0 0 scale 1\nexec_always true\n')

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
    PATH: bin + path.delimiter + process.env.PATH,
    FAKE_CAL_HELPER: calHelper,
    FAKE_CAL_FIXTURE: fixture,
    FAKE_CAL_MODE: 'ok',
    FAKE_CAL_LOG: path.join(logs, 'cal.log'),
    FAKE_OPEN_LOG: path.join(logs, 'open.log'),
    FIXED_NOW: String(at(2026, 11, 29, 10, 0)),
    FIXTURE_TEXT: JSON.stringify(calendarFixture())
  }

  const outFd = fs.openSync(path.join(logs, 'sway.log'), 'w')
  const errFd = fs.openSync(path.join(logs, 'sway.err'), 'w')
  const sway = spawn('sway', ['-c', swayConf], {
    env,
    stdio: ['ignore', outFd, errFd]
  })
  fs.closeSync(outFd)
  fs.closeSync(errFd)

  const socket = path.join(runtime, 'wayland-1')
  const ready = await waitUntil(() => fs.existsSync(socket), 6000)
  if (!ready) {
    try { sway.kill('SIGKILL') } catch (_) {}
    const err = fs.existsSync(path.join(logs, 'sway.err')) ? fs.readFileSync(path.join(logs, 'sway.err'), 'utf8') : ''
    throw new Error('headless sway did not create wayland-1: ' + err.slice(-1000))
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

  return { tmp, config, bin, logs, env, fixture, noneFixture, calHelper, openHelper, run, stop }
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
        var child = kids[i]
        var more = collectTexts(child)
        for (var j = 0; j < more.length; j++) out.push(more[j])
      }
    }
    return out
  }
`

let h

test.before(async () => {
  if (SKIP) return
  h = await startHarness('island-calendar-ui-')
})

test.after(async () => {
  if (h) await h.stop()
})

test('CalendarSource fetches explicit ranges, navigates four weeks, and Home hides all-day only', { skip: SKIP || false }, async () => {
  if (h) {
    fs.rmSync(h.env.FAKE_CAL_LOG, { force: true })
    fs.rmSync(h.env.FAKE_OPEN_LOG, { force: true })
  }
  const qml = `
import QtQuick 6.11
import Quickshell
import Quickshell.Io

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 860; implicitHeight: 550

  property real fixedNow: Number(Quickshell.env("FIXED_NOW"))
  property var fixture: JSON.parse(Quickshell.env("FIXTURE_TEXT")).events
  property var standup: fixture.filter(function(e) { return e.id === "b" })[0]
  property string dismissed: ""
  property int stage: 0
  property var log: []

  function probe(label, value) {
    console.log("PROBE:" + label + ":" + JSON.stringify(value))
  }
  function note(label, value) {
    win.log.push(label + "=" + JSON.stringify(value))
  }
  ${COLLECT_TEXTS}

  CalendarSource {
    id: src
    enabled: true
    frozen: true
    now: win.fixedNow
    weekStart: 1
    helperPath: Quickshell.env("FAKE_CAL_HELPER")
    onDismissRequested: function(key) { win.dismissed = key }
  }

  CalendarHomePanel {
    id: home
    x: 10; y: 10; width: 216; height: 144
    source: src
    hideAllDay: true
    onEventSelected: function(e) { win.note("homeEvent", e.id) }
  }

  CalendarPage {
    id: page
    x: 250; y: 10; width: 672; height: 344
    source: src
    onEventSelected: function(e) { win.note("pageEvent", e.id) }
  }

  Timer {
    interval: 35
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === 0) {
        if (!src.loaded || src.loading || src.events.length === 0) return
        win.stage = 1
        win.probe("initial", {
          source: src.source,
          loaded: src.loaded,
          loading: src.loading,
          error: src.error,
          count: src.events.length,
          titles: src.events.map(function(e) { return e.title }),
          rangeStart: src.range.start,
          rangeEnd: src.range.end,
          requestedKey: src.requestedKey,
          weekOffset: src.weekOffset,
          activity: src.activity,
          homeDay: home.dayEvents.map(function(e) { return e.title }),
          pageDay: page.dayEvents.map(function(e) { return e.title }),
          pageWeeks: page.weeks.length,
          pageFirst: page.weeks[0][0].day,
          pageLast: page.weeks[3][6].day,
          pageRange: page.rangeLabel,
          homeOffset: home.activeOffset,
          pageOffset: page.activeOffset,
          pageSourceName: page.sourceName,
          pageError: page.errorText,
          homeTexts: collectTexts(home),
          pageTexts: collectTexts(page)
        })
        home.goWeek(1)
        return
      }
      if (win.stage === 1) {
        if (src.weekOffset !== 1 || src.loading || !src.loaded) return
        if (src.requestedKey !== String(src.range.start) + ":" + String(src.range.end)) return
        win.stage = 2
        win.probe("forward", {
          weekOffset: src.weekOffset,
          rangeStart: src.range.start,
          rangeEnd: src.range.end,
          requestedKey: src.requestedKey,
          count: src.events.length,
          titles: src.events.map(function(e) { return e.title }),
          homeOffset: home.activeOffset,
          pageOffset: page.activeOffset,
          homeFirstDay: home.weekDays[0].day,
          pageFirst: page.weeks[0][0].day,
          pageRange: page.rangeLabel,
          activity: src.activity,
          homeTexts: collectTexts(home),
          pageTexts: collectTexts(page)
        })
        win.probe("joinHomeOk", home.routeJoin("https://meet.google.com/abc-defg-hij"))
        win.probe("joinHomeBad", home.routeJoin("https://evil.example/x"))
        win.probe("joinHomeHttp", home.routeJoin("http://meet.google.com/abc-defg-hij"))
        win.probe("joinHomeLookalike", home.routeJoin("https://meet.jit.si.evil.example/x"))
        win.probe("joinPageZoom", page.routeJoin("https://zoom.us/j/12345"))
        win.probe("joinPageCustomJitsi", page.routeJoin("https://jitsi.example.org/room"))
        win.probe("joinPageBad", page.routeJoin("https://teams.microsoft.com.evil.example/x"))
        win.probe("openHomeEvent", home.openEvent(win.standup))
        win.probe("homeDetailId", home.detailEvent ? home.detailEvent.id : null)
        win.probe("dismissHome", home.routeDismiss("b"))
        win.probe("dismissed", win.dismissed)
        win.probe("dismissHomeBad", home.routeDismiss(""))
        win.note("dismissBadCount", win.dismissed)
        win.probe("sourceDismissInvalid", src.dismiss("a" + String.fromCharCode(10) + "b"))
        win.probe("sourceDismissLong", src.dismiss("x".repeat(201)))
        win.probe("pageDismiss", page.routeDismiss("e"))
        home.closeDetail()
        home.goToday()
        return
      }
      if (win.stage === 2) {
        if (src.weekOffset !== 0 || src.loading || !src.loaded || src.events.length !== 6) return
        win.stage = 3
        win.probe("today", {
          weekOffset: src.weekOffset,
          rangeStart: src.range.start,
          rangeEnd: src.range.end,
          requestedKey: src.requestedKey,
          count: src.events.length,
          homeDay: home.dayEvents.map(function(e) { return e.title }),
          pageRange: page.rangeLabel,
          activity: src.activity
        })
        src.enabled = false
        win.probe("disabled", {
          events: src.events.length,
          source: src.source,
          loaded: src.loaded,
          error: src.error,
          pageSourceOff: page.sourceOff,
          pageLoading: page.loading,
          homeDay: home.dayEvents.length,
          pageTexts: collectTexts(page),
          homeTexts: collectTexts(home)
        })
        win.stage = 4
        finishTimer.start()
        return
      }
    }
  }

  Timer {
    id: finishTimer
    interval: 350
    repeat: false
    onTriggered: {
      win.probe("notes", win.log)
      win.probe("DONE", true)
      Qt.quit()
    }
  }
}
`
  const probes = h.run(qml)
  assert.equal(probes.initial.source, 'omarchy')
  assert.equal(probes.initial.loaded, true)
  assert.equal(probes.initial.error, '')
  assert.equal(probes.initial.count, 6)
  assert.deepEqual(probes.initial.titles, [
    'All day <b>planning</b>',
    'Standup',
    'Lunch',
    'New Year',
    'Next month review',
    'Later in Jan'
  ])
  assert.equal(probes.initial.rangeStart, at(2026, 11, 28))
  assert.equal(probes.initial.rangeEnd, at(2027, 0, 25))
  assert.equal(probes.initial.requestedKey, String(at(2026, 11, 28)) + ':' + String(at(2027, 0, 25)))
  assert.equal(probes.initial.weekOffset, 0)
  assert.equal(probes.initial.activity.active, true)
  assert.equal(probes.initial.activity.key, 'b')
  assert.equal(probes.initial.activity.text, '11:00')
  assert.equal(probes.initial.activity.url, 'https://meet.google.com/abc-defg-hij')
  assert.deepEqual(probes.initial.homeDay, ['Standup', 'Lunch'])
  assert.deepEqual(probes.initial.pageDay, ['All day <b>planning</b>', 'Standup', 'Lunch'])
  assert.equal(probes.initial.pageWeeks, 4)
  assert.equal(probes.initial.pageFirst, 28)
  assert.equal(probes.initial.pageLast, 24)
  assert.equal(probes.initial.pageRange, 'Dec 2026 – Jan 2027')
  assert.equal(probes.initial.homeOffset, 0)
  assert.equal(probes.initial.pageOffset, 0)
  assert.equal(probes.initial.pageSourceName, 'omarchy')
  assert.equal(probes.initial.pageError, '')
  assert.ok(probes.initial.homeTexts.includes('All-day events are hidden') === false)
  assert.ok(probes.initial.homeTexts.includes('Standup'))
  assert.ok(probes.initial.homeTexts.includes('11:00 – 11:30'))
  assert.ok(probes.initial.pageTexts.includes('Dec 2026 – Jan 2027'))
  assert.ok(probes.initial.pageTexts.includes('Tue, Dec 29'))
  assert.ok(probes.initial.pageTexts.includes('3 events'))

  assert.equal(probes.forward.weekOffset, 1)
  assert.equal(probes.forward.rangeStart, at(2027, 0, 4))
  assert.equal(probes.forward.rangeEnd, at(2027, 1, 1))
  assert.equal(probes.forward.requestedKey, String(at(2027, 0, 4)) + ':' + String(at(2027, 1, 1)))
  assert.equal(probes.forward.count, 2)
  assert.deepEqual(probes.forward.titles, ['Next month review', 'Later in Jan'])
  assert.equal(probes.forward.homeOffset, 1)
  assert.equal(probes.forward.pageOffset, 1)
  assert.equal(probes.forward.homeFirstDay, 4)
  assert.equal(probes.forward.pageFirst, 4)
  assert.equal(probes.forward.pageRange, 'Jan 2027')
  assert.equal(probes.forward.activity.active, true)
  assert.equal(probes.forward.activity.key, 'e')
  assert.equal(probes.forward.activity.url, 'https://zoom.us/j/12345')
  assert.ok(probes.forward.homeTexts.includes('No events'))
  assert.ok(probes.forward.pageTexts.includes('Jan 2027'))

  assert.equal(probes.joinHomeOk, 'ok')
  assert.equal(probes.joinHomeBad, 'invalid')
  assert.equal(probes.joinHomeHttp, 'invalid')
  assert.equal(probes.joinHomeLookalike, 'invalid')
  assert.equal(probes.joinPageZoom, 'ok')
  assert.equal(probes.joinPageCustomJitsi, 'invalid')
  assert.equal(probes.joinPageBad, 'invalid')
  assert.equal(probes.openHomeEvent, true)
  assert.equal(probes.homeDetailId, 'b')
  assert.equal(probes.dismissHome, 'ok')
  assert.equal(probes.dismissed, 'b')
  assert.equal(probes.dismissHomeBad, 'invalid')
  assert.equal(probes.sourceDismissInvalid, 'invalid')
  assert.equal(probes.sourceDismissLong, 'invalid')
  assert.equal(probes.pageDismiss, 'ok')
  const notes = Object.fromEntries(probes.notes.map(item => {
    const index = item.indexOf('=')
    return [item.slice(0, index), JSON.parse(item.slice(index + 1))]
  }))
  assert.equal(notes.homeEvent, 'b')
  assert.equal(notes.dismissBadCount, 'b')

  assert.equal(probes.today.weekOffset, 0)
  assert.equal(probes.today.rangeStart, at(2026, 11, 28))
  assert.equal(probes.today.rangeEnd, at(2027, 0, 25))
  assert.equal(probes.today.count, 6)
  assert.deepEqual(probes.today.homeDay, ['Standup', 'Lunch'])
  assert.equal(probes.today.pageRange, 'Dec 2026 – Jan 2027')
  assert.equal(probes.today.activity.key, 'b')

  assert.equal(probes.disabled.events, 0)
  assert.equal(probes.disabled.source, '')
  assert.equal(probes.disabled.loaded, false)
  assert.equal(probes.disabled.error, '')
  assert.equal(probes.disabled.pageSourceOff, true)
  assert.equal(probes.disabled.pageLoading, false)
  assert.equal(probes.disabled.homeDay, 0)
  assert.ok(probes.disabled.pageTexts.includes('Calendar is off'))

  const calCalls = readJsonLines(h.env.FAKE_CAL_LOG).map(args => args.slice(1))
  assert.deepEqual(calCalls, [
    ['--start', String(at(2026, 11, 28)), '--end', String(at(2027, 0, 25))],
    ['--start', String(at(2027, 0, 4)), '--end', String(at(2027, 1, 1))],
    ['--start', String(at(2026, 11, 28)), '--end', String(at(2027, 0, 25))]
  ])
  const opened = await waitUntil(() => readJsonLines(h.env.FAKE_OPEN_LOG).length >= 2, 1500)
  assert.ok(opened, 'fake xdg-open was not invoked')
  // Detached xdg-open processes may finish in either order.
  assert.deepEqual(readJsonLines(h.env.FAKE_OPEN_LOG).map(args => args[0]).sort(), [
    'https://meet.google.com/abc-defg-hij',
    'https://zoom.us/j/12345'
  ])
})

test('CalendarSource reports helper errors and invalid JSON visibly', { skip: SKIP || false }, async () => {
  const template = mode => `
import QtQuick 6.11
import Quickshell

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 700; implicitHeight: 380
  property bool reported: false
  ${COLLECT_TEXTS}

  CalendarSource {
    id: src
    enabled: true
    frozen: true
    now: Number(Quickshell.env("FIXED_NOW"))
    weekStart: 1
    helperPath: Quickshell.env("FAKE_CAL_HELPER")
  }

  CalendarPage {
    id: page
    x: 10; y: 10; width: 672; height: 344
    source: src
  }

  Timer {
    interval: 35
    repeat: true
    running: true
    onTriggered: {
      if (win.reported) return
      if (src.loading) return
      if (!src.loaded && src.error === "") return
      if (src.loaded && src.error === "" && src.events.length === 0 && src.source !== "none") return
      win.reported = true
      console.log("PROBE:result:" + JSON.stringify({
        source: src.source,
        events: src.events.length,
        loaded: src.loaded,
        loading: src.loading,
        error: src.error,
        pageError: page.errorText,
        pageSourceOff: page.sourceOff,
        pageLoading: page.loading,
        pageTexts: collectTexts(page)
      }))
      console.log("PROBE:DONE:true")
      Qt.quit()
    }
  }
}
`
  const errorRun = h.run(template('error'), { FAKE_CAL_MODE: 'error', FAKE_CAL_FIXTURE: h.noneFixture })
  assert.equal(errorRun.result.source, 'none')
  assert.equal(errorRun.result.events, 0)
  assert.equal(errorRun.result.loaded, true)
  assert.equal(errorRun.result.error, 'range failed')
  assert.equal(errorRun.result.pageError, 'range failed')
  assert.equal(errorRun.result.pageSourceOff, false)
  assert.ok(errorRun.result.pageTexts.includes('CALENDAR ERROR'))
  assert.ok(errorRun.result.pageTexts.includes('range failed'))
  assert.ok(!errorRun.result.pageTexts.includes('No calendar source'))

  const noneRun = h.run(template('none'), { FAKE_CAL_MODE: 'ok', FAKE_CAL_FIXTURE: h.noneFixture })
  assert.equal(noneRun.result.source, 'none')
  assert.equal(noneRun.result.events, 0)
  assert.equal(noneRun.result.loaded, true)
  assert.equal(noneRun.result.error, '')
  assert.ok(noneRun.result.pageTexts.includes('No calendar source'))
  assert.ok(noneRun.result.pageTexts.some(text => text.includes('calendar')))

  const invalidRun = h.run(template('invalid'), { FAKE_CAL_MODE: 'invalid' })
  assert.equal(invalidRun.result.source, '')
  assert.equal(invalidRun.result.events, 0)
  assert.equal(invalidRun.result.loaded, false)
  assert.equal(invalidRun.result.error, 'Calendar helper returned invalid data')
  assert.equal(invalidRun.result.pageError, 'Calendar helper returned invalid data')
  assert.ok(invalidRun.result.pageTexts.includes('CALENDAR ERROR'))
  assert.ok(invalidRun.result.pageTexts.includes('Calendar helper returned invalid data'))
})

test('CalendarPage and EventDetail render full records, omit empty fields, and route join/dismiss safely', { skip: SKIP || false }, async () => {
  const qml = `
import QtQuick 6.11
import Quickshell
import "Calendar.js" as Calendar

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 900; implicitHeight: 600

  property real fixedNow: Number(Quickshell.env("FIXED_NOW"))
  property var fixture: JSON.parse(Quickshell.env("FIXTURE_TEXT")).events
  property var standup: fixture.filter(function(e) { return e.id === "b" })[0]
  property var newYear: fixture.filter(function(e) { return e.id === "d" })[0]
  property string joined: ""
  property string dismissed: ""
  property int backs: 0

  function probe(label, value) {
    console.log("PROBE:" + label + ":" + JSON.stringify(value))
  }
  ${COLLECT_TEXTS}

  CalendarPage {
    id: direct
    x: 10; y: 10; width: 672; height: 344
    events: win.fixture
    now: win.fixedNow
    weekStart: 1
    onJoinRequested: function(url) { win.joined = url }
    onDismissRequested: function(key) { win.dismissed = key }
    onBackRequested: function() { win.backs++ }
  }

  CalendarPage {
    id: focused
    x: 10; y: 365; width: 672; height: 344
    events: win.fixture
    now: win.fixedNow
    weekStart: 1
    focusEvent: win.standup
  }

  EventDetail {
    id: detailDirect
    x: 0; y: 0; width: 216; height: 144
    event: win.standup
  }

  EventDetail {
    id: detailBad
    x: 0; y: 0; width: 216; height: 144
    event: ({ title: "Bad link", start: win.standup.start, end: win.standup.end, url: "https://evil.example/x" })
  }

  EventDetail {
    id: detailAllDay
    x: 0; y: 0; width: 216; height: 144
    event: win.newYear
  }

  EventDetail {
    id: detailEmpty
    x: 0; y: 0; width: 216; height: 144
    event: null
  }

  Timer {
    interval: 180
    repeat: false
    running: true
    onTriggered: {
      var page = direct
      win.probe("pageInitial", {
        weeks: page.weeks.length,
        first: page.weeks[0][0].day,
        last: page.weeks[3][6].day,
        rangeLabel: page.rangeLabel,
        selectedLabel: page.selectedLabel,
        dayTitles: page.dayEvents.map(function(e) { return e.title }),
        count: page.count(),
        heightFor: page.heightFor(),
        texts: collectTexts(page)
      })
      win.probe("selectDec31", page.selectDay(win.newYear.start))
      win.probe("dec31Titles", page.dayEvents.map(function(e) { return e.title }))
      win.probe("openStandup", page.openEvent(win.standup))
      win.probe("openBad", page.openEvent({}))
      win.probe("detailVisibleTexts", collectTexts(page))
      win.probe("detailState", {
        title: page.detailEvent ? page.detailEvent.title : "",
        lastRoute: page.lastRoute
      })
      win.probe("joinGood", page.routeJoin("https://meet.google.com/abc-defg-hij"))
      win.probe("joined", win.joined)
      win.probe("joinBad", page.routeJoin("https://evil.example/x"))
      win.probe("joinLookalike", page.routeJoin("https://meet.jit.si.evil.example/x"))
      win.probe("dismissGood", page.routeDismiss("b"))
      win.probe("dismissed", win.dismissed)
      win.probe("dismissBad", page.routeDismiss(""))
      win.probe("dismissControl", page.routeDismiss("a" + String.fromCharCode(10) + "b"))
      win.probe("backDetail", page.back())
      win.probe("detailAfterBack", page.detailEvent === null)
      win.probe("backPage", page.back())
      win.probe("backs", win.backs)
      win.probe("focusedDetail", focused.detailEvent ? focused.detailEvent.id : null)
      win.probe("focusedTexts", collectTexts(focused))
      focused.visible = false
      win.probe("focusedCleared", focused.detailEvent === null)
      focused.visible = true
      focused.focusEvent = win.newYear
      win.probe("focusedAllDay", focused.detailEvent ? focused.detailEvent.id : null)
      win.probe("focusedAllDayTexts", collectTexts(focused))
      focused.closeDetail()
      win.probe("focusedClosed", focused.detailEvent === null)

      win.probe("detailDirect", {
        hasEvent: detailDirect.hasEvent,
        title: detailDirect.detail.title,
        dateLabel: detailDirect.dateLabel,
        when: detailDirect.detail.when,
        location: detailDirect.detail.location,
        description: detailDirect.detail.description,
        joinArgv: detailDirect.joinArgv,
        canJoin: detailDirect.canJoin,
        canDismiss: detailDirect.canDismiss,
        texts: collectTexts(detailDirect)
      })
      win.probe("detailBad", {
        joinArgv: detailBad.joinArgv,
        canJoin: detailBad.canJoin,
        canDismiss: detailBad.canDismiss,
        texts: collectTexts(detailBad)
      })
      win.probe("detailAllDay", {
        hasEvent: detailAllDay.hasEvent,
        dateLabel: detailAllDay.dateLabel,
        when: detailAllDay.detail.when,
        location: detailAllDay.detail.location,
        description: detailAllDay.detail.description,
        joinArgv: detailAllDay.joinArgv,
        canJoin: detailAllDay.canJoin,
        canDismiss: detailAllDay.canDismiss,
        texts: collectTexts(detailAllDay)
      })
      win.probe("detailEmpty", {
        hasEvent: detailEmpty.hasEvent,
        joinArgv: detailEmpty.joinArgv,
        canJoin: detailEmpty.canJoin,
        canDismiss: detailEmpty.canDismiss,
        texts: collectTexts(detailEmpty)
      })
      win.probe("DONE", true)
      Qt.quit()
    }
  }
}
`
  const probes = h.run(qml)
  const initial = probes.pageInitial
  assert.equal(initial.weeks, 4)
  assert.equal(initial.first, 28)
  assert.equal(initial.last, 24)
  assert.equal(initial.rangeLabel, 'Dec 2026 – Jan 2027')
  assert.equal(initial.selectedLabel, 'Tue, Dec 29')
  assert.deepEqual(initial.dayTitles, ['All day <b>planning</b>', 'Standup', 'Lunch'])
  assert.equal(initial.count, 0)
  assert.equal(initial.heightFor, 344)
  assert.ok(initial.texts.includes('Dec 2026 – Jan 2027'))
  assert.ok(initial.texts.includes('Tue, Dec 29'))
  assert.ok(initial.texts.includes('3 events'))
  assert.ok(initial.texts.includes('Standup'))
  assert.ok(initial.texts.includes('All day <b>planning</b>'))
  assert.equal(probes.selectDec31, at(2026, 11, 31))
  assert.deepEqual(probes.dec31Titles, ['New Year'])
  assert.equal(probes.openStandup, true)
  assert.equal(probes.openBad, false)
  assert.ok(probes.detailVisibleTexts.includes('Standup'))
  assert.ok(probes.detailVisibleTexts.includes('Dec 29, 2026'))
  assert.ok(probes.detailVisibleTexts.includes('11:00 – 11:30'))
  assert.ok(probes.detailVisibleTexts.includes('Room 4'))
  assert.ok(probes.detailVisibleTexts.includes('Daily sync\nBring notes'))
  assert.ok(probes.detailVisibleTexts.includes('Join meeting'))
  assert.ok(probes.detailVisibleTexts.includes('Dismiss alert'))
  assert.ok(probes.detailVisibleTexts.includes('LOCATION'))
  assert.ok(probes.detailVisibleTexts.includes('DESCRIPTION'))
  assert.equal(probes.joinGood, 'requested')
  assert.equal(probes.joined, 'https://meet.google.com/abc-defg-hij')
  assert.equal(probes.joinBad, 'invalid')
  assert.equal(probes.joinLookalike, 'invalid')
  assert.equal(probes.dismissGood, 'requested')
  assert.equal(probes.dismissed, 'b')
  assert.equal(probes.dismissBad, 'invalid')
  assert.equal(probes.dismissControl, 'invalid')
  assert.equal(probes.backDetail, 'detail')
  assert.equal(probes.detailAfterBack, true)
  assert.equal(probes.backPage, 'page')
  assert.equal(probes.backs, 1)
  assert.equal(probes.focusedDetail, 'b')
  assert.ok(probes.focusedTexts.includes('Standup'))
  assert.ok(probes.focusedTexts.includes('Join meeting'))
  assert.equal(probes.focusedCleared, true)
  assert.equal(probes.focusedAllDay, 'd')
  assert.ok(probes.focusedAllDayTexts.includes('New Year'))
  assert.ok(probes.focusedAllDayTexts.includes('All-day'))
  assert.ok(!probes.focusedAllDayTexts.includes('Join meeting'))
  assert.ok(!probes.focusedAllDayTexts.includes('LOCATION'))
  assert.equal(probes.focusedClosed, true)

  assert.equal(probes.detailDirect.hasEvent, true)
  assert.equal(probes.detailDirect.title, 'Standup')
  assert.equal(probes.detailDirect.dateLabel, 'Dec 29, 2026')
  assert.equal(probes.detailDirect.when, '11:00 – 11:30')
  assert.equal(probes.detailDirect.location, 'Room 4')
  assert.equal(probes.detailDirect.description, 'Daily sync\nBring notes')
  assert.deepEqual(probes.detailDirect.joinArgv, ['xdg-open', 'https://meet.google.com/abc-defg-hij'])
  assert.equal(probes.detailDirect.canJoin, true)
  assert.equal(probes.detailDirect.canDismiss, true)
  assert.ok(probes.detailDirect.texts.includes('Join meeting'))
  assert.ok(probes.detailDirect.texts.includes('Dismiss alert'))
  assert.ok(probes.detailDirect.texts.includes('LOCATION'))
  assert.ok(probes.detailDirect.texts.includes('DESCRIPTION'))

  assert.equal(probes.detailBad.joinArgv, null)
  assert.equal(probes.detailBad.canJoin, false)
  assert.equal(probes.detailBad.canDismiss, true)
  assert.ok(!probes.detailBad.texts.includes('Join meeting'))
  assert.ok(probes.detailBad.texts.includes('Dismiss alert'))

  assert.equal(probes.detailAllDay.hasEvent, true)
  assert.equal(probes.detailAllDay.dateLabel, 'Dec 31, 2026')
  assert.equal(probes.detailAllDay.when, 'All-day')
  assert.equal(probes.detailAllDay.location, '')
  assert.equal(probes.detailAllDay.description, '')
  assert.equal(probes.detailAllDay.joinArgv, null)
  assert.equal(probes.detailAllDay.canJoin, false)
  assert.equal(probes.detailAllDay.canDismiss, true)
  assert.ok(probes.detailAllDay.texts.includes('New Year'))
  assert.ok(probes.detailAllDay.texts.includes('All-day'))
  assert.ok(probes.detailAllDay.texts.includes('Dismiss alert'))
  assert.ok(!probes.detailAllDay.texts.includes('Join meeting'))
  assert.ok(!probes.detailAllDay.texts.includes('LOCATION'))
  assert.ok(!probes.detailAllDay.texts.includes('DESCRIPTION'))

  assert.equal(probes.detailEmpty.hasEvent, false)
  assert.equal(probes.detailEmpty.joinArgv, null)
  assert.equal(probes.detailEmpty.canJoin, false)
  assert.equal(probes.detailEmpty.canDismiss, false)
  assert.ok(probes.detailEmpty.texts.includes('No event selected'))
  assert.ok(probes.detailEmpty.texts.includes('Back'))
})

test('Home and calendar respect weekStart injection and local navigation without shifting day timestamps', { skip: SKIP || false }, async () => {
  const qml = `
import QtQuick 6.11
import Quickshell

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 720; implicitHeight: 360

  property real fixedNow: Number(Quickshell.env("FIXED_NOW"))
  property var fixture: JSON.parse(Quickshell.env("FIXTURE_TEXT")).events
  property var standup: fixture.filter(function(e) { return e.id === "b" })[0]
  property var newYear: fixture.filter(function(e) { return e.id === "d" })[0]
  property string joined: ""
  property string dismissed: ""
  property string selectedId: ""

  function probe(label, value) {
    console.log("PROBE:" + label + ":" + JSON.stringify(value))
  }
  ${COLLECT_TEXTS}

  CalendarHomePanel {
    id: homeMon
    x: 10; y: 10; width: 216; height: 144
    events: win.fixture
    now: win.fixedNow
    weekStart: 1
    onEventSelected: function(e) { win.selectedId = e.id }
    onJoinRequested: function(url) { win.joined = url }
    onDismissRequested: function(key) { win.dismissed = key }
  }

  CalendarHomePanel {
    id: homeSun
    x: 240; y: 10; width: 216; height: 144
    events: win.fixture
    now: win.fixedNow
    weekStart: 0
  }

  Timer {
    interval: 180
    repeat: false
    running: true
    onTriggered: {
      win.probe("weekStart", {
        monDays: homeMon.weekDays.map(function(d) { return d.day }),
        sunDays: homeSun.weekDays.map(function(d) { return d.day }),
        monFirst: homeMon.weekDays[0].start,
        sunFirst: homeSun.weekDays[0].start,
        monToday: homeMon.todayStart,
        sunToday: homeSun.todayStart,
        monDay: homeMon.dayStart,
        sunDay: homeSun.dayStart,
        monTitles: homeMon.dayEvents.map(function(e) { return e.title }),
        sunTitles: homeSun.dayEvents.map(function(e) { return e.title })
      })
      homeMon.selectDay(win.newYear.start)
      homeMon.hideAllDay = true
      win.probe("monHidden", {
        day: homeMon.dayStart,
        titles: homeMon.dayEvents.map(function(e) { return e.title }),
        hiddenAllDayOnly: homeMon.hiddenAllDayOnly,
        texts: collectTexts(homeMon)
      })
      homeMon.hideAllDay = false
      win.probe("monShown", {
        titles: homeMon.dayEvents.map(function(e) { return e.title }),
        hiddenAllDayOnly: homeMon.hiddenAllDayOnly,
        texts: collectTexts(homeMon)
      })
      homeSun.selectDay(win.newYear.start)
      homeSun.hideAllDay = true
      win.probe("sunHidden", {
        day: homeSun.dayStart,
        titles: homeSun.dayEvents.map(function(e) { return e.title }),
        hiddenAllDayOnly: homeSun.hiddenAllDayOnly,
        texts: collectTexts(homeSun)
      })
      homeSun.hideAllDay = false
      win.probe("sunShown", {
        day: homeSun.dayStart,
        titles: homeSun.dayEvents.map(function(e) { return e.title }),
        hiddenAllDayOnly: homeSun.hiddenAllDayOnly,
        texts: collectTexts(homeSun)
      })
      win.probe("openEvent", homeMon.openEvent(win.standup))
      win.probe("selectedId", win.selectedId)
      win.probe("detailTexts", collectTexts(homeMon))
      win.probe("joinGood", homeMon.routeJoin("https://meet.google.com/abc-defg-hij"))
      win.probe("joined", win.joined)
      win.probe("joinBad", homeMon.routeJoin("https://evil.example/x"))
      win.probe("dismissGood", homeMon.routeDismiss("b"))
      win.probe("dismissed", win.dismissed)
      win.probe("dismissBad", homeMon.routeDismiss(""))
      win.probe("dismissControl", homeMon.routeDismiss("a" + String.fromCharCode(10) + "b"))
      homeMon.closeDetail()
      homeMon.goToday()
      win.probe("localNav", {
        offsetAfterWeek: homeSun.goWeek(1),
        firstAfterWeek: homeSun.weekDays[0].day,
        rangeFirstAfterWeek: homeSun.weekDays[0].start,
        backToday: homeSun.goToday(),
        firstToday: homeSun.weekDays[0].day,
        monOffset: homeMon.activeOffset
      })
      win.probe("DONE", true)
      Qt.quit()
    }
  }
}
`
  const probes = h.run(qml)
  assert.deepEqual(probes.weekStart.monDays, [28, 29, 30, 31, 1, 2, 3])
  assert.deepEqual(probes.weekStart.sunDays, [27, 28, 29, 30, 31, 1, 2])
  assert.equal(probes.weekStart.monFirst, at(2026, 11, 28))
  assert.equal(probes.weekStart.sunFirst, at(2026, 11, 27))
  assert.equal(probes.weekStart.monToday, at(2026, 11, 29))
  assert.equal(probes.weekStart.sunToday, at(2026, 11, 29))
  assert.equal(probes.weekStart.monDay, at(2026, 11, 29))
  assert.equal(probes.weekStart.sunDay, at(2026, 11, 29))
  assert.deepEqual(probes.weekStart.monTitles, ['All day <b>planning</b>', 'Standup', 'Lunch'])
  assert.deepEqual(probes.weekStart.sunTitles, ['All day <b>planning</b>', 'Standup', 'Lunch'])

  assert.equal(probes.monHidden.day, at(2026, 11, 31))
  assert.deepEqual(probes.monHidden.titles, [])
  assert.equal(probes.monHidden.hiddenAllDayOnly, true)
  assert.ok(probes.monHidden.texts.includes('No timed events'))
  assert.ok(probes.monHidden.texts.includes('All-day events are hidden'))
  assert.deepEqual(probes.monShown.titles, ['New Year'])
  assert.equal(probes.monShown.hiddenAllDayOnly, false)
  assert.ok(probes.monShown.texts.includes('New Year'))
  assert.equal(probes.sunHidden.day, at(2026, 11, 31))
  assert.equal(probes.sunShown.day, at(2026, 11, 31))
  assert.deepEqual(probes.sunShown.titles, ['New Year'])

  assert.equal(probes.openEvent, true)
  assert.equal(probes.selectedId, 'b')
  assert.ok(probes.detailTexts.includes('Standup'))
  assert.ok(probes.detailTexts.includes('Join meeting'))
  assert.ok(probes.detailTexts.includes('Dismiss alert'))
  assert.equal(probes.joinGood, 'requested')
  assert.equal(probes.joined, 'https://meet.google.com/abc-defg-hij')
  assert.equal(probes.joinBad, 'invalid')
  assert.equal(probes.dismissGood, 'requested')
  assert.equal(probes.dismissed, 'b')
  assert.equal(probes.dismissBad, 'invalid')
  assert.equal(probes.dismissControl, 'invalid')
  assert.equal(probes.localNav.offsetAfterWeek, 1)
  assert.equal(probes.localNav.firstAfterWeek, 3)
  assert.equal(probes.localNav.rangeFirstAfterWeek, at(2027, 0, 3))
  assert.equal(probes.localNav.backToday, 0)
  assert.equal(probes.localNav.firstToday, 27)
  assert.equal(probes.localNav.monOffset, 0)
})

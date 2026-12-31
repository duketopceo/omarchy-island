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

const FIXED_NOW = at(2026, 11, 29, 10, 0, 0)
const BASE_SEC = Math.floor(FIXED_NOW / 1000)

function reminderDoc() {
  return {
    count: 3,
    active: true,
    tooltip: '3 reminders',
    reminders: [
      { unit: 'tea.timer', timer: 'tea.timer', minutes: 5, message: 'Tea', label: 'Tea', at: BASE_SEC + 300, atTime: '10:05' },
      { unit: 'stretch.timer', timer: 'stretch.timer', minutes: 15, message: 'Stretch', label: 'Stretch', at: BASE_SEC + 900, atTime: '10:15' },
      { unit: 'old.timer', timer: 'old.timer', minutes: 1, message: 'Old', label: 'Old', at: BASE_SEC - 100, atTime: '09:58' }
    ]
  }
}

const FAKE_REMINDER = `#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const args = process.argv.slice(2)
if (process.env.FAKE_REMINDER_LOG) fs.appendFileSync(process.env.FAKE_REMINDER_LOG, JSON.stringify(args) + '\\n')
const modeFile = process.env.FAKE_REMINDER_MODE_FILE || ''
const mode = modeFile && fs.existsSync(modeFile) ? fs.readFileSync(modeFile, 'utf8').trim() : 'ok'
const fixtureFile = process.env.FAKE_REMINDER_FIXTURE

function readDoc() {
  try { return JSON.parse(fs.readFileSync(fixtureFile, 'utf8')) }
  catch (_) { return { count: 0, active: false, tooltip: '', reminders: [] } }
}
function writeDoc(doc) {
  doc.count = doc.reminders.length
  doc.active = doc.count > 0
  fs.writeFileSync(fixtureFile, JSON.stringify(doc))
}
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

(async function () {
  const cmd = args[0] || ''
  const fail = mode === 'fail' ||
    (mode === 'show-fail' && cmd === 'show') ||
    (mode === 'create-fail' && cmd !== 'show' && cmd !== '-i' && cmd !== 'clear') ||
    (mode === 'clear-fail' && cmd === 'clear') ||
    (mode === 'overlay-fail' && cmd === '-i')
  if (mode === 'slow' || (mode === 'slow-show' && cmd === 'show')) await sleep(280)
  if (mode === 'invalid' && cmd === 'show') {
    process.stdout.write('not json\\n')
    process.exit(0)
  }
  if (fail) {
    process.stderr.write((cmd || 'reminder') + ' failed\\n')
    process.exit(cmd === 'show' ? 1 : cmd === 'clear' ? 3 : cmd === '-i' ? 2 : 4)
  }
  if (cmd === 'show') {
    process.stdout.write(JSON.stringify(readDoc()) + '\\n')
    process.exit(0)
  }
  if (cmd === '-i') {
    process.stdout.write('overlay\\n')
    process.exit(0)
  }
  if (cmd === 'clear') {
    const doc = readDoc()
    doc.reminders = []
    writeDoc(doc)
    process.exit(0)
  }
  const minutes = Number(args[0])
  if (!Number.isInteger(minutes) || minutes <= 0) {
    process.stderr.write('invalid minutes\\n')
    process.exit(5)
  }
  const message = args.slice(1).join(' ')
  const doc = readDoc()
  const base = Number(process.env.FAKE_REMINDER_NOW || Math.floor(Date.now() / 1000))
  doc.reminders.push({
    unit: 'fake-' + (doc.reminders.length + 1),
    timer: 'fake-' + (doc.reminders.length + 1) + '.timer',
    minutes: minutes,
    message: message,
    label: message || (minutes + ' min'),
    at: base + minutes * 60,
    atTime: '10:' + String(minutes).padStart(2, '0')
  })
  writeDoc(doc)
  process.exit(0)
})()
`

const SET_MODE = `#!/bin/sh
printf '%s' "$1" > "$FAKE_REMINDER_MODE_FILE"
`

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

  const reminderHelper = path.join(bin, 'fake-reminder')
  fs.writeFileSync(reminderHelper, FAKE_REMINDER)
  fs.chmodSync(reminderHelper, 0o755)
  const setModeHelper = path.join(bin, 'set-mode')
  fs.writeFileSync(setModeHelper, SET_MODE)
  fs.chmodSync(setModeHelper, 0o755)

  const fixture = path.join(tmp, 'reminders.json')
  const modeFile = path.join(tmp, 'reminder-mode')
  fs.writeFileSync(fixture, JSON.stringify(reminderDoc()))
  fs.writeFileSync(modeFile, 'ok')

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
    REMINDER_HELPER: reminderHelper,
    SET_MODE_BIN: setModeHelper,
    FAKE_REMINDER_FIXTURE: fixture,
    FAKE_REMINDER_MODE_FILE: modeFile,
    FAKE_REMINDER_LOG: path.join(logs, 'reminder.log'),
    FAKE_REMINDER_NOW: String(BASE_SEC),
    FIXED_NOW: String(FIXED_NOW)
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

  function resetReminders(mode) {
    fs.writeFileSync(fixture, JSON.stringify(reminderDoc()))
    fs.writeFileSync(modeFile, mode || 'ok')
    fs.rmSync(env.FAKE_REMINDER_LOG, { force: true })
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

  return {
    tmp,
    config,
    bin,
    logs,
    env,
    fixture,
    modeFile,
    reminderHelper,
    resetReminders,
    run,
    stop
  }
}

let h

test.before(async () => {
  if (SKIP) return
  h = await startHarness('island-reminder-ui-')
})

test.after(async () => {
  if (h) await h.stop()
})

test('RemindersPage lists CLI rows, validates create, waits for mutations, and clears all', { skip: SKIP || false }, async () => {
  h.resetReminders('ok')
  const qml = `
import QtQuick 6.11
import Quickshell
import Quickshell.Io

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 720; implicitHeight: 400

  property int changed: 0
  property int stage: 0

  function probe(label, value) {
    console.log("PROBE:" + label + ":" + JSON.stringify(value))
  }
  ${COLLECT_TEXTS}

  RemindersPage {
    id: rem
    x: 24; y: 24; width: 672; height: 344
    executable: Quickshell.env("REMINDER_HELPER")
    autoRefresh: true
    frozen: true
    now: Number(Quickshell.env("FIXED_NOW"))
    onChanged: win.changed++
  }

  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === 0) {
        if (rem.busy || !rem.loaded || rem.rows.length !== 2) return
        win.stage = 1
        win.probe("initial", {
          loaded: rem.loaded,
          error: rem.error,
          count: rem.count,
          titles: rem.rows.map(function(r) { return r.title }),
          entry: { active: rem.entry.active, count: rem.entry.count, label: rem.entry.label },
          canClear: rem.canClear,
          changed: win.changed,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          texts: collectTexts(rem)
        })
        var v = []
        v.push({ kind: "zero", result: rem.create("0", ""), error: rem.error })
        v.push({ kind: "fraction", result: rem.create("1.5", ""), error: rem.error })
        v.push({ kind: "negative", result: rem.create("-3", ""), error: rem.error })
        v.push({ kind: "blank", result: rem.create("   ", ""), error: rem.error })
        v.push({ kind: "longmsg", result: rem.create("5", "x".repeat(201)), error: rem.error })
        v.push({ kind: "newline", result: rem.create("5", "a" + String.fromCharCode(10) + "b"), error: rem.error })
        win.probe("validation", v)
        win.probe("validationState", {
          rows: rem.rows.length,
          count: rem.count,
          busy: rem.busy,
          loaded: rem.loaded,
          lastArgv: rem.lastArgv,
          texts: collectTexts(rem)
        })
        rem.minutesText = "5"
        rem.messageText = "Coffee break"
        var started = rem.create(rem.minutesText, rem.messageText)
        win.probe("createImmediate", {
          result: started,
          busy: rem.busy,
          count: rem.count,
          rows: rem.rows.length,
          titles: rem.rows.map(function(r) { return r.title }),
          minutesText: rem.minutesText,
          messageText: rem.messageText,
          canClear: rem.canClear,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          pendingType: rem.state.pending ? rem.state.pending.type : null,
          texts: collectTexts(rem)
        })
        var calls = {
          refresh: rem.refresh(),
          clear: rem.clearAll(),
          overlay: rem.openOverlay(),
          create: rem.create("6", "Other")
        }
        win.probe("createBusyCalls", calls)
        win.probe("afterBusyCalls", { busy: rem.busy, rows: rem.rows.length, lastResult: rem.lastResult })
        return
      }
      if (win.stage === 1) {
        if (rem.busy || !rem.loaded || rem.rows.length !== 3) return
        if (rem.lastArgv.length < 2 || rem.lastArgv[1] !== "show") return
        if (rem.lastResult !== "done") return
        win.stage = 2
        win.probe("createDone", {
          count: rem.count,
          titles: rem.rows.map(function(r) { return r.title }),
          entry: { active: rem.entry.active, count: rem.entry.count, label: rem.entry.label },
          minutesText: rem.minutesText,
          messageText: rem.messageText,
          canClear: rem.canClear,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          changed: win.changed,
          texts: collectTexts(rem)
        })
        var ov = rem.openOverlay()
        win.probe("overlayImmediate", {
          result: ov,
          busy: rem.busy,
          rows: rem.rows.length,
          lastArgv: rem.lastArgv,
          lastResult: rem.lastResult
        })
        return
      }
      if (win.stage === 2) {
        if (rem.busy || rem.lastResult !== "done" || rem.lastArgv[1] !== "-i") return
        win.stage = 3
        win.probe("overlayDone", {
          error: rem.error,
          rows: rem.rows.length,
          count: rem.count,
          changed: win.changed,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          texts: collectTexts(rem)
        })
        var cl = rem.clearAll()
        win.probe("clearImmediate", {
          result: cl,
          busy: rem.busy,
          rows: rem.rows.length,
          count: rem.count,
          canClear: rem.canClear,
          lastArgv: rem.lastArgv,
          lastResult: rem.lastResult
        })
        return
      }
      if (win.stage === 3) {
        if (rem.busy || !rem.loaded || rem.rows.length !== 0) return
        if (rem.lastArgv.length < 2 || rem.lastArgv[1] !== "show") return
        if (rem.lastResult !== "done") return
        win.stage = 4
        win.probe("clearDone", {
          loaded: rem.loaded,
          error: rem.error,
          rows: rem.rows.length,
          count: rem.count,
          entry: { active: rem.entry.active, count: rem.entry.count, label: rem.entry.label },
          canClear: rem.canClear,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          changed: win.changed,
          perItemApi: typeof rem.cancel === "function" || typeof rem.clearOne === "function",
          texts: collectTexts(rem)
        })
        finishTimer.start()
        return
      }
    }
  }

  Timer {
    id: finishTimer
    interval: 180
    repeat: false
    onTriggered: {
      win.probe("DONE", true)
      Qt.quit()
    }
  }
}
`
  const probes = h.run(qml)
  const initial = probes.initial
  assert.equal(initial.loaded, true)
  assert.equal(initial.error, '')
  assert.equal(initial.count, 2)
  assert.deepEqual(initial.titles, ['Tea', 'Stretch'])
  assert.deepEqual(initial.entry, { active: true, count: 2, label: '2 reminders' })
  assert.equal(initial.canClear, true)
  assert.equal(initial.changed, 1)
  assert.equal(initial.lastResult, 'done')
  assert.deepEqual(initial.lastArgv.slice(1), ['show', '--json'])
  assert.ok(initial.texts.includes('Reminders'))
  assert.ok(initial.texts.includes('Tea'))
  assert.ok(initial.texts.includes('Stretch'))
  assert.ok(initial.texts.includes('5:00'))
  assert.ok(initial.texts.includes('15m'))
  assert.ok(initial.texts.includes('Open Omarchy'))
  assert.ok(initial.texts.includes('Clear all'))
  assert.ok(initial.texts.includes('Add'))
  assert.ok(initial.texts.includes('2 reminders'))
  assert.ok(initial.texts.some(text => text.includes('individual cancel is not available')))
  assert.ok(!initial.texts.includes('Loading reminders…'))
  assert.ok(!initial.texts.includes('No reminders'))
  assert.ok(!initial.texts.includes('Old'))

  const validation = Object.fromEntries(probes.validation.map(v => [v.kind, v]))
  assert.equal(validation.zero.result, 'invalid')
  assert.equal(validation.zero.error, 'Minutes must be greater than zero')
  assert.equal(validation.fraction.result, 'invalid')
  assert.equal(validation.fraction.error, 'Enter a whole number of minutes')
  assert.equal(validation.negative.result, 'invalid')
  assert.equal(validation.negative.error, 'Enter a whole number of minutes')
  assert.equal(validation.blank.result, 'invalid')
  assert.equal(validation.blank.error, 'Enter a whole number of minutes')
  assert.equal(validation.longmsg.result, 'invalid')
  assert.equal(validation.longmsg.error, 'Message must be 200 characters or fewer')
  assert.equal(validation.newline.result, 'invalid')
  assert.equal(validation.newline.error, 'Message must be a single line')
  assert.equal(probes.validationState.rows, 2)
  assert.equal(probes.validationState.count, 2)
  assert.equal(probes.validationState.busy, false)
  assert.equal(probes.validationState.loaded, true)
  assert.deepEqual(probes.validationState.lastArgv.slice(1), ['show', '--json'])
  assert.ok(probes.validationState.texts.includes('Message must be a single line'))
  assert.ok(probes.validationState.texts.includes('Tea'))

  const ci = probes.createImmediate
  assert.equal(ci.result, 'started')
  assert.equal(ci.busy, true)
  assert.equal(ci.count, 2)
  assert.equal(ci.rows, 2)
  assert.deepEqual(ci.titles, ['Tea', 'Stretch'])
  assert.equal(ci.minutesText, '5')
  assert.equal(ci.messageText, 'Coffee break')
  assert.equal(ci.canClear, false)
  assert.equal(ci.lastResult, 'started')
  assert.deepEqual(ci.lastArgv.slice(1), ['5', 'Coffee break'])
  assert.equal(ci.pendingType, 'create')
  assert.ok(ci.texts.includes('Working…'))
  assert.ok(ci.texts.includes('Tea'))
  assert.deepEqual(probes.createBusyCalls, { refresh: 'busy', clear: 'busy', overlay: 'busy', create: 'busy' })
  assert.equal(probes.afterBusyCalls.busy, true)
  assert.equal(probes.afterBusyCalls.rows, 2)
  assert.equal(probes.afterBusyCalls.lastResult, 'busy')

  const cd = probes.createDone
  assert.equal(cd.count, 3)
  assert.deepEqual(cd.titles, ['Coffee break', 'Tea', 'Stretch'])
  assert.deepEqual(cd.entry, { active: true, count: 3, label: '3 reminders' })
  assert.equal(cd.minutesText, '')
  assert.equal(cd.messageText, '')
  assert.equal(cd.canClear, true)
  assert.equal(cd.lastResult, 'done')
  assert.deepEqual(cd.lastArgv.slice(1), ['show', '--json'])
  assert.equal(cd.changed, 2)
  assert.ok(cd.texts.includes('Coffee break'))
  assert.ok(cd.texts.includes('Tea'))
  assert.ok(cd.texts.includes('Stretch'))
  assert.ok(cd.texts.includes('3 reminders'))
  assert.ok(cd.texts.includes('5 min · 10:05'))

  assert.equal(probes.overlayImmediate.result, 'started')
  assert.equal(probes.overlayImmediate.busy, true)
  assert.equal(probes.overlayImmediate.rows, 3)
  assert.deepEqual(probes.overlayImmediate.lastArgv.slice(1), ['-i'])
  assert.equal(probes.overlayImmediate.lastResult, 'started')
  assert.equal(probes.overlayDone.error, '')
  assert.equal(probes.overlayDone.rows, 3)
  assert.equal(probes.overlayDone.count, 3)
  assert.equal(probes.overlayDone.changed, 2)
  assert.equal(probes.overlayDone.lastResult, 'done')
  assert.deepEqual(probes.overlayDone.lastArgv.slice(1), ['-i'])
  assert.ok(probes.overlayDone.texts.includes('Coffee break'))

  assert.equal(probes.clearImmediate.result, 'started')
  assert.equal(probes.clearImmediate.busy, true)
  assert.equal(probes.clearImmediate.rows, 3)
  assert.equal(probes.clearImmediate.count, 3)
  assert.equal(probes.clearImmediate.canClear, false)
  assert.deepEqual(probes.clearImmediate.lastArgv.slice(1), ['clear'])
  assert.equal(probes.clearImmediate.lastResult, 'started')

  const clearDone = probes.clearDone
  assert.equal(clearDone.loaded, true)
  assert.equal(clearDone.error, '')
  assert.equal(clearDone.rows, 0)
  assert.equal(clearDone.count, 0)
  assert.deepEqual(clearDone.entry, { active: false, count: 0, label: '0 reminders' })
  assert.equal(clearDone.canClear, false)
  assert.equal(clearDone.lastResult, 'done')
  assert.deepEqual(clearDone.lastArgv.slice(1), ['show', '--json'])
  assert.equal(clearDone.changed, 3)
  assert.equal(clearDone.perItemApi, false)
  assert.ok(clearDone.texts.includes('No reminders'))
  assert.ok(clearDone.texts.includes("Add a reminder or open Omarchy's overlay"))
  assert.ok(!clearDone.texts.includes('Tea'))
  assert.ok(!clearDone.texts.includes('Coffee break'))
  assert.ok(!clearDone.texts.some(text => text.includes('individual cancel is not available')))

  assert.deepEqual(readJsonLines(h.env.FAKE_REMINDER_LOG), [
    ['show', '--json'],
    ['5', 'Coffee break'],
    ['show', '--json'],
    ['-i'],
    ['clear'],
    ['show', '--json']
  ])
})

test('RemindersPage surfaces initial, invalid JSON, create, overlay, and clear failures without fake rows', { skip: SKIP || false }, async () => {
  h.resetReminders('show-fail')
  const qml = `
import QtQuick 6.11
import Quickshell
import Quickshell.Io

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 720; implicitHeight: 400

  property int changed: 0
  property int stage: 0
  property int modeNext: 0

  function probe(label, value) {
    console.log("PROBE:" + label + ":" + JSON.stringify(value))
  }
  function switchMode(mode, next) {
    win.modeNext = next
    modeProc.command = [Quickshell.env("SET_MODE_BIN"), mode]
    modeProc.running = true
  }
  function onModeReady() {
    if (win.modeNext === 2) {
      win.stage = 2
      rem.refresh()
    } else if (win.modeNext === 3) {
      win.stage = 3
      rem.refresh()
    } else if (win.modeNext === 4) {
      win.stage = 4
      rem.refresh()
    } else if (win.modeNext === 5) {
      win.stage = 5
      rem.minutesText = "4"
      rem.messageText = "Fail"
      rem.create(rem.minutesText, rem.messageText)
    } else if (win.modeNext === 6) {
      win.stage = 6
      rem.openOverlay()
    } else if (win.modeNext === 7) {
      win.stage = 7
      rem.openOverlay()
    } else if (win.modeNext === 8) {
      win.stage = 8
      rem.clearAll()
    } else if (win.modeNext === 9) {
      win.stage = 9
      rem.refresh()
    }
  }
  ${COLLECT_TEXTS}

  Process {
    id: modeProc
    command: []
    onExited: function() { win.onModeReady() }
  }

  RemindersPage {
    id: rem
    x: 24; y: 24; width: 672; height: 344
    executable: Quickshell.env("REMINDER_HELPER")
    autoRefresh: true
    frozen: true
    now: Number(Quickshell.env("FIXED_NOW"))
    onChanged: win.changed++
  }

  Timer {
    interval: 25
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === 0) {
        if (rem.busy || rem.lastResult !== "error" || rem.error !== "show failed") return
        win.stage = 1
        win.probe("initialError", {
          loaded: rem.loaded,
          error: rem.error,
          rows: rem.rows.length,
          count: rem.count,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          changed: win.changed,
          texts: collectTexts(rem)
        })
        win.switchMode("invalid", 2)
        return
      }
      if (win.stage === 2) {
        if (rem.busy || rem.lastResult !== "error" || rem.error !== "Invalid reminder JSON") return
        win.probe("invalidError", {
          loaded: rem.loaded,
          error: rem.error,
          rows: rem.rows.length,
          lastResult: rem.lastResult,
          changed: win.changed,
          texts: collectTexts(rem)
        })
        win.switchMode("show-fail", 3)
        return
      }
      if (win.stage === 3) {
        if (rem.busy || rem.lastResult !== "error" || rem.error !== "show failed") return
        if (rem.lastArgv.length < 2 || rem.lastArgv[1] !== "show") return
        win.probe("showFailRefresh", {
          loaded: rem.loaded,
          error: rem.error,
          lastResult: rem.lastResult,
          changed: win.changed,
          texts: collectTexts(rem)
        })
        win.switchMode("ok", 4)
        return
      }
      if (win.stage === 4) {
        if (rem.busy || !rem.loaded || rem.error !== "" || rem.rows.length !== 2 || rem.lastResult !== "done") return
        win.probe("recovered", {
          loaded: rem.loaded,
          error: rem.error,
          rows: rem.rows.length,
          titles: rem.rows.map(function(r) { return r.title }),
          count: rem.count,
          changed: win.changed,
          texts: collectTexts(rem)
        })
        win.switchMode("create-fail", 5)
        return
      }
      if (win.stage === 5) {
        if (rem.busy || rem.lastResult !== "error" || rem.error !== "4 failed") return
        win.probe("createFail", {
          error: rem.error,
          loaded: rem.loaded,
          rows: rem.rows.length,
          titles: rem.rows.map(function(r) { return r.title }),
          count: rem.count,
          minutesText: rem.minutesText,
          messageText: rem.messageText,
          canClear: rem.canClear,
          changed: win.changed,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          texts: collectTexts(rem)
        })
        win.switchMode("overlay-fail", 6)
        return
      }
      if (win.stage === 6) {
        if (rem.busy || rem.lastResult !== "error" || rem.error !== "-i failed") return
        win.probe("overlayFail", {
          error: rem.error,
          loaded: rem.loaded,
          rows: rem.rows.length,
          changed: win.changed,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          texts: collectTexts(rem)
        })
        win.switchMode("ok", 7)
        return
      }
      if (win.stage === 7) {
        if (rem.busy || rem.lastResult !== "done" || rem.error !== "") return
        if (rem.lastArgv.length < 2 || rem.lastArgv[1] !== "-i") return
        win.probe("overlaySuccessClearsError", {
          error: rem.error,
          loaded: rem.loaded,
          rows: rem.rows.length,
          count: rem.count,
          changed: win.changed,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          texts: collectTexts(rem)
        })
        win.switchMode("clear-fail", 8)
        return
      }
      if (win.stage === 8) {
        if (rem.busy || rem.lastResult !== "error" || rem.error !== "clear failed") return
        win.probe("clearFail", {
          error: rem.error,
          loaded: rem.loaded,
          rows: rem.rows.length,
          count: rem.count,
          canClear: rem.canClear,
          changed: win.changed,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          texts: collectTexts(rem)
        })
        win.switchMode("ok", 9)
        return
      }
      if (win.stage === 9) {
        if (rem.busy || !rem.loaded || rem.error !== "" || rem.rows.length !== 2 || rem.lastResult !== "done") return
        win.stage = 10
        win.probe("clearFailRecovered", {
          error: rem.error,
          loaded: rem.loaded,
          rows: rem.rows.length,
          titles: rem.rows.map(function(r) { return r.title }),
          count: rem.count,
          changed: win.changed,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv
        })
        finishTimer.start()
        return
      }
    }
  }

  Timer {
    id: finishTimer
    interval: 180
    repeat: false
    onTriggered: {
      win.probe("DONE", true)
      Qt.quit()
    }
  }
}
`
  const probes = h.run(qml)
  assert.equal(probes.initialError.loaded, false)
  assert.equal(probes.initialError.error, 'show failed')
  assert.equal(probes.initialError.rows, 0)
  assert.equal(probes.initialError.count, 0)
  assert.equal(probes.initialError.lastResult, 'error')
  assert.deepEqual(probes.initialError.lastArgv.slice(1), ['show', '--json'])
  assert.equal(probes.initialError.changed, 0)
  assert.ok(probes.initialError.texts.includes('show failed'))
  assert.ok(!probes.initialError.texts.includes('Loading reminders…'))
  assert.ok(!probes.initialError.texts.includes('No reminders'))

  assert.equal(probes.invalidError.loaded, false)
  assert.equal(probes.invalidError.error, 'Invalid reminder JSON')
  assert.equal(probes.invalidError.rows, 0)
  assert.equal(probes.invalidError.changed, 0)
  assert.ok(probes.invalidError.texts.includes('Invalid reminder JSON'))
  assert.ok(!probes.invalidError.texts.includes('No reminders'))

  assert.equal(probes.showFailRefresh.error, 'show failed')
  assert.equal(probes.showFailRefresh.changed, 0)
  assert.ok(probes.showFailRefresh.texts.includes('show failed'))

  assert.equal(probes.recovered.loaded, true)
  assert.equal(probes.recovered.error, '')
  assert.equal(probes.recovered.rows, 2)
  assert.deepEqual(probes.recovered.titles, ['Tea', 'Stretch'])
  assert.equal(probes.recovered.count, 2)
  assert.equal(probes.recovered.changed, 1)
  assert.ok(probes.recovered.texts.includes('Tea'))
  assert.ok(probes.recovered.texts.includes('2 reminders'))

  const cf = probes.createFail
  assert.equal(cf.error, '4 failed')
  assert.equal(cf.loaded, true)
  assert.equal(cf.rows, 2)
  assert.deepEqual(cf.titles, ['Tea', 'Stretch'])
  assert.equal(cf.count, 2)
  assert.equal(cf.minutesText, '4')
  assert.equal(cf.messageText, 'Fail')
  assert.equal(cf.canClear, true)
  assert.equal(cf.changed, 1)
  assert.equal(cf.lastResult, 'error')
  assert.deepEqual(cf.lastArgv.slice(1), ['4', 'Fail'])
  assert.ok(cf.texts.includes('4 failed'))
  assert.ok(cf.texts.includes('Tea'))

  const of = probes.overlayFail
  assert.equal(of.error, '-i failed')
  assert.equal(of.loaded, true)
  assert.equal(of.rows, 2)
  assert.equal(of.changed, 1)
  assert.equal(of.lastResult, 'error')
  assert.deepEqual(of.lastArgv.slice(1), ['-i'])
  assert.ok(of.texts.includes('-i failed'))
  assert.ok(of.texts.includes('Tea'))

  const os = probes.overlaySuccessClearsError
  assert.equal(os.error, '')
  assert.equal(os.loaded, true)
  assert.equal(os.rows, 2)
  assert.equal(os.count, 2)
  assert.equal(os.changed, 1)
  assert.equal(os.lastResult, 'done')
  assert.deepEqual(os.lastArgv.slice(1), ['-i'])
  assert.ok(os.texts.includes('Tea'))
  assert.ok(!os.texts.includes('-i failed'))

  const clf = probes.clearFail
  assert.equal(clf.error, 'clear failed')
  assert.equal(clf.loaded, true)
  assert.equal(clf.rows, 2)
  assert.equal(clf.count, 2)
  assert.equal(clf.canClear, true)
  assert.equal(clf.changed, 1)
  assert.equal(clf.lastResult, 'error')
  assert.deepEqual(clf.lastArgv.slice(1), ['clear'])
  assert.ok(clf.texts.includes('clear failed'))
  assert.ok(clf.texts.includes('Tea'))

  const rec = probes.clearFailRecovered
  assert.equal(rec.error, '')
  assert.equal(rec.loaded, true)
  assert.equal(rec.rows, 2)
  assert.deepEqual(rec.titles, ['Tea', 'Stretch'])
  assert.equal(rec.count, 2)
  assert.equal(rec.changed, 2)
  assert.equal(rec.lastResult, 'done')
  assert.deepEqual(rec.lastArgv.slice(1), ['show', '--json'])

  assert.deepEqual(readJsonLines(h.env.FAKE_REMINDER_LOG), [
    ['show', '--json'],
    ['show', '--json'],
    ['show', '--json'],
    ['show', '--json'],
    ['4', 'Fail'],
    ['-i'],
    ['-i'],
    ['clear'],
    ['show', '--json']
  ])
})

test('RemindersPage busy guard blocks races and keeps old rows until the CLI finishes', { skip: SKIP || false }, async () => {
  h.resetReminders('slow')
  const qml = `
import QtQuick 6.11
import Quickshell
import Quickshell.Io

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 720; implicitHeight: 400

  property int changed: 0
  property int stage: 0

  function probe(label, value) {
    console.log("PROBE:" + label + ":" + JSON.stringify(value))
  }
  ${COLLECT_TEXTS}

  RemindersPage {
    id: rem
    x: 24; y: 24; width: 672; height: 344
    executable: Quickshell.env("REMINDER_HELPER")
    autoRefresh: true
    frozen: true
    now: Number(Quickshell.env("FIXED_NOW"))
    onChanged: win.changed++
  }

  Timer {
    interval: 20
    repeat: true
    running: true
    onTriggered: {
      if (win.stage === 0) {
        if (!rem.busy) return
        win.stage = 1
        win.probe("initialBusy", {
          busy: rem.busy,
          loaded: rem.loaded,
          rows: rem.rows.length,
          count: rem.count,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          texts: collectTexts(rem)
        })
        return
      }
      if (win.stage === 1) {
        if (rem.busy || !rem.loaded || rem.rows.length !== 2 || rem.lastResult !== "done") return
        win.stage = 2
        win.probe("initialLoaded", {
          loaded: rem.loaded,
          rows: rem.rows.length,
          titles: rem.rows.map(function(r) { return r.title }),
          count: rem.count,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          changed: win.changed
        })
        rem.minutesText = "7"
        rem.messageText = "Slow add"
        var started = rem.create("7", "Slow add")
        win.probe("createImmediate", {
          result: started,
          busy: rem.busy,
          loaded: rem.loaded,
          rows: rem.rows.length,
          count: rem.count,
          titles: rem.rows.map(function(r) { return r.title }),
          canClear: rem.canClear,
          minutesText: rem.minutesText,
          messageText: rem.messageText,
          pendingType: rem.state.pending ? rem.state.pending.type : null,
          lastArgv: rem.lastArgv,
          lastResult: rem.lastResult,
          texts: collectTexts(rem)
        })
        win.probe("busyCalls", {
          refresh: rem.refresh(),
          clear: rem.clearAll(),
          overlay: rem.openOverlay(),
          create: rem.create("8", "Other")
        })
        return
      }
      if (win.stage === 2) {
        if (rem.busy || !rem.loaded || rem.rows.length !== 3) return
        if (rem.lastArgv.length < 2 || rem.lastArgv[1] !== "show") return
        if (rem.lastResult !== "done") return
        win.stage = 3
        win.probe("createDone", {
          loaded: rem.loaded,
          error: rem.error,
          rows: rem.rows.length,
          count: rem.count,
          titles: rem.rows.map(function(r) { return r.title }),
          entry: { active: rem.entry.active, count: rem.entry.count, label: rem.entry.label },
          minutesText: rem.minutesText,
          messageText: rem.messageText,
          canClear: rem.canClear,
          lastResult: rem.lastResult,
          lastArgv: rem.lastArgv,
          changed: win.changed,
          texts: collectTexts(rem)
        })
        finishTimer.start()
        return
      }
    }
  }

  Timer {
    id: finishTimer
    interval: 180
    repeat: false
    onTriggered: {
      win.probe("DONE", true)
      Qt.quit()
    }
  }
}
`
  const probes = h.run(qml)
  assert.equal(probes.initialBusy.busy, true)
  assert.equal(probes.initialBusy.loaded, false)
  assert.equal(probes.initialBusy.rows, 0)
  assert.equal(probes.initialBusy.count, 0)
  assert.equal(probes.initialBusy.lastResult, 'started')
  assert.deepEqual(probes.initialBusy.lastArgv.slice(1), ['show', '--json'])
  assert.ok(probes.initialBusy.texts.includes('Loading reminders…'))
  assert.ok(probes.initialBusy.texts.includes('Working…'))

  assert.equal(probes.initialLoaded.loaded, true)
  assert.equal(probes.initialLoaded.rows, 2)
  assert.deepEqual(probes.initialLoaded.titles, ['Tea', 'Stretch'])
  assert.equal(probes.initialLoaded.count, 2)
  assert.equal(probes.initialLoaded.lastResult, 'done')
  assert.deepEqual(probes.initialLoaded.lastArgv.slice(1), ['show', '--json'])
  assert.equal(probes.initialLoaded.changed, 1)

  const ci = probes.createImmediate
  assert.equal(ci.result, 'started')
  assert.equal(ci.busy, true)
  assert.equal(ci.loaded, true)
  assert.equal(ci.rows, 2)
  assert.equal(ci.count, 2)
  assert.deepEqual(ci.titles, ['Tea', 'Stretch'])
  assert.equal(ci.canClear, false)
  assert.equal(ci.minutesText, '7')
  assert.equal(ci.messageText, 'Slow add')
  assert.equal(ci.pendingType, 'create')
  assert.deepEqual(ci.lastArgv.slice(1), ['7', 'Slow add'])
  assert.equal(ci.lastResult, 'started')
  assert.ok(ci.texts.includes('Working…'))
  assert.ok(ci.texts.includes('Tea'))
  assert.deepEqual(probes.busyCalls, { refresh: 'busy', clear: 'busy', overlay: 'busy', create: 'busy' })

  const cd = probes.createDone
  assert.equal(cd.loaded, true)
  assert.equal(cd.error, '')
  assert.equal(cd.rows, 3)
  assert.equal(cd.count, 3)
  assert.deepEqual(cd.titles, ['Tea', 'Slow add', 'Stretch'])
  assert.deepEqual(cd.entry, { active: true, count: 3, label: '3 reminders' })
  assert.equal(cd.minutesText, '')
  assert.equal(cd.messageText, '')
  assert.equal(cd.canClear, true)
  assert.equal(cd.lastResult, 'done')
  assert.deepEqual(cd.lastArgv.slice(1), ['show', '--json'])
  assert.equal(cd.changed, 2)
  assert.ok(cd.texts.includes('Tea'))
  assert.ok(cd.texts.includes('Slow add'))
  assert.ok(cd.texts.includes('Stretch'))
  assert.ok(cd.texts.includes('3 reminders'))

  assert.deepEqual(readJsonLines(h.env.FAKE_REMINDER_LOG), [
    ['show', '--json'],
    ['7', 'Slow add'],
    ['show', '--json']
  ])
})

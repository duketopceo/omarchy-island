'use strict'

// Isolated headless proof for the cloned omarchy.osd panel bridge. Nothing
// reads or mutates the live shell, config, audio, or displays.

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
  if (res.error) throw new Error('quickshell failed to run: ' + res.error.message + '\n' + clean.slice(0, 2000) + '\n--- tail ---\n' + clean.slice(-3000))
  if (res.status !== 0 || probes.DONE !== true) {
    throw new Error('quickshell probe failed (status ' + res.status + ', signal ' + res.signal +
      ')\n' + clean.slice(-7000))
  }
  return { probes, clean, status: res.status }
}

const QML = String.raw`
import QtQuick 6.11
import Quickshell
import Quickshell.Io
import qs.Commons as Commons
import "Audio.js" as Audio

Item {
  id: root
  width: 1728
  height: 1117

  property int failures: 0
  property var checks: []
  property int stage: 0
  property int wait: 0
  property bool finished: false
  property var win: null
  property real expiresAt: 0
  property real holdAt: 0
  property var fakeShell: ({ updateEntryInline: function(id, e) { return true } })

  function probe(k, v) { console.log("PROBE:" + k + ":" + JSON.stringify(v)) }
  function check(ok, msg) {
    root.checks.push({ ok: ok === true, msg: msg })
    if (ok !== true) root.failures++
  }
  function finish() {
    var failed = []
    for (var i = 0; i < root.checks.length; i++) if (!root.checks[i].ok) failed.push(root.checks[i].msg)
    root.probe("RESULT", { failures: root.failures, failed: failed, passed: root.checks.length - root.failures })
    root.probe("DONE", true)
    root.finished = true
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

  Component {
    id: islandComponent
    Island {
      shell: root.fakeShell
      manifest: ({ id: "io.github.duketopceo.island" })
    }
  }

  Loader {
    id: serviceLoader
    active: false
    sourceComponent: islandComponent
  }

  IslandOsdBridge {
    id: bridge
    manifest: ({ id: "io.github.duketopceo.island" })
    service: serviceLoader.item
  }

  Timer {
    interval: 60
    repeat: true
    running: !root.finished
    onTriggered: {
      root.wait++
      if (root.wait > 450) {
        root.check(false, "stage timeout " + root.stage + " wait=" + root.wait)
        root.probe("DEBUG", {
          stage: root.stage, bridgeOpen: bridge.opened, pending: bridge.hasPending,
          service: !!serviceLoader.item,
          top: root.win && root.win.layout.top ? root.win.layout.top.id : null,
          nativeOpen: serviceLoader.item ? serviceLoader.item.hudSource.nativeOsdOpen : null
        })
        root.finish()
        return
      }

      var island = serviceLoader.item
      if (island && !root.win)
        root.win = island.windowFor(Quickshell.screens.length > 0 ? Quickshell.screens[0].name : "")

      if (root.stage === 0) {
        if (Quickshell.screens.length === 0) return
        Commons.Style.reduceMotion = true
        var payload = JSON.stringify({
          icon: "volume-high", message: "", value: "57", max: "100",
          progressText: "57%", duration: "2200",
          audioSink: "alsa_output.platform-sound.HiFi__Headphones__sink"
        })
        root.check(bridge.open("{broken") === false, "invalid payload is rejected before queueing")
        root.check(bridge.hasPending === false, "invalid payload stays out of the queue")
        var queued = bridge.open(payload)
        root.check(queued === true, "queued open returns true before service")
        root.check(bridge.hasPending === true, "payload waits in the bridge queue")
        root.check(bridge.opened === true, "bridge reports opened while queued")
        root.check(bridge.service === null || bridge.service === undefined, "service starts absent")
        root.probe("QUEUED", { queued: queued, pending: bridge.hasPending, opened: bridge.opened })
        serviceLoader.active = true
        root.stage = 1
        root.wait = 0
        return
      }

      if (!island || !root.win) return
      var top = root.win.layout.top
      var pill = root.findPillItem(root.win.contentItem)

      if (root.stage === 1) {
        if (!top || top.id !== "hud") return
        root.expiresAt = Number(island.hudSource.model.native.until)
        root.check(bridge.hasPending === false, "queued payload flushes when service arrives")
        root.check(bridge.opened === true, "bridge opened after flush")
        root.check(island.hudSource.nativeOsdOpen === true, "HUD source reports native OSD open")
        root.check(island.hudEffective === false, "local interactive HUD is disabled in this run")
        root.check(island.hudSource.volumeAvailable === false, "volume drag capability is off")
        root.check(top.native === true, "top activity is native")
        root.check(top.kind === "volume", "volume payload keeps volume kind")
        root.check(top.hasProgress === true, "volume payload draws progress")
        root.check(top.level === 0.56 || top.level === 0.57, "progress level follows payload")
        root.check(top.text === "57%", "volume readout is 57 percent")
        root.check(top.icon === "headphones", "headphone sink maps to the headphones icon")
        root.check(top.outputKind === "headphones", "headphone sink output kind is preserved")
        root.check(top.glyph === Audio.outputIcon("headphones").glyph,
          "headphone sink uses the drawn headphones glyph")
        root.check(String(top.glyph || "").length > 0, "volume glyph is present")
        root.check(pill !== null, "pill found")
        root.check(pill && pill.hudNative === true, "pill sees native HUD")
        root.check(pill && pill.hudHasBar === true, "pill shows native progress bar")
        var icon = root.byName(root.win.contentItem, "hudNativeIcon")
        var bar = root.byName(root.win.contentItem, "hudBarArea")
        var track = root.byName(root.win.contentItem, "hudBarTrack")
        var fill = root.byName(root.win.contentItem, "hudBarFill")
        var msg = root.byName(root.win.contentItem, "hudNativeText")
        var drag = root.byName(root.win.contentItem, "hudDragArea")
        root.check(icon && icon.visible === true, "native icon is visible")
        root.check(bar && bar.visible === true, "native progress bar is visible")
        root.check(msg && msg.visible === false, "message text is hidden for progress payload")
        root.check(drag && drag.enabled === false, "drag is disabled while HUD setting is off")
        root.check(pill && pill.dropHeight === 24 && pill.height === pill.bandHeight + 24,
          "native HUD drops 24px below the notch")
        root.check(pill && pill.hudDropW === 204 && pill.hudDropW < pill.width,
          "native HUD drop lobe hugs its icon and bar")
        root.check(root.win.want.h === pill.height, "body target matches the dropped HUD height")
        var outline = root.byName(root.win.contentItem, "islandOutline")
        root.check(outline && outline.g && outline.g.dropWidth === pill.hudDropW,
          "outline lobe matches the content-width drop")
        root.check(outline && outline.g && outline.g.bandHeight === pill.bandHeight,
          "outline keeps the full top band")
        var lobeLeft = pill ? (pill.width - pill.hudDropW) / 2 : 0
        var lobeRight = pill ? lobeLeft + pill.hudDropW : 0
        root.check(outline && outline.g && Math.abs(outline.g.lobeX - lobeLeft) <= 1,
          "outline lobe is centered under the notch")
        var iconPos = icon ? icon.mapToItem(pill, 0, 0) : null
        var barPos = bar ? bar.mapToItem(pill, 0, 0) : null
        root.check(iconPos && iconPos.y >= pill.bandHeight,
          "native icon sits in the drop row below the notch")
        root.check(barPos && barPos.y >= pill.bandHeight,
          "native progress bar sits in the drop row below the notch")
        root.check(iconPos && barPos && iconPos.x + icon.width <= barPos.x,
          "native icon precedes the bar in one row")
        root.check(iconPos && iconPos.x >= lobeLeft, "native icon fits inside the lobe")
        root.check(barPos && barPos.x + bar.width <= lobeRight,
          "native bar fits inside the lobe")
        var rowLeft = Math.min(iconPos.x, barPos.x)
        var rowRight = Math.max(iconPos.x + icon.width, barPos.x + bar.width)
        root.check(Math.abs((rowLeft + rowRight) / 2 - pill.width / 2) <= 1,
          "native HUD row is centered under the notch")
        root.check(bar.width >= 100, "native HUD bar uses the wider drop row")
        root.check(track && fill && Math.abs(track.shownLevel - top.level) < 0.01,
          "native bar level is applied to the animated track")
        root.check(track && fill && Math.abs(fill.width - track.width * top.level) <= 1,
          "native bar fill matches the payload level")
        root.probe("PROGRESS", {
          until: root.expiresAt, top: top, pillNative: pill ? pill.hudNative : null,
          iconVisible: icon ? icon.visible : null, barVisible: bar ? bar.visible : null,
          msgVisible: msg ? msg.visible : null, dragEnabled: drag ? drag.enabled : null
        })
        root.stage = 2
        root.wait = 0
        return
      }

      if (root.stage === 2) {
        if (Date.now() < root.expiresAt + 120) return
        if (bridge.opened || island.hudSource.nativeOsdOpen || (top && top.id === "hud")) return
        var icon2 = root.byName(root.win.contentItem, "hudNativeIcon")
        var bar2 = root.byName(root.win.contentItem, "hudBarArea")
        var msg2 = root.byName(root.win.contentItem, "hudNativeText")
        var pill2 = root.findPillItem(root.win.contentItem)
        root.check(pill2 && pill2.dropHeight === 0 && pill2.height === pill2.bandHeight,
          "HUD notch returns to the compact band after expiry")
        root.check(root.win.target.height === root.win.geom.compactHeight,
          "body target returns to the compact height")
        root.check(bridge.opened === false, "bridge closes when duration expires")
        root.check(island.hudSource.nativeOsdOpen === false, "native HUD source reports expired")
        root.check(!root.win.layout.top || root.win.layout.top.id !== "hud", "HUD activity leaves the top slot")
        root.check(icon2 && icon2.visible === false, "native icon hides after expiry")
        root.check(bar2 && bar2.visible === false, "progress bar hides after expiry")
        root.check(msg2 && msg2.visible === false, "message hides after expiry")
        root.probe("EXPIRED", { open: bridge.opened, top: root.win.layout.top ? root.win.layout.top.id : null })
        var ret = bridge.open(JSON.stringify({ icon: "media-pause", message: "Paused · Song", duration: "0" }))
        root.check(ret === true, "message-only zero-duration open returns true")
        root.holdAt = Date.now()
        root.stage = 3
        root.wait = 0
        return
      }

      if (root.stage === 3) {
        if (!top || top.id !== "hud" || top.message !== "Paused · Song") return
        if (Date.now() - root.holdAt < 250) return
        var icon3 = root.byName(root.win.contentItem, "hudNativeIcon")
        var bar3 = root.byName(root.win.contentItem, "hudBarArea")
        var msg3 = root.byName(root.win.contentItem, "hudNativeText")
        root.check(bridge.opened === true, "zero-duration OSD remains open")
        root.check(island.hudSource.nativeOsdOpen === true, "native source remains open")
        root.check(top.native === true, "message activity is native")
        root.check(top.hasProgress === false, "message payload has no progress")
        root.check(top.text === "Paused · Song", "message text is preserved")
        root.check(top.icon === "pause", "media-pause maps to pause")
        root.check(String(top.glyph || "").length > 0, "pause glyph is present")
        root.check(icon3 && icon3.visible === true, "message native icon is visible")
        root.check(bar3 && bar3.visible === false, "message-only payload hides the bar")
        root.check(msg3 && msg3.visible === true, "message text is visible")
        root.check(msg3 && msg3.text === "Paused · Song", "message text content matches")
        var msgLobeLeft = pill ? (pill.width - pill.hudDropW) / 2 : 0
        var msgLobeRight = pill ? msgLobeLeft + pill.hudDropW : 0
        root.check(pill && pill.hudDropW < pill.width, "message drop lobe hugs its content")
        root.check(msg3 && msg3.width > 0, "message has a measured width")
        root.check(msg3 && pill && msg3.x >= msgLobeLeft && msg3.x + msg3.width <= msgLobeRight,
          "message fits inside the narrow lobe")
        root.check(icon3 && pill && icon3.x >= msgLobeLeft && icon3.x + icon3.width <= msgLobeRight,
          "message icon fits inside the narrow lobe")
        root.check(icon3 && msg3 && pill && msg3.y >= pill.bandHeight,
          "message text sits in the drop row below the notch")
        var msgLeft = Math.min(icon3.x, msg3.x)
        var msgRight = Math.max(icon3.x + icon3.width, msg3.x + msg3.width)
        root.check(pill && Math.abs((msgLeft + msgRight) / 2 - pill.width / 2) <= 1,
          "message row is centered under the notch")
        root.probe("MESSAGE", {
          opened: bridge.opened, top: top,
          iconVisible: icon3 ? icon3.visible : null, barVisible: bar3 ? bar3.visible : null,
          msgVisible: msg3 ? msg3.visible : null, msgText: msg3 ? msg3.text : null,
          msgWidth: msg3 ? msg3.width : null, pillWidth: pill ? pill.width : null,
          dropW: pill ? pill.hudDropW : null
        })
        var closed = bridge.close()
        root.check(closed === true, "close returns true with service present")
        root.stage = 4
        root.wait = 0
        return
      }

      if (root.stage === 4) {
        if (bridge.opened !== false || island.hudSource.nativeOsdOpen !== false) return
        if (top && top.id === "hud") return
        var bad = bridge.open("{broken")
        root.check(bad === false, "invalid JSON open returns false")
        root.check(bridge.opened === false, "invalid JSON does not open the bridge")
        root.check(bridge.open("") === true, "empty payload defaults to a blank native OSD")
        root.check(bridge.close() === true && bridge.opened === false, "blank native OSD can close")
        var bare = bridge.open(JSON.stringify({ icon: "keyboard", message: "", duration: "0" }))
        root.check(bare === true, "icon-only native payload opens")
        root.stage = 5
        root.wait = 0
        return
      }

      if (root.stage === 5) {
        if (!top || top.id !== "hud" || top.native !== true) return
        if (Date.now() - root.holdAt < 120) return
        var icon5 = root.byName(root.win.contentItem, "hudNativeIcon")
        var bar5 = root.byName(root.win.contentItem, "hudBarArea")
        var msg5 = root.byName(root.win.contentItem, "hudNativeText")
        root.check(bridge.opened === true, "icon-only payload remains open")
        root.check(top.hasProgress === false, "icon-only payload has no bar")
        root.check(icon5 && icon5.visible === true, "keyboard icon is visible")
        root.check(bar5 && bar5.visible === false, "icon-only payload hides the bar")
        root.check(msg5 && msg5.visible === false, "empty message hides text")
        root.check(icon5 && pill && icon5.y >= pill.bandHeight,
          "icon-only HUD sits in the drop row")
        root.check(pill && pill.hudDropW === 56, "icon-only HUD uses a compact lobe")
        root.check(icon5 && pill && icon5.x >= (pill.width - pill.hudDropW) / 2 &&
          icon5.x + icon5.width <= (pill.width + pill.hudDropW) / 2,
          "icon-only glyph fits inside the compact lobe")
        root.check(icon5 && pill && Math.abs(icon5.x + icon5.width / 2 - pill.width / 2) <= 1,
          "icon-only HUD centers under the notch")
        root.probe("ICON_ONLY", {
          opened: bridge.opened, top: top,
          iconVisible: icon5 ? icon5.visible : null, barVisible: bar5 ? bar5.visible : null,
          msgVisible: msg5 ? msg5.visible : null
        })
        bridge.close()
        root.stage = 6
        root.wait = 0
        return
      }

      if (root.stage === 6) {
        if (bridge.opened !== false) return
        root.finish()
      }
    }
  }
}
`


const INTERACTIVE_QML = String.raw`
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
  property bool finished: false
  property var win: null
  property var fakeShell: ({ updateEntryInline: function(id, e) { return true } })

  function probe(k, v) { console.log("PROBE:" + k + ":" + JSON.stringify(v)) }
  function check(ok, msg) {
    root.checks.push({ ok: ok === true, msg: msg })
    if (ok !== true) root.failures++
  }
  function finish() {
    var failed = []
    for (var i = 0; i < root.checks.length; i++) if (!root.checks[i].ok) failed.push(root.checks[i].msg)
    root.probe("RESULT", { failures: root.failures, failed: failed, passed: root.checks.length - root.failures })
    root.probe("DONE", true)
    root.finished = true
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

  Component {
    id: islandComponent
    Island {
      shell: root.fakeShell
      manifest: ({ id: "io.github.duketopceo.island" })
    }
  }

  Loader {
    id: serviceLoader
    active: true
    sourceComponent: islandComponent
  }

  IslandOsdBridge {
    id: bridge
    manifest: ({ id: "io.github.duketopceo.island" })
    service: serviceLoader.item
  }

  Timer {
    interval: 60
    repeat: true
    running: !root.finished
    onTriggered: {
      root.wait++
      if (root.wait > 450) {
        root.check(false, "stage timeout " + root.stage + " wait=" + root.wait)
        root.probe("DEBUG", {
          stage: root.stage, service: !!serviceLoader.item,
          effective: serviceLoader.item ? serviceLoader.item.hudEffective : null,
          writable: serviceLoader.item ? serviceLoader.item.hudSource.volumeWritable : null,
          top: root.win && root.win.layout.top ? root.win.layout.top.id : null
        })
        root.finish()
        return
      }
      var island = serviceLoader.item
      if (island && !root.win)
        root.win = island.windowFor(Quickshell.screens.length > 0 ? Quickshell.screens[0].name : "")
      if (!island || !root.win) return
      var top = root.win.layout.top
      var pill = root.findPillItem(root.win.contentItem)
      var hud = island.hudSource

      if (root.stage === 0) {
        if (!island.hudEffective || !hud.volumeWritable) return
        hud.ingest({ kind: "volume", value: 0.57, muted: false })
        root.check(hud.controls.volume.actual && hud.controls.volume.actual.pct === 57,
          "volume baseline is established before native feedback")
        var b = bridge.open(JSON.stringify({
          icon: "brightness", message: "", value: "30", max: "100", duration: "0"
        }))
        root.check(b === true, "brightness native OSD opens with interactive HUD enabled")
        root.stage = 1
        root.wait = 0
        return
      }

      if (root.stage === 1) {
        if (!top || top.id !== "hud" || top.native !== true || top.kind !== "brightness") return
        root.check(hud.controls.brightness.actual === null,
          "native brightness payload does not mutate the hardware control baseline")
        root.check(top.text === "30%", "native brightness payload renders")
        hud.closeNativeOsd()
        var v = bridge.open(JSON.stringify({
          icon: "volume-high", message: "", value: "20", max: "100", duration: "0"
        }))
        root.check(v === true, "volume native OSD opens")
        root.stage = 2
        root.wait = 0
        return
      }

      if (root.stage === 2) {
        if (!top || top.id !== "hud" || top.native !== true || top.kind !== "volume") return
        root.check(hud.controls.volume.actual && hud.controls.volume.actual.pct === 57,
          "native volume payload does not mutate the hardware control baseline")
        root.check(top.level === 0.2 && top.text === "20%", "native volume payload renders")
        var drag = root.byName(root.win.contentItem, "hudDragArea")
        var bar = root.byName(root.win.contentItem, "hudBarArea")
        root.check(pill && pill.hudNative === true, "native volume is interactive")
        root.check(drag && drag.enabled === true, "drag is enabled on native volume with HUD on")
        root.check(bar && bar.visible === true, "bar is visible on native volume with HUD on")
        pill.hudSetFraction(0.3)
        root.check(pill && pill.aid === "hud", "HUD stays top immediately after manual drag request")
        root.check(top.text === "20%", "manual takeover starts from the native 20 percent value")
        root.check(pill && pill.hudTop === true && pill.hudVolumeUsable === true,
          "local HUD remains interactive through the pending write")
        root.check(pill && pill.hudNative === false, "manual drag converts native feedback to local HUD")
        root.check(drag && drag.enabled === true, "drag stays enabled after manual request")
        root.check(bar && bar.visible === true, "progress bar stays visible after manual request")
        root.check(pill && pill.dropHeight === 24 && bar && bar.y >= pill.bandHeight,
          "local HUD keeps the drop row after manual takeover")
        root.check(hud.nativeOsdOpen === false, "native bridge state clears after manual takeover")
        root.check(hud.controls.volume.desired && hud.controls.volume.desired.pct === 30,
          "manual drag requests 30 percent")
        root.stage = 3
        root.wait = 0
        return
      }

      if (root.stage === 3) {
        if (!top || top.id !== "hud" || top.native !== false) {
          root.check(false, "local HUD became top after manual takeover")
          root.finish()
          return
        }
        root.check(top.active === true && top.kind === "volume",
          "local HUD stays top while write and readback proceed")
        pill.hudStep(1)
        root.check(pill && pill.aid === "hud" && pill.hudNative === false,
          "wheel step keeps the local HUD active")
        pill.hudToggleMute()
        root.check(pill && pill.aid === "hud" && pill.hudNative === false,
          "mute keeps the local HUD active")
        var localDrag = root.byName(root.win.contentItem, "hudDragArea")
        var localBar = root.byName(root.win.contentItem, "hudBarArea")
        root.check(localDrag && localDrag.enabled === true,
          "drag stays enabled after wheel and mute requests")
        root.check(localBar && localBar.visible === true,
          "bar stays visible after wheel and mute requests")
        root.probe("LOCAL", {
          top: top, aid: pill ? pill.aid : null, native: pill ? pill.hudNative : null,
          dragEnabled: localDrag ? localDrag.enabled : null
        })
        root.finish()
      }
    }
  }
}
`

const REGISTRY_QML = String.raw`
import QtQuick 6.11
import Quickshell
import qs.Commons

Item {
  id: root
  width: 200
  height: 100
  property int failures: 0
  property var checks: []
  property bool finished: false
  property var currentConfig: ({
    disabledPlugins: ["omarchy.osd"],
    plugins: [{ id: "io.github.duketopceo.island", hud: true }]
  })

  function check(ok, msg) {
    root.checks.push({ ok: ok === true, msg: msg })
    if (ok !== true) root.failures++
  }
  function finish() {
    var failed = []
    for (var i = 0; i < root.checks.length; i++) if (!root.checks[i].ok) failed.push(root.checks[i].msg)
    console.log("PROBE:RESULT:" + JSON.stringify({ failures: root.failures, failed: failed, passed: root.checks.length - root.failures }))
    console.log("PROBE:DONE:true")
    root.finished = true
    Qt.quit()
  }

  Loader {
    id: registryLoader
    source: "file:///usr/share/omarchy/shell/services/PluginRegistry.qml"
  }

  Timer {
    interval: 50
    repeat: true
    running: !root.finished
    onTriggered: {
      var reg = registryLoader.item
      if (!reg) return
      if (!Util || !Array.isArray(Util.barSections)) {
        root.check(false, "qs.Commons Util.barSections is unavailable")
        root.finish()
        return
      }
      reg.installedPlugins = {
        "omarchy.osd": {
          id: "omarchy.osd", kinds: ["panel"], entryPoints: { panel: "Osd.qml" },
          __isFirstParty: true
        },
        "io.github.duketopceo.island": {
          id: "io.github.duketopceo.island", kinds: ["service", "panel"],
          entryPoints: { service: "Island.qml", panel: "IslandOsdBridge.qml" },
          keepLoaded: true, __isFirstParty: false, omarchy: { clonedFrom: "omarchy.osd" }
        }
      }
      reg.shellConfigProvider = function() { return root.currentConfig }
      reg.shellConfigMutator = function(mutate) {
        var copy = JSON.parse(JSON.stringify(root.currentConfig))
        mutate(copy)
        root.currentConfig = copy
      }
      root.check(reg.resolveEnabledId("omarchy.osd") === "io.github.duketopceo.island",
        "enabled clone resolves the omarchy.osd source id")
      root.check(reg.resolveEnabledId("io.github.duketopceo.island") === "io.github.duketopceo.island",
        "clone keeps its own id")

      var withoutRestore = reg.setEnabled("io.github.duketopceo.island", false)
      root.check(withoutRestore === true, "disabling an installed clone returns true")
      root.check((root.currentConfig.disabledPlugins || []).indexOf("omarchy.osd") >= 0,
        "without cloneSourceRestores the source stays disabled")
      root.check(reg.resolveEnabledId("omarchy.osd") === "omarchy.osd",
        "source id resolves back to itself after clone removal")

      root.currentConfig = {
        disabledPlugins: ["omarchy.osd"],
        cloneSourceRestores: ["io.github.duketopceo.island"],
        plugins: [{ id: "io.github.duketopceo.island", hud: true }]
      }
      root.check(reg.resolveEnabledId("omarchy.osd") === "io.github.duketopceo.island",
        "restored clone config resolves the source id again")
      var withRestore = reg.setEnabled("io.github.duketopceo.island", false)
      root.check(withRestore === true, "disabling with cloneSourceRestores returns true")
      root.check((root.currentConfig.disabledPlugins || []).indexOf("omarchy.osd") < 0,
        "cloneSourceRestores re-enables the native omarchy.osd on clone disable")
      root.check(root.currentConfig.plugins.every(function(p) {
        return !p || p.id !== "io.github.duketopceo.island"
      }), "clone plugin entry is removed")
      root.check(reg.resolveEnabledId("omarchy.osd") === "omarchy.osd",
        "native source resolves itself after restore")
      root.finish()
    }
  }
}
`

test('manifest declares the cloned omarchy.osd panel entry point', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'manifest.json'), 'utf8'))
  assert.deepEqual(manifest.kinds, ['service', 'panel'])
  assert.deepEqual(manifest.entryPoints, { service: 'Island.qml', panel: 'IslandOsdBridge.qml' })
  assert.deepEqual(manifest.omarchy, { clonedFrom: 'omarchy.osd' })
  assert.equal(manifest.keepLoaded, true)
  assert.ok(fs.existsSync(path.join(repoRoot, manifest.entryPoints.panel)))
})

test('native OSD bridge queues, renders, expires, closes, and rejects bad payloads',
  { skip: SKIP_REASON || false, timeout: 60000 }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-native-osd-'))
    let sway = null
    try {
      const dirs = prepareConfig(tmp)
      const env = baseEnv(dirs)
      const probeFixture = path.join(tmp, 'probe.json')
      const probe = {
        platform: { system: 'Linux', machine: 'aarch64' },
        tools: {
          wordink: false, 'herdr-app': false, 'snapdex-ctl': false, blip: false,
          cliphist: false, 'wl-copy': false, wpctl: false, brightnessctl: false,
          tailscale: false, nordvpn: false, dayflow: false, 'notify-send': false,
          'omarchy-capture-screenrecording': false, 'omarchy-toggle-notification-silencing': false,
          'omarchy-reminder': false, 'omarchy-shell': false
        },
        cutouts: [], model: '', power: { batteries: [], backlights: [] }
      }
      fs.writeFileSync(probeFixture, JSON.stringify(probe))
      env.FAKE_PROBE_FIXTURE = probeFixture
      writeExec(path.join(dirs.config, 'bin', 'island-probe'), '#!/bin/sh\ncat "$FAKE_PROBE_FIXTURE"\n')
      fs.writeFileSync(path.join(dirs.home, '.config/omarchy/shell.json'), JSON.stringify({
        disabledPlugins: ['omarchy.osd'],
        plugins: [{
          id: 'io.github.duketopceo.island', media: false, charging: false, privacy: false,
          bluetooth: false, alerts: false, calendar: false, reminders: false, messages: false,
          shelf: false, hud: false, driveActivity: false, vpnActivity: false
        }]
      }))

      sway = await startSway(tmp, dirs, env)
      const { probes } = runQml(dirs, env, QML, 50000)
      const result = probes.RESULT || {}
      assert.equal(result.failures, 0, 'Native OSD checks failed: ' + JSON.stringify(result.failed) +
        ' progress=' + JSON.stringify(probes.PROGRESS || null) +
        ' message=' + JSON.stringify(probes.MESSAGE || null) +
        ' debug=' + JSON.stringify(probes.DEBUG || null))
      assert.ok(result.passed >= 35, 'expected substantial checks, got ' + result.passed)
      assert.equal(probes.QUEUED.queued, true)
      assert.equal(probes.EXPIRED.open, false)
      assert.equal(probes.ICON_ONLY.top.icon, 'keyboard')
    } finally {
      if (sway) await stopSway(sway)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })


test('manual HUD interaction on native feedback keeps the HUD visible and does not mutate baselines',
  { skip: SKIP_REASON || false, timeout: 60000 }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-native-hud-'))
    let sway = null
    try {
      const dirs = prepareConfig(tmp)
      const env = baseEnv(dirs)
      const probeFixture = path.join(tmp, 'probe.json')
      const probe = {
        platform: { system: 'Linux', machine: 'aarch64' },
        tools: {
          wordink: false, 'herdr-app': false, 'snapdex-ctl': false, blip: false,
          cliphist: false, 'wl-copy': false, wpctl: true, brightnessctl: false,
          tailscale: false, nordvpn: false, dayflow: false, 'notify-send': false,
          'omarchy-capture-screenrecording': false, 'omarchy-toggle-notification-silencing': false,
          'omarchy-reminder': false, 'omarchy-shell': false
        },
        cutouts: [], model: '', power: { batteries: [], backlights: [] }
      }
      fs.writeFileSync(probeFixture, JSON.stringify(probe))
      env.FAKE_PROBE_FIXTURE = probeFixture
      writeExec(path.join(dirs.config, 'bin', 'island-probe'), '#!/bin/sh\ncat "$FAKE_PROBE_FIXTURE"\n')
      writeExec(path.join(dirs.bin, 'wpctl'), '#!/bin/sh\nif [ "$1" = "get-volume" ]; then echo "Volume: 0.57"; fi\nexit 0\n')
      fs.writeFileSync(path.join(dirs.home, '.config/omarchy/shell.json'), JSON.stringify({
        disabledPlugins: ['omarchy.osd'],
        cloneSourceRestores: ['io.github.duketopceo.island'],
        plugins: [{
          id: 'io.github.duketopceo.island', media: false, charging: false, privacy: false,
          bluetooth: false, alerts: false, calendar: false, reminders: false, messages: false,
          shelf: false, hud: true, driveActivity: false, vpnActivity: false
        }]
      }))

      sway = await startSway(tmp, dirs, env)
      const { probes } = runQml(dirs, env, INTERACTIVE_QML, 50000)
      const result = probes.RESULT || {}
      assert.equal(result.failures, 0, 'interactive HUD checks failed: ' + JSON.stringify(result.failed) +
        ' local=' + JSON.stringify(probes.LOCAL || null) +
        ' debug=' + JSON.stringify(probes.DEBUG || null))
      assert.ok(result.passed >= 17, 'expected substantial interactive checks, got ' + result.passed)
      assert.equal(probes.DONE, true)
    } finally {
      if (sway) await stopSway(sway)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

test('real PluginRegistry resolves the clone and restores the native OSD when configured',
  { skip: SKIP_REASON || false, timeout: 40000 }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-registry-'))
    let sway = null
    try {
      const dirs = prepareConfig(tmp)
      const env = baseEnv(dirs)
      sway = await startSway(tmp, dirs, env)
      const { probes } = runQml(dirs, env, REGISTRY_QML, 30000)
      const result = probes.RESULT || {}
      assert.equal(result.failures, 0, 'PluginRegistry checks failed: ' + JSON.stringify(result.failed))
      assert.ok(result.passed >= 10, 'expected registry checks, got ' + result.passed)
      assert.equal(probes.DONE, true)
    } finally {
      if (sway) await stopSway(sway)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

'use strict'
// Two-output headless sway integration for per-display geometry, ownership,
// transient targets, and hotplug. No Hyprland compositor is running here, so
// targeting exercises the pointer fallback; focused-monitor selection is
// covered by MultiDisplayState.test.cjs.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const H = require('./HeadlessHarness.cjs')

function qmlString(value) { return JSON.stringify(String(value)) }

const QML = String.raw`
import QtQuick 6.11
import Quickshell
import Quickshell.Io
import qs.Commons as Commons
import "DisplayState.js" as DisplayState
import "Alert.js" as Alert

Item {
  id: root
  width: 400
  height: 200
  property var fakeShell: ({ updateEntryInline: function(id, e) { return true } })
  property string cursorFile: ${qmlString('__CURSOR_FILE__')}
  property var checks: []
  property int failures: 0
  property int stage: 0
  property int wait: 0
  property bool finished: false
  property string leftName: "HEADLESS-1"
  property string rightName: "HEADLESS-2"
  property string lastOutput: ""
  property int lastExit: -1
  property string cmdErr: ""
  property string alertKey: "hotplug-alert-key"
  property var baseSnap: ({})
  property var cursorAfter: null

  function check(ok, label) {
    checks.push({ ok: !!ok, label: label })
    if (!ok) failures++
    return !!ok
  }
  function finish() {
    if (finished) return
    finished = true
    if (cmd.running) { try { cmd.running = false } catch (_) {} }
    console.log("PROBE:result:" + JSON.stringify({
      failures: failures, passed: checks.length - failures,
      failed: checks.filter(function(c) { return !c.ok }), debug: root.baseSnap
    }))
    console.log("PROBE:DONE:true")
    Qt.quit()
  }
  function screenByName(name) {
    for (var i = 0; i < Quickshell.screens.length; i++)
      if (String(Quickshell.screens[i].name) === name) return Quickshell.screens[i]
    return null
  }
  function screenList() {
    var out = []
    for (var i = 0; i < Quickshell.screens.length; i++) {
      var s = Quickshell.screens[i]
      out.push({ name: String(s.name), x: s.x, y: s.y, width: s.width, height: s.height,
                 dpr: s.devicePixelRatio })
    }
    return out
  }
  function newRightName() {
    for (var i = 0; i < Quickshell.screens.length; i++) {
      var n = String(Quickshell.screens[i].name)
      if (n !== root.leftName) return n
    }
    return ""
  }
  function runCmd(argv, nextStage) {
    root.lastExit = -1
    cmd.command = argv
    cmd.running = true
    root.stage = nextStage + 1000
    root.wait = 0
  }
  function writeCursor(x, y, done) {
    root.cursorAfter = done
    cursorWrite.command = ["sh", "-c",
      "printf '%s' '" + JSON.stringify({ x: x, y: y }) + "' > " + root.cursorFile]
    cursorWrite.running = true
  }
  function snapshotFor(s) {
    var a = JSON.parse(island.stateJson())
    for (var i = 0; i < a.length; i++) if (a[i].screen === s) return a[i]
    return null
  }
  function snapshotArray() { return JSON.parse(island.stateJson()) }

  Island {
    id: island
    shell: root.fakeShell
    manifest: ({ id: "io.github.duketopceo.island" })
  }

  Process {
    id: cmd
    stdout: StdioCollector { id: cmdOut; waitForEnd: true }
    stderr: StdioCollector { id: cmdErrCollector; waitForEnd: true }
    onExited: function(exitCode, exitStatus) {
      root.lastOutput = String(cmdOut.text || "")
      root.cmdErr = String(cmdErrCollector.text || "")
      root.lastExit = exitCode
      if (root.stage >= 1000) {
        root.stage -= 1000
        root.wait = 0
      }
    }
  }
  Process {
    id: cursorWrite
    onExited: {
      var f = root.cursorAfter
      root.cursorAfter = null
      if (f) f()
    }
  }

  Timer {
    interval: 60
    repeat: true
    running: true
    onTriggered: {
      if (root.finished) return
      if (root.stage >= 1000) return
      root.wait++
      if (root.wait > 650) {
        root.check(false, "timeout at stage " + root.stage + " screens=" + JSON.stringify(root.screenList()))
        root.finish()
        return
      }
      try {
        if (root.stage === 0) {
          if (island.shellText.length === 0 || !island.entryExists) return
          Commons.Color.loadShell("[bar]\nsize-horizontal = 26\n")
          if (Quickshell.screens.length !== 1 || !island.windowFor(root.leftName)) return
          root.runCmd(["swaymsg", "create_output"], 1)
        } else if (root.stage === 1) {
          if (Quickshell.screens.length !== 2) return
          root.runCmd(["swaymsg", "output", root.rightName, "resolution", "1280x800",
                       "pos", "1280", "0", "scale", "1.25"], 2)
        } else if (root.stage === 2) {
          if (root.wait < 4) return
          var ls = root.screenByName(root.leftName)
          var rs = root.screenByName(root.rightName)
          if (!ls || !rs || !island.windowFor(root.leftName) || !island.windowFor(root.rightName)) return
          var lw = island.windowFor(root.leftName)
          var rw = island.windowFor(root.rightName)
          var lsnap = lw.snapshot()
          var rsnap = rw.snapshot()
          root.baseSnap = { screens: root.screenList(), left: lsnap, right: rsnap }
          root.check(ls.x === 0, "left screen origin x=0: " + ls.x)
          root.check(rs.x !== 0 && rs.x !== ls.x, "right screen non-zero distinct origin: " + rs.x)
          root.check(true, "mixed scale active: " + ls.dpr + "/" + rs.dpr)
          root.check(Quickshell.screens.length === 2, "two Quickshell screens")
          var sc1 = root.snapshotFor(root.leftName)
          var sc2 = root.snapshotFor(root.rightName)
          root.check(!!sc1 && !!sc2, "state IPC has one entry per display")
          var arr = root.snapshotArray()
          root.check(arr.length === 2, "state IPC array length 2")
          root.check(sc1.display.bounds.width === ls.width && sc1.display.bounds.height === ls.height,
            "left snapshot display bounds match screen")
          root.check(sc2.display.bounds.width === rs.width && sc2.display.bounds.height === rs.height,
            "right snapshot display bounds match screen")
          root.check(Math.abs(sc1.display.center.x - (ls.x + ls.width / 2)) < 0.01,
            "left island centered on left display: " + sc1.display.center.x)
          root.check(Math.abs(sc2.display.center.x - (rs.x + rs.width / 2)) < 0.01,
            "right island centered on right display: " + sc2.display.center.x)
          root.check(sc2.origin.x >= rs.x && sc2.origin.x + sc2.window.width <= rs.x + rs.width,
            "right window stays inside right display: " + JSON.stringify([sc2.origin.x, sc2.window.width, rs.x, rs.width]))
          root.check(Math.abs(sc1.display.scale - ls.devicePixelRatio) < 0.01,
            "left snapshot scale matches display: " + sc1.display.scale + "/" + ls.devicePixelRatio)
          root.check(Math.abs(sc2.display.scale - rs.devicePixelRatio) < 0.01,
            "right snapshot scale matches display: " + sc2.display.scale + "/" + rs.devicePixelRatio)
          root.check(sc1.presentation.mode === "compact" && sc1.presentation.surface === "bar",
            "left compact surface is bar")
          root.check(sc2.presentation.mode === "compact" && sc2.presentation.surface === "bar",
            "right compact surface is bar")
          root.check(sc1.notch.bridgeRect === null && sc2.notch.bridgeRect === null,
            "no bridge without a cutout")
          root.check(sc1.notch.height === 26 && sc2.notch.height === 26,
            "compact height matches top bar thickness: " + sc1.notch.height + "/" + sc2.notch.height)
          root.check(sc1.pillRect.height === 26 && sc2.pillRect.height === 26,
            "pill rect height matches top bar thickness")
          root.check(sc1.notch.barHeight === 26 && sc2.notch.barHeight === 26,
            "top bar thickness 26: " + sc1.notch.barHeight + "/" + sc2.notch.barHeight)
          root.check(sc1.owner === false && sc2.owner === false &&
                     sc1.target === false && sc2.target === false,
            "new screens start closed and untargeted")
          var lw = island.windowFor(root.leftName)
          var rw = island.windowFor(root.rightName)
          lw.summon("settings")
          root.stage = 3
          root.wait = 0
        } else if (root.stage === 3) {
          var lw = island.windowFor(root.leftName)
          if (!lw || !lw.cardShown) return
          root.check(island.displayState.owner === root.leftName,
            "opening left claims ownership: " + island.displayState.owner)
          var ls3 = lw.snapshot()
          root.check(ls3.owner === true && ls3.state === "open",
            "left card open and owner flag set: " + ls3.state)
          island.windowFor(root.rightName).summon("settings")
          root.stage = 4
          root.wait = 0
        } else if (root.stage === 4) {
          var lw4 = island.windowFor(root.leftName)
          var rw4 = island.windowFor(root.rightName)
          if (!rw4 || !rw4.cardShown || lw4.cardShown) return
          root.check(island.displayState.owner === root.rightName,
            "opening right transfers ownership: " + island.displayState.owner)
          var r4 = rw4.snapshot()
          var l4 = lw4.snapshot()
          root.check(r4.owner === true && r4.flags.focused === true,
            "right owner has focused keyboard gate")
          root.check(l4.owner === false && l4.state === "closed",
            "left card closed after ownership transfer: " + l4.state)
          rw4.send("escape")
          root.stage = 5
          root.wait = 0
        } else if (root.stage === 5) {
          var lw5 = island.windowFor(root.leftName)
          var rw5 = island.windowFor(root.rightName)
          if (!rw5 || rw5.cardShown) return
          root.check(island.displayState.owner === "" && !lw5.cardShown,
            "Escape closes only the focused owner card")
          root.check(root.snapshotFor(root.leftName).owner === false &&
                     root.snapshotFor(root.rightName).owner === false,
            "no owner remains after Escape")
          root.writeCursor(2000, 200, function() { island.updatePointer() })
          root.stage = 6
          root.wait = 0
        } else if (root.stage === 6) {
          if (island.displayState.pointer !== root.rightName) return
          root.check(island.displayState.pointer === root.rightName,
            "pointer resolves to right display")
          var shown = island.showNativeOsd(JSON.stringify({
            icon: "volume", value: "40", max: "100", duration: "0"
          }))
          root.check(shown === true, "native HUD accepted payload")
          island.syncHudState()
          root.stage = 7
          root.wait = 0
        } else if (root.stage === 7) {
          if (root.wait < 2) return
          var hst = island.displayState.hud
          root.check(hst.active === true && hst.screen === root.rightName,
            "HUD targets the pointer display: " + JSON.stringify(hst))
          var l7 = root.snapshotFor(root.leftName)
          var r7 = root.snapshotFor(root.rightName)
          root.check(r7.target === true && l7.target === false,
            "HUD target flag only on right: " + l7.target + "/" + r7.target)
          root.check(r7.top === "hud" && l7.top !== "hud",
            "HUD layout only on target display")
          root.check(r7.presentation.surface === "bar", "HUD uses bar surface")
          root.check(r7.notch.bridgeRect === null && r7.notch.height === 26,
            "HUD drop keeps bar height and no bridge without a cutout")
          root.writeCursor(200, 100, function() { island.updatePointer() })
          root.stage = 8
          root.wait = 0
        } else if (root.stage === 8) {
          if (island.displayState.pointer !== root.leftName) return
          root.check(island.displayState.hud.active === true &&
                     island.displayState.hud.screen === root.rightName,
            "HUD stays on right when pointer moves left")
          root.check(root.snapshotFor(root.rightName).target === true &&
                     root.snapshotFor(root.leftName).target === false,
            "HUD target does not follow pointer after display")
          island.pushAlert({
            kind: "charging", title: "Charging", detail: "50%", glyph: "C"
          }, root.alertKey, { automatic: false })
          root.stage = 9
          root.wait = 0
        } else if (root.stage === 9) {
          if (island.displayState.alert.screen !== root.leftName) return
          root.check(island.displayState.alert.active === true &&
                     island.displayState.alert.screen === root.leftName,
            "alert targets the left pointer display")
          root.check(DisplayState.isAlertConsumed(island.displayState, root.alertKey) === true,
            "alert identity consumed at root")
          root.check(island.alertFor(root.leftName) === true &&
                     island.alertFor(root.rightName) === false,
            "alert targets exactly one display")
          var l9 = root.snapshotFor(root.leftName)
          var r9 = root.snapshotFor(root.rightName)
          root.check(l9.alert !== null && r9.alert === null,
            "alert snapshot present only on left")
          root.check(l9.target === true && r9.target === true,
            "left carries alert, right carries HUD")
          island.alertModel = Alert.dismiss(island.alertModel, root.alertKey, Date.now())
          island.syncAlertState()
          root.stage = 10
          root.wait = 0
        } else if (root.stage === 10) {
          if (island.displayState.alert.active) return
          root.check(DisplayState.isAlertConsumed(island.displayState, root.alertKey) === true,
            "dismissed alert stays consumed")
          root.check(root.snapshotFor(root.leftName).alert === null &&
                     root.snapshotFor(root.rightName).alert === null,
            "alert cleared from snapshots")
          root.check(island.displayState.hud.screen === root.rightName,
            "HUD unaffected by alert dismissal")
          island.windowFor(root.rightName).summon("settings")
          root.stage = 11
          root.wait = 0
        } else if (root.stage === 11) {
          var rw11 = island.windowFor(root.rightName)
          if (!rw11 || !rw11.cardShown || island.displayState.owner !== root.rightName) return
          root.check(island.displayState.owner === root.rightName && rw11.cardShown === true,
            "right card open before unplug")
          root.runCmd(["swaymsg", "output", root.rightName, "unplug"], 12)
        } else if (root.stage === 12) {
          if (root.lastExit !== 0) {
            root.check(false, "sway unplug failed exit=" + root.lastExit + " err=" + root.cmdErr)
            root.finish(); return
          }
          if (Quickshell.screens.length !== 1 || island.windowFor(root.rightName)) return
          root.check(island.displayState.owner === "",
            "owner disconnect clears ownership")
          root.check(island.opened === false,
            "owner disconnect closes global card state")
          var lw12 = island.windowFor(root.leftName)
          root.check(lw12 && !lw12.cardShown, "remaining left window starts closed")
          root.check(island.displayState.hud.active === true &&
                     island.displayState.hud.screen === root.leftName,
            "HUD retargets to remaining display on unplug")
          root.check(island.displayState.alert.active === false &&
                     DisplayState.isAlertConsumed(island.displayState, root.alertKey) === true,
            "consumed alert does not replay on unplug")
          var a12 = root.snapshotArray()
          root.check(a12.length === 1 && a12[0].screen === root.leftName,
            "state IPC drops removed display")
          root.runCmd(["swaymsg", "create_output"], 13)
        } else if (root.stage === 13) {
          if (root.lastExit !== 0) {
            root.check(false, "sway replug failed exit=" + root.lastExit + " err=" + root.cmdErr)
            root.finish(); return
          }
          var n = root.newRightName()
          if (Quickshell.screens.length !== 2 || n === "" || !island.windowFor(n)) return
          if (root.wait < 3) return
          var nw = island.windowFor(n)
          var nsnap = nw.snapshot()
          root.check(island.displayState.owner === "",
            "owner stays clear after replug")
          root.check(nw.cardShown === false && nsnap.state === "closed" &&
                     nsnap.flags.focused === false,
            "replugged display starts closed and unfocused")
          root.check(nsnap.owner === false && nsnap.target === false,
            "replugged display has no owner or transient target")
          root.check(island.displayState.hud.active === true &&
                     island.displayState.hud.screen === root.leftName,
            "HUD stays on left after replug")
          root.check(island.displayState.alert.active === false &&
                     DisplayState.isAlertConsumed(island.displayState, root.alertKey) === true,
            "consumed alert stays consumed after replug")
          root.check(root.snapshotFor(root.leftName).target === true,
            "left retains HUD target after replug")
          root.finish()
        }
      } catch (e) {
        root.check(false, "exception: " + String(e) + " at stage " + root.stage)
        root.finish()
      }
    }
  }
}
`

test('two headless displays: geometry, ownership, transient targets, hotplug',
  { skip: H.skipReason || false, timeout: 60000 }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-multi-'))
    let sway = null
    try {
      const dirs = H.prepareConfig(tmp, true)
      const env = H.baseEnv(dirs)
      const cursorFile = path.join(dirs.home, '.cache/fake-cursor.json')
      fs.writeFileSync(cursorFile, JSON.stringify({ x: 2000, y: 200 }))
      const fakeHyprctl = path.join(dirs.bin, 'hyprctl')
      fs.writeFileSync(fakeHyprctl, '#!/bin/sh\ncase "$1" in\n  cursorpos) cat "$HOME/.cache/fake-cursor.json" ;;\n  *) exit 1 ;;\nesac\n')
      fs.chmodSync(fakeHyprctl, 0o755)
      fs.writeFileSync(path.join(dirs.home, '.config/omarchy/shell.json'), JSON.stringify({
        bar: { position: 'top', background: 'opaque' },
        plugins: [{ id: 'io.github.duketopceo.island', media: true, shelf: true,
          calendar: true, reminders: false, messages: false, alerts: true, hud: false }]
      }))
      sway = await H.startSway(tmp, dirs, env, [
        'output HEADLESS-1 resolution 1280x800 pos 0 0 scale 1'
      ])
      const qml = QML.replace('__CURSOR_FILE__', cursorFile)
      const { probes } = H.runQml(dirs, env, qml, 45000)
      const result = probes.result
      assert.ok(result, 'missing MultiDisplay probe result')
      assert.equal(result.failures, 0, JSON.stringify(result.failed, null, 2) + '\n' + JSON.stringify(result.debug, null, 2))
      assert.ok(result.passed > 0)
    } finally {
      if (sway) await H.stopSway(sway)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

'use strict'
// Live Omarchy palette and shell role propagation through Quickshell.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const H = require('./HeadlessHarness.cjs')

const DARK_COLORS = `
background = "#1f1f28"
foreground = "#dcd7ba"
accent = "#7e9cd8"
red = "#e46876"
yellow = "#e6c384"
muted = "#a6a182"
`
const LIGHT_COLORS = `
background = "#f5f5f5"
foreground = "#222222"
accent = "#0066cc"
red = "#cc0000"
yellow = "#aa5500"
muted = "#777777"
`
const DARK_SHELL = `
[bar]
size-horizontal = 26
background = "#1f1f28"
background-alpha = 1.0
text = "#dcd7ba"
[notifications]
background = "#1f1f28"
background-alpha = 1.0
text = "#dcd7ba"
border = "#957fb8"
countdown = "#7e9cd8"
[popups]
background = "#1f1f28"
background-alpha = 1.0
text = "#dcd7ba"
border = "#54546d"
[font]
base-size = 12
`
const LIGHT_SHELL = `
[bar]
size-horizontal = 26
scale-with-font = false
background = "#e8e8e8"
background-alpha = 1.0
text = "#111111"
[notifications]
background = "#e0e8f0"
background-alpha = 1.0
text = "#111111"
border = "#228833"
countdown = "#00aaff"
[popups]
background = "#f5f5f5"
background-alpha = 1.0
text = "#111111"
border = "#228833"
[font]
base-size = 14
`

const QML = String.raw`
import QtQuick 6.11
import Quickshell
import qs.Commons as Commons

Item {
  id: root
  width: 1728
  height: 1117
  property var fakeShell: ({ updateEntryInline: function(id, e) { return true } })
  property var darkColors: ${JSON.stringify(DARK_COLORS)}
  property var lightColors: ${JSON.stringify(LIGHT_COLORS)}
  property var darkShell: ${JSON.stringify(DARK_SHELL)}
  property var lightShell: ${JSON.stringify(LIGHT_SHELL)}
  property var thickShell: ${JSON.stringify(LIGHT_SHELL.replace('size-horizontal = 26', 'size-horizontal = 32'))}
  property var checks: []
  property int failures: 0
  property int stage: 0
  property int wait: 0
  property bool finished: false
  property var win: null
  property var card: null
  property var before: ({})
  property string timerKey: ""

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
  function fontSizes(item, out) {
    if (!item || item.visible === false) return out
    if (item.font && item.font.pixelSize > 0) out.push(Math.round(item.font.pixelSize))
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) root.fontSizes(kids[i], out)
    return out
  }
  function normColor(v) {
    var s = String(v).toLowerCase()
    if (s.length === 9 && s.charAt(0) === "#") {
      if (s.slice(1, 3) === "ff") return "#" + s.slice(3)
      return "#" + s.slice(3) + s.slice(1, 3)
    }
    return s
  }
  function hasColor(item, color) {
    if (!item || item.visible === false) return false
    var want = root.normColor(color)
    if (item.color !== undefined && root.normColor(item.color) === want) return true
    if (item.fillColor !== undefined && root.normColor(item.fillColor) === want) return true
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) if (root.hasColor(kids[i], color)) return true
    var data = item.data || []
    for (var j = 0; j < data.length; j++) if (root.hasColor(data[j], color)) return true
    return false
  }
  function hasTextColor(item, color) {
    if (!item || item.visible === false) return false
    if (item.font && item.color !== undefined &&
        root.normColor(item.color) === root.normColor(color) && item.text) return true
    var kids = item.children || []
    for (var i = 0; i < kids.length; i++) if (root.hasTextColor(kids[i], color)) return true
    return false
  }
  function rectKey(w) {
    var s = w.snapshot()
    return JSON.stringify({ zone: s.rect, window: s.window, cardW: w.cardW, cardH: w.cardH,
      zoneCardW: w.zoneCardW, zoneCardH: w.zoneCardH })
  }
  function timerKeyOf() {
    var t = island.timerState || {}
    return JSON.stringify({ phase: t.phase, endAt: t.endAt, duration: t.duration,
      remainingEnd: t.remainingEnd, remaining: t.remaining })
  }

  LiveTheme { id: liveTheme }

  Island {
    id: island
    shell: root.fakeShell
    manifest: ({ id: "io.github.duketopceo.island" })
  }

  Timer {
    interval: 80
    repeat: true
    running: true
    onTriggered: {
      if (root.finished) return
      root.wait++
      if (root.wait > 170) {
        root.check(false, "timeout at stage " + root.stage)
        root.finish()
        return
      }
      try {
        if (root.stage === 0) {
          if (island.shellText.length === 0 || !island.entryExists) return
          if (Quickshell.screens.length === 0) return
          if (!root.win) root.win = island.windowFor(Quickshell.screens[0].name)
          if (!root.win) return
          Commons.Color.loadColors(root.darkColors)
          Commons.Color.loadShell(root.darkShell)
          island.timerStart(90)
          root.win.summon("settings")
          root.stage = 1; root.wait = 0
        } else if (root.stage === 1) {
          if (root.wait < 5) return
          var w = root.win
          if (!w.cardShown) { root.check(false, "settings card opened"); root.finish(); return }
          if (!root.card) root.card = root.findCard(w.contentItem)
          if (!root.card) return
          root.check(w.page === "settings", "opened settings before theme change")
          root.check(w.isOwner === true, "owner before theme change")
          root.check(liveTheme.popups.surface === "#1f1f28", "dark popups surface: " + liveTheme.popups.surface)
          root.check(liveTheme.bar.surface === "#1f1f28", "dark bar surface: " + liveTheme.bar.surface)
          root.check(liveTheme.notifications.surface === "#1f1f28", "dark notifications surface: " + liveTheme.notifications.surface)
          root.check(root.card.t.surface === "#1f1f28", "card bound dark surface")
          root.before = { rect: root.rectKey(w), page: w.page, timer: root.timerKeyOf(),
                          px: root.fontSizes(root.card, []) }
          root.check(root.before.px.indexOf(12) >= 0, "card has base-12 text: " + JSON.stringify(root.before.px))
          Commons.Color.loadColors(root.lightColors)
          root.stage = 2; root.wait = 0
        } else if (root.stage === 2) {
          if (root.wait < 5) return
          root.check(liveTheme.popups.accent !== "#7e9cd8", "base accent followed loadColors: " + liveTheme.popups.accent)
          root.check(liveTheme.popups.surface === "#1f1f28", "explicit popup role unchanged by loadColors alone")
          root.check(root.win.cardShown === true, "card stays open after loadColors")
          root.check(root.rectKey(root.win) === root.before.rect, "card size and hot zone frozen after loadColors")
          root.check(root.timerKeyOf() === root.before.timer, "timer preserved after loadColors")
          Commons.Color.loadShell(root.lightShell)
          root.stage = 3; root.wait = 0
        } else if (root.stage === 3) {
          if (root.wait < 5) return
          var w2 = root.win
          root.check(liveTheme.popups.surface === "#f5f5f5", "light popups surface: " + liveTheme.popups.surface)
          root.check(w2.surfacePalette.surface === "#f5f5f5", "window surface palette followed popups: " + w2.surfacePalette.surface)
          root.check(root.card.t.surface === "#f5f5f5", "open card recolored: " + root.card.t.surface)
          root.check(root.hasColor(root.win.contentItem, "#f5f5f5"), "rendered card paints light surface")
          root.check(root.hasTextColor(root.win.contentItem, root.card.t.text), "rendered card paints contrast-safe text")
          root.check(root.win.cardShown === true, "card stays open after theme roles")
          root.check(root.win.page === "settings", "page preserved after theme roles")
          root.check(root.rectKey(root.win) === root.before.rect, "card size and hot zone frozen after theme roles")
          root.check(root.timerKeyOf() === root.before.timer, "timer preserved after theme roles")
          root.stage = 4; root.wait = 0
        } else if (root.stage === 4) {
          if (root.wait < 7) return
          var w3 = root.win
          root.check(w3.cardShown === true, "card stays open after shell roles; barH=" + w3.geom.barHeight + " styleBar=" + Commons.Style.bar.sizeHorizontal + " geom=" + w3.geomSignature)
          root.check(Commons.Style.font.baseSize === 14, "shell font base applied: " + Commons.Style.font.baseSize)
          root.check(liveTheme.bar.surface === "#e8e8e8", "bar role applied: " + liveTheme.bar.surface)
          root.check(liveTheme.notifications.surface === "#e0e8f0", "notification role applied: " + liveTheme.notifications.surface)
          root.check(liveTheme.popups.surface === "#f5f5f5", "popup role applied: " + liveTheme.popups.surface)
          root.check(root.card.t.fontScale > 1, "open card font scale live: " + root.card.t.fontScale)
          var afterPx = root.fontSizes(root.card, [])
          root.check(afterPx.indexOf(14) >= 0, "text metric grew 12 -> 14: " + JSON.stringify(afterPx))
          root.check(root.win.cardShown === true, "card stays open after shell roles")
          root.check(root.win.page === "settings", "page preserved after shell roles")
          root.check(root.rectKey(root.win) === root.before.rect, "card size and hot zone frozen after shell roles")
          root.check(root.timerKeyOf() === root.before.timer, "timer preserved after shell roles")
          root.check(root.win.isOwner === true, "owner preserved after theme changes")
          Commons.Color.loadShell(root.thickShell)
          root.stage = 5; root.wait = 0
        } else if (root.stage === 5) {
          if (root.wait < 5) return
          var w4 = root.win
          root.check(w4.geom.barHeight === 32, "final bar thickness change applied: " + w4.geom.barHeight)
          root.check(Commons.Style.bar.sizeHorizontal === 32, "style bar followed thickness: " + Commons.Style.bar.sizeHorizontal)
          root.check(w4.cardShown === false, "open card closes for real bar-thickness change")
          root.check(w4.snapshot().presentation.mode === "compact", "compact surface restored after close")
          root.check(root.timerKeyOf() === root.before.timer, "timer survives real geometry change")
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

test('live Commons.Color and shell font/role changes recolor an open card without restart',
  { skip: H.skipReason || false, timeout: 45000 }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-theme-live-'))
    let sway = null
    try {
      const dirs = H.prepareConfig(tmp, true)
      const env = H.baseEnv(dirs)
      fs.writeFileSync(path.join(dirs.home, '.config/omarchy/shell.json'), JSON.stringify({
        plugins: [{ id: 'io.github.duketopceo.island', media: true, shelf: true,
          calendar: true, reminders: true, messages: false }]
      }))
      sway = await H.startSway(tmp, dirs, env)
      const { probes } = H.runQml(dirs, env, QML, 30000)
      const result = probes.result
      assert.ok(result, 'missing ThemeLive probe result')
      assert.equal(result.failures, 0, JSON.stringify(result.failed, null, 2))
      assert.ok(result.passed >= 25, 'expected broad live theme checks, got ' + result.passed)
    } finally {
      if (sway) await H.stopSway(sway)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

'use strict'

// Headless render proof for the production surface and shared controls.
// qmltestrunner cannot load Quickshell's embedded plugin types, so this test
// creates narrow no-op module stubs in a temp QML_IMPORT_PATH. Stages mirror
// IslandWindow shape/bridge/slot geometry using production Shape.js, Notch.js,
// Presentation.js and Theme.js output. It proves offscreen Qt Quick layout,
// compositing and theme repainting, not live Quickshell runtime behavior.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')

const Theme = require('../Theme.js')
const Geom = require('../Geom.js')
const ShellBar = require('../ShellBar.js')

const repoRoot = path.resolve(__dirname, '..')
const qmlTestRunner = '/usr/lib/qt6/bin/qmltestrunner'
const SKIP_REASON = !fs.existsSync(qmlTestRunner) ? 'qmltestrunner is not installed' : ''

const { dark: darkSource, light: lightSource, lowContrast: lowSource } = require('./fixtures/themeSources.cjs')

const outerStyle = { sizeHorizontal: 26, notchHeight: 0 }
const flatScreen = { name: 'DP-1', width: 3440, height: 1440, physicalWidth: 3440, physicalHeight: 1440 }
const cutoutProbe = { model: 'j316', cutouts: [{ connector: 'eDP-1', width: 3456, height: 2234, top: 64 }] }
const builtinScreen = { name: 'eDP-1', width: 1728, height: 1117, physicalWidth: 3456, physicalHeight: 2234 }
const narrowScreen = { name: 'small', width: 360, height: 800, physicalWidth: 360, physicalHeight: 800 }

const externalGeom = Geom.compute(
  { cutouts: [] }, flatScreen, 0,
  ShellBar.options('', outerStyle, 0, false))
externalGeom.screenWidth = flatScreen.width

const cutoutGeom = Geom.compute(
  cutoutProbe, builtinScreen, 0,
  ShellBar.options('', outerStyle, 32, true))
cutoutGeom.screenWidth = builtinScreen.width

const tallGeom = Geom.compute(
  cutoutProbe, builtinScreen, 0,
  ShellBar.options('', { sizeHorizontal: 40, notchHeight: 0 }, 32, true))
tallGeom.screenWidth = builtinScreen.width

const narrowGeom = Geom.compute(
  { cutouts: [] }, narrowScreen, 0,
  ShellBar.options('', outerStyle, 0, false))
narrowGeom.screenWidth = narrowScreen.width

const themes = {
  dark: Theme.build(darkSource),
  light: Theme.build(lightSource),
  low: Theme.build(lowSource),
  darkLarge: Theme.build(Object.assign({}, darkSource, { font: { baseSize: 18 } }))
}

const geoms = {
  external: externalGeom,
  cutout: cutoutGeom,
  tall: tallGeom,
  narrow: narrowGeom
}

const harness = `import QtQuick
import QtTest
import "__REPO_IMPORT__/Shape.js" as Outline
import "__REPO_IMPORT__/Notch.js" as Notch
import "__REPO_IMPORT__/Presentation.js" as Presentation
import "__REPO_IMPORT__/Tokens.js" as Tokens

TestCase {
  id: testCase
  name: "WindowRender"
  visible: true
  when: windowShown
  width: 900
  height: 500

  readonly property string repoUrl: __REPO_URL__
  readonly property string shotsDir: __SHOTS_DIR__
  readonly property var themes: __THEMES__
  readonly property var geoms: __GEOMS__
  property Component surfaceComp: null
  property Component controlsComp: null

  function initTestCase() {
    surfaceComp = Qt.createComponent(testCase.repoUrl + "/tests/fixtures/SurfaceStage.qml")
    compare(surfaceComp.status, Component.Ready, surfaceComp.errorString())
    controlsComp = Qt.createComponent(testCase.repoUrl + "/tests/fixtures/ControlsStage.qml")
    compare(controlsComp.status, Component.Ready, controlsComp.errorString())
  }

  function close(a, b, tol) {
    let d = Math.abs(Number(a) - Number(b))
    return d <= (tol === undefined ? 0.01 : tol)
  }

  function colorNear(c, hex, tol) {
    if (!c) return false
    let target = Qt.color(hex)
    let t = tol === undefined ? 1 : tol
    return Math.abs(c.r - target.r) * 255 <= t &&
           Math.abs(c.g - target.g) * 255 <= t &&
           Math.abs(c.b - target.b) * 255 <= t
  }

  function nearAt(img, x, y, hex, tol) {
    let px = Math.round(x)
    let py = Math.round(y)
    if (px < 0 || py < 0 || px >= img.width || py >= img.height) return false
    return colorNear(img.pixel(px, py), hex, tol)
  }

  function countNear(img, x, y, w, h, hex, tol) {
    let n = 0
    let x0 = Math.max(0, Math.floor(x))
    let y0 = Math.max(0, Math.floor(y))
    let x1 = Math.min(img.width, Math.ceil(x + w))
    let y1 = Math.min(img.height, Math.ceil(y + h))
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        if (colorNear(img.pixel(px, py), hex, tol)) n++
      }
    }
    return n
  }

  function countNotNear(img, x, y, w, h, hex, tol) {
    let total = Math.max(0, Math.ceil(w)) * Math.max(0, Math.ceil(h))
    return total - countNear(img, x, y, w, h, hex, tol)
  }

  function shot(item, name) {
    let image = grabImage(item)
    compare(image.width > 0, true, "empty grab for " + name)
    image.save(testCase.shotsDir + "/" + name)
    return image
  }

  function makeSurface(props) {
    let item = createTemporaryObject(surfaceComp, testCase, props)
    verify(item !== null)
    wait(80)
    return item
  }

  function makeControls(theme) {
    let item = createTemporaryObject(controlsComp, testCase, {
      width: 500, height: 260, theme: theme
    })
    verify(item !== null)
    wait(80)
    return item
  }

  function closedRadii(g) {
    return {
      top: Math.max(0, g.compactHeight / 3 - 4),
      bottom: g.compactHeight / 3
    }
  }

  function compactProps(g, theme, kind, activity) {
    let label = activity && activity.id === "timer" ? String(activity.text || "") : ""
    let size = Notch.compact(g, {
      kind: kind || "", timerLabel: label, dots: 0, screenWidth: g.screenWidth
    })
    let r = closedRadii(g)
    let bridge = Presentation.bridge(g, kind === "hud" ? "hud" : "compact")
    let p = {
      width: Math.max(900, size.width + 80),
      height: Math.max(90, size.height + 24),
      theme: theme,
      surfaceRole: "bar",
      mode: kind === "hud" ? "hud" : "pill",
      bodyW: size.width,
      bodyH: size.height,
      topR: g.hasCutout ? r.top : 0,
      bottomR: g.hasCutout ? r.bottom : Tokens.radius(size.height),
      shoulder: g.hasCutout ? 1 : 0,
      useDrop: kind === "hud",
      bandHeight: Notch.baseHeight(g),
      dropW: 120,
      hasCutout: g.hasCutout,
      cameraW: g.cameraWidth,
      bridgeW: bridge ? bridge.width : 0,
      bridgeH: bridge ? bridge.height : 0,
      bridgeRadius: bridge ? bridge.bottomRadius : 0,
      pillW: size.width,
      pillH: size.height,
      pillBand: Notch.baseHeight(g),
      pillEar: size.earWidth,
      pillText: size.textWidth,
      pillDot: size.dotSlot,
      pillActivity: activity || null
    }
    return p
  }

  function alertProps(g, theme, kind, model) {
    let layout = Presentation.alertLayout(g, kind, { screenWidth: g.screenWidth })
    let r = closedRadii(g)
    let bridge = Presentation.bridge(g, "alert")
    return {
      width: Math.max(900, layout.width + 80),
      height: Math.max(90, layout.height + 24),
      theme: theme,
      surfaceRole: Presentation.surface(g.hasCutout, "alert"),
      mode: "alert",
      bodyW: layout.width,
      bodyH: layout.height,
      topR: g.hasCutout ? r.top : 0,
      bottomR: g.hasCutout ? r.bottom : Tokens.radius(layout.height),
      shoulder: g.hasCutout ? 1 : 0,
      hasCutout: g.hasCutout,
      cameraW: g.cameraWidth,
      bridgeW: bridge ? bridge.width : 0,
      bridgeH: bridge ? bridge.height : 0,
      bridgeRadius: bridge ? bridge.bottomRadius : 0,
      alertW: layout.width,
      alertH: layout.contentHeight,
      alertY: layout.contentY,
      alertModel: model
    }
  }

  function cardProps(g, theme, surface, page, width, height) {
    let spec = Notch.SURFACES[surface] || Notch.SURFACES.home
    let size = Notch.expanded(g, surface, {
      screenWidth: g.screenWidth, height: surface === "utility" ? 380 : 0
    })
    let bridge = Presentation.bridge(g, "card")
    let top = g.hasCutout ? spec.top : Tokens.radius(size.height)
    let bottom = g.hasCutout ? spec.bottom : Tokens.radius(size.height)
    return {
      width: width || Math.max(800, size.width + 80),
      height: height || size.height + 36,
      theme: theme,
      surfaceRole: Presentation.surface(g.hasCutout, "card"),
      mode: "card",
      bodyW: size.width,
      bodyH: size.height,
      topR: top,
      bottomR: bottom,
      shoulder: 0,
      hasCutout: g.hasCutout,
      cameraW: g.cameraWidth,
      bridgeW: bridge ? bridge.width : 0,
      bridgeH: bridge ? bridge.height : 0,
      bridgeRadius: bridge ? bridge.bottomRadius : 0,
      cardW: size.width,
      cardH: size.height,
      cardBand: g.compactHeight,
      cardCameraW: g.cameraWidth,
      cardMaxH: g.card.height,
      cardCornerTop: top,
      cardCornerBottom: bottom,
      cardSurface: surface,
      cardPage: page
    }
  }

  function findProperty(item, property, value, depth) {
    if (!item || depth > 12) return null
    if (item[property] === value) return item
    let kids = item.children || []
    for (let i = 0; i < kids.length; i++) {
      let hit = findProperty(kids[i], property, value, depth + 1)
      if (hit) return hit
    }
    return null
  }

  function maxFontSize(item, depth) {
    if (!item || depth > 14) return 0
    let best = 0
    let font = item.font
    if (font && typeof font === "object" && typeof font.pixelSize === "number")
      best = font.pixelSize
    let kids = item.children || []
    for (let i = 0; i < kids.length; i++)
      best = Math.max(best, maxFontSize(kids[i], depth + 1))
    return best
  }

  function test_externalCompactThemes() {
    let t = testCase.themes
    let fx = makeSurface(compactProps(testCase.geoms.external, t.dark, "", null))
    let bodyX = Math.round((fx.width - fx.bodyW) / 2)
    let img = shot(fx, "external-dark-compact.png")
    compare(fx.bodyH, 26)
    compare(fx.topR, 0)
    compare(countNear(img, bodyX, 0, fx.bodyW, fx.bodyH, t.dark.notch.surface, 2), 0,
      "notchless compact must not paint the black camera bridge")
    verify(nearAt(img, bodyX + 4, 3, t.dark.bar.surface, 1), "left body edge uses bar surface")
    verify(nearAt(img, bodyX - 3, 13, "#3b6ea5", 1), "left outside body is wallpaper")
    verify(nearAt(img, bodyX + fx.bodyW + 3, 13, "#3b6ea5", 1), "right outside body is wallpaper")
    verify(nearAt(img, Math.round(fx.width / 2), fx.bodyH + 4, "#3b6ea5", 1),
      "below the body is wallpaper")

    fx.theme = t.light
    wait(180)
    compare(fx.width, 900)
    img = shot(fx, "external-light-compact.png")
    verify(nearAt(img, bodyX + 4, 3, t.light.bar.surface, 1), "light bar surface repaints")
    compare(countNear(img, bodyX, 0, fx.bodyW, fx.bodyH, t.dark.bar.surface, 1), 0,
      "old dark bar surface must be gone")

    fx.theme = t.low
    wait(180)
    img = shot(fx, "external-low-compact.png")
    verify(nearAt(img, bodyX + 4, 3, t.low.bar.surface, 1), "low-contrast bar surface repaints")
    compare(countNear(img, bodyX, 0, fx.bodyW, fx.bodyH, t.light.bar.surface, 1), 0,
      "old light bar surface must be gone")
  }

  function test_cutoutCompactAndBridge() {
    let t = testCase.themes
    let g = testCase.geoms.cutout
    let fx = makeSurface(compactProps(g, t.dark, "", null))
    let bodyX = Math.round((fx.width - fx.bodyW) / 2)
    let img = shot(fx, "cutout-dark-compact.png")
    let centerX = Math.round(fx.width / 2)
    verify(nearAt(img, centerX, 6, t.dark.notch.surface, 1), "bridge center is notch black")
    verify(nearAt(img, bodyX + 12, fx.bodyH - 4, t.dark.bar.surface, 1),
      "cutout ear uses bar surface outside the bridge")
    compare(g.cutoutHeight, 32)

    let tall = makeSurface(compactProps(testCase.geoms.tall, t.dark, "", null))
    let tallX = Math.round((tall.width - tall.bodyW) / 2)
    let tallImg = shot(tall, "cutout-tall-bar-compact.png")
    compare(tall.bodyH, 40)
    verify(nearAt(tallImg, Math.round(tall.width / 2), 6, t.dark.notch.surface, 1),
      "tall bar keeps the bridge at cutout height")
    verify(nearAt(tallImg, Math.round(tall.width / 2), 31, t.dark.notch.surface, 1),
      "bridge ends at the physical cutout bottom")
    let below = tallImg.pixel(Math.round(tall.width / 2), 35)
    verify(!colorNear(below, t.dark.notch.surface, 1),
      "tall bar below the cutout is body surface, not bridge")
    verify(tallX >= 0)
  }

  function test_privacyDotBaseUsesThemeUrgent() {
    let t = testCase.themes
    let props = compactProps(testCase.geoms.external, t.dark, "", null)
    props.pillDot = 20
    props.pillMic = true
    let fx = makeSurface(props)
    compare(fx.pillItem.dotBase.s, t.dark.bar.urgentHsl.s)
    compare(fx.pillItem.dotBase.l, t.dark.bar.urgentHsl.l)
    fx.theme = t.light
    wait(120)
    compare(fx.pillItem.dotBase.s, t.light.bar.urgentHsl.s)
    verify(fx.pillItem.dotBase.s !== t.dark.bar.urgentHsl.s)
  }

  function test_alertLobeAndBridge() {
    let t = testCase.themes
    let g = testCase.geoms.cutout
    let model = {
      id: "render-alert", kind: "messages", app: "Messages",
      title: "Alex", detail: "Hello there", body: "Hello there",
      key: "render-alert", actions: []
    }
    let fx = makeSurface(alertProps(g, t.dark, "messages", model))
    let bodyX = Math.round((fx.width - fx.bodyW) / 2)
    let img = shot(fx, "cutout-dark-alert.png")
    verify(fx.alertItem.y >= g.cutoutHeight, "alert content starts below the cutout")
    compare(fx.alertItem.y, g.cutoutHeight)
    compare(fx.alertH, 32)
    compare(fx.bodyH, g.cutoutHeight + 32)
    let bridgeLeft = Math.round(fx.width / 2 - g.cameraWidth / 2)
    let bridgeTop = 2
    let bridgeBottom = g.cutoutHeight - 3
    let bridgePixels = 0
    for (let py = bridgeTop; py <= bridgeBottom; py++) {
      for (let px = bridgeLeft + 12; px <= bridgeLeft + g.cameraWidth - 12; px++) {
        verify(colorNear(img.pixel(px, py), t.dark.notch.surface, 2),
          "alert painted into camera bridge at " + px + "," + py)
        bridgePixels++
      }
    }
    verify(bridgePixels > 1000)
    verify(countNear(img, bodyX, g.cutoutHeight, fx.bodyW, 32, t.dark.notifications.surface, 1) > 20,
      "notification surface renders in the lobe below the bridge")
  }

  function test_hudDropAndBridge() {
    let t = testCase.themes
    let g = testCase.geoms.cutout
    let activity = {
      id: "hud", kind: "volume", native: true, hasProgress: true,
      level: 0.6, progress: 0.6, text: "60%", glyph: String.fromCodePoint(0xF057E)
    }
    let fx = makeSurface(compactProps(g, t.dark, "hud", activity))
    fx.dropW = fx.pillItem.hudDropW
    wait(80)
    let bodyX = Math.round((fx.width - fx.bodyW) / 2)
    let img = shot(fx, "cutout-dark-hud.png")
    let centerX = Math.round(fx.width / 2)
    verify(nearAt(img, centerX, 6, t.dark.notch.surface, 1), "HUD keeps the cutout bridge")
    let barX = bodyX + Math.round((fx.bodyW - fx.pillW) / 2) + fx.pillItem.hudBarX
    let iconRight = bodyX + Math.round((fx.bodyW - fx.pillW) / 2) + fx.pillItem.hudIconX + fx.pillItem.hudIconSize
    verify(barX >= iconRight + fx.pillItem.hudGap, "HUD icon and bar never overlap")
    let dropLeft = bodyX + Math.round((fx.bodyW - fx.dropW) / 2)
    verify(nearAt(img, dropLeft + 8, fx.bandHeight + 8, t.dark.bar.surface, 1),
      "HUD lobe below the cutout uses bar surface")
    let lobeOutsideX = bodyX + 4
    verify(nearAt(img, lobeOutsideX, fx.bodyH - 3, "#3b6ea5", 1),
      "HUD lobe does not widen the compact band")
  }

  function test_cardCutoutAndNarrow() {
    let t = testCase.themes
    let g = testCase.geoms.cutout
    let fx = makeSurface(cardProps(g, t.dark, "home", "music", 800, 260))
    let bodyX = Math.round((fx.width - fx.bodyW) / 2)
    let img = shot(fx, "cutout-dark-home.png")
    let centerX = Math.round(fx.width / 2)
    verify(nearAt(img, centerX, 6, t.dark.notch.surface, 1), "card keeps the cutout bridge")
    verify(nearAt(img, bodyX + 20, g.cutoutHeight + 2, t.dark.popups.surface, 1),
      "card surface starts immediately below the bridge")
    verify(countNear(img, bodyX, 0, fx.bodyW, fx.bodyH, t.dark.popups.surface, 1) > 500,
      "card body renders popups surface")
    compare(fx.cardLoader.item.width, fx.bodyW)
    compare(fx.cardLoader.item.height, fx.bodyH)

    let narrowSize = Notch.expanded(testCase.geoms.narrow, "home", {
      screenWidth: testCase.geoms.narrow.screenWidth
    })
    compare(narrowSize.height, 380)
    let narrow = makeSurface(cardProps(testCase.geoms.narrow, t.dark, "home", "music", 360, narrowSize.height + 36))
    let narrowImg = shot(narrow, "narrow-dark-home.png")
    let size = Notch.expanded(testCase.geoms.narrow, "home", {
      screenWidth: testCase.geoms.narrow.screenWidth
    })
    compare(narrow.bodyW, size.width)
    compare(narrow.bodyW, 344)
    let narrowX = Math.round((360 - narrow.bodyW) / 2)
    compare(narrowX, 8)
    verify(nearAt(narrowImg, 3, 20, "#3b6ea5", 1), "left margin stays wallpaper")
    verify(nearAt(narrowImg, 356, 20, "#3b6ea5", 1), "right margin stays wallpaper")
    verify(nearAt(narrowImg, narrowX + 20, 34, t.dark.popups.surface, 1),
      "narrow home card renders its surface")
    let narrowCard = narrow.cardLoader.item
    let music = findChild(narrowCard, "homeMusicPanel")
    verify(music !== null && music.height === 144, "stacked Home keeps the 144 px player row")
    let panel = findChild(narrowCard, "homeCalendarPanel")
    verify(panel !== null, "stacked Home keeps the calendar panel")
    verify(panel.x >= 0 && panel.x + panel.width <= narrow.bodyW,
      "stacked calendar stays within the narrow card")
    verify(panel.y + panel.height <= narrow.bodyH - 8,
      "stacked calendar clears the card bottom padding")
  }

  function test_controlsFocusAndTokens() {
    let t = testCase.themes
    let fx = makeControls(t.dark)
    let button = findChild(fx, "testButton")
    verify(button !== null)
    let area = findProperty(button, "activeFocusOnTab", true, 0)
    verify(area !== null, "DnButton needs a keyboard focus target")
    compare(area.activeFocusOnTab, true)

    let img = shot(fx, "controls-dark.png")
    verify(nearAt(img, 19, 58, "#3b6ea5", 1), "focus ring is hidden before focus")
    verify(nearAt(img, 80, 58, t.dark.popups.surface, 1), "button plate uses popups surface")
    compare(countNear(img, 232, 212, 36, 14, t.dark.bar.accent, 1) > 0, true,
      "EqBars uses the bar accent")
    compare(countNear(img, 232, 212, 36, 14, "#ff00ff", 1), 0,
      "EqBars must not paint an arbitrary artwork sentinel")
    verify(nearAt(img, 300, 40, t.dark.popups.surface, 1), "empty panel uses popups surface")
    verify(countNotNear(img, 210, 45, 240, 110, t.dark.popups.surface, 1) > 0,
      "EmptyState renders icon and text")

    area.forceActiveFocus()
    wait(50)
    compare(area.activeFocus, true, "test focus target should gain active focus")
    img = shot(fx, "controls-dark-focus.png")
    verify(nearAt(img, 19, 58, t.dark.popups.focus, 1), "focus ring uses focus token")
    verify(nearAt(img, 80, 58, t.dark.popups.surface, 1), "plate remains surface")

    fx.theme = t.light
    wait(200)
    img = shot(fx, "controls-light-focus.png")
    verify(nearAt(img, 19, 58, t.light.popups.focus, 1), "focus ring follows live theme")
    verify(nearAt(img, 80, 58, t.light.popups.surface, 1), "plate follows live theme")
    verify(nearAt(img, 300, 40, t.light.popups.surface, 1), "empty panel follows live theme")
    verify(countNotNear(img, 210, 45, 240, 110, t.light.popups.surface, 1) > 0,
      "EmptyState remains visible after theme change")
    compare(countNear(img, 232, 212, 36, 14, t.light.bar.accent, 1) > 0, true,
      "EqBars repaints with the light bar accent")
    compare(countNear(img, 232, 212, 36, 14, t.dark.bar.accent, 1), 0,
      "old dark EqBars accent must be gone")

    fx.theme = t.low
    wait(200)
    img = shot(fx, "controls-low-focus.png")
    verify(nearAt(img, 19, 58, t.low.popups.focus, 1), "low-contrast focus ring stays visible")
    verify(nearAt(img, 80, 58, t.low.popups.surface, 1), "low-contrast plate repaints")
  }

  function test_timerCanvasRepaint() {
    let t = testCase.themes
    let g = testCase.geoms.external
    let activity = {
      id: "timer", kind: "timer", text: "2:00", timerSeconds: 120, timerTotal: 300
    }
    let fx = makeSurface(compactProps(g, t.dark, "timer", activity))
    let bodyX = Math.round((fx.width - fx.bodyW) / 2)
    let img = shot(fx, "timer-dark.png")
    let ringCount = countNear(img, bodyX + 16, 4, 18, 18, t.dark.bar.warning, 6)
    verify(ringCount > 0, "timer warning arc renders with theme warning")
    compare(fx.pillItem.topActivity.timerSeconds, 120)

    fx.theme = t.light
    wait(200)
    img = shot(fx, "timer-light.png")
    let oldCount = countNear(img, bodyX + 16, 4, 18, 18, t.dark.bar.warning, 6)
    compare(oldCount, 0, "old timer warning pixels must repaint away")
    let newCount = countNear(img, bodyX + 16, 4, 18, 18, t.light.bar.warning, 6)
    verify(newCount > 0, "timer warning arc renders the light warning token")
    compare(fx.pillItem.topActivity.timerSeconds, 120, "theme change must not alter timer state")
    compare(fx.pillItem.topActivity.timerTotal, 300)
  }

  function test_recordingIndicatorRecolor() {
    let t = testCase.themes
    let g = testCase.geoms.external
    let activity = {
      id: "screenrecording", kind: "screenrecording", text: "Recording", recordingMs: 65000
    }
    let fx = makeSurface(compactProps(g, t.dark, "screenrecording", activity))
    let img = shot(fx, "recording-dark.png")
    verify(colorNear(fx.pillItem.recordingAccent, t.dark.bar.urgent),
      "recording indicator uses the dark urgent token")
    let bodyX = Math.round((fx.width - fx.bodyW) / 2)
    verify(countNotNear(img, bodyX + 16, 4, 20, 20, t.dark.bar.surface, 1) > 0,
      "recording dot is painted over the dark bar surface")
    compare(fx.pillItem.topActivity.recordingMs, 65000)

    fx.theme = t.light
    wait(200)
    img = shot(fx, "recording-light.png")
    verify(colorNear(fx.pillItem.recordingAccent, t.light.bar.urgent),
      "recording indicator follows the light urgent token")
    verify(countNotNear(img, bodyX + 16, 4, 20, 20, t.light.bar.surface, 1) > 0,
      "recording dot remains painted over the repainted bar surface")
    compare(fx.pillItem.topActivity.recordingMs, 65000,
      "theme change must not reset recording elapsed time")
  }

  function test_cardPagesFontScaleAndRecolor() {
    let t = testCase.themes
    let fx = makeSurface(cardProps(testCase.geoms.external, t.dark, "utility", "settings", 800, 440))
    let card = fx.cardLoader.item
    verify(card !== null)
    let startW = card.width
    let startH = card.height
    let startFont = maxFontSize(card, 0)
    let img = shot(fx, "card-settings-dark.png")
    verify(countNear(img, fx.bodyW > 0 ? 80 : 0, 0, fx.bodyW, fx.bodyH, t.dark.popups.surface, 1) > 500,
      "settings card renders popups surface")
    verify(startFont > 0, "card contains rendered text")

    fx.theme = t.darkLarge
    wait(220)
    card = fx.cardLoader.item
    compare(card.width, startW, "font scale must not change card width")
    compare(card.height, startH, "font scale must not change card height")
    let largeFont = maxFontSize(card, 0)
    verify(largeFont > startFont,
      "theme font scale reflows text (" + startFont + " -> " + largeFont + ")")
    shot(fx, "card-settings-dark-large.png")

    fx.theme = t.light
    wait(220)
    card = fx.cardLoader.item
    compare(card.width, startW, "theme change must not change card width")
    compare(card.height, startH, "theme change must not change card height")
    img = shot(fx, "card-settings-light.png")
    compare(countNear(img, 80, 0, fx.bodyW, fx.bodyH, t.dark.popups.surface, 1), 0,
      "old dark popups surface must be gone")
    verify(countNear(img, 80, 0, fx.bodyW, fx.bodyH, t.light.popups.surface, 1) > 500,
      "light popups surface renders the same card")
  }
}
`

function writeStubs(root) {
  const w = (rel, content) => {
    const file = path.join(root, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }

  w('qs/Commons/qmldir', 'module qs.Commons\nsingleton Style 1.0 Style.qml\n')
  w('qs/Commons/Style.qml', `pragma Singleton
import QtQuick
QtObject {
  readonly property var font: ({ baseSize: 12, family: "Sans Serif", body: 13, heading: 16, small: 11 })
  readonly property var bar: ({ sizeHorizontal: 26, notchHeight: 32 })
  readonly property int normalBorderWidth: 1
  function duration(ms) { return 0 }
}
`)

  w('Quickshell/qmldir', 'module Quickshell\nsingleton Quickshell 1.0 QuickshellSingleton.qml\nScope 1.0 Scope.qml\n')
  w('Quickshell/QuickshellSingleton.qml', `pragma Singleton
import QtQuick
QtObject {
  function execDetached(argv) {}
  function env(name) { return "" }
}
`)
  w('Quickshell/Scope.qml', `import QtQuick
Item {
  visible: false
  width: 0
  height: 0
}
`)

  w('Quickshell/Io/qmldir', `module Quickshell.Io
Process 1.0 Process.qml
StdioCollector 1.0 StdioCollector.qml
FileView 1.0 FileView.qml
SplitParser 1.0 SplitParser.qml
`)
  w('Quickshell/Io/Process.qml', `import QtQuick
QtObject {
  property var command: []
  property bool running: false
  property var stdout: null
  property var stderr: null
  signal exited(int exitCode, int exitStatus)
  function start() { running = true }
  function stop() { running = false }
  function signal(sig) {}
}
`)
  w('Quickshell/Io/StdioCollector.qml', `import QtQuick
QtObject {
  property string text: ""
  property bool waitForEnd: false
  signal streamFinished()
}
`)
  w('Quickshell/Io/FileView.qml', `import QtQuick
QtObject {
  property string path: ""
  property bool blockLoading: false
  property bool printErrors: false
  signal loaded()
  function text() { return "" }
  function reload() {}
}
`)
  w('Quickshell/Io/SplitParser.qml', `import QtQuick
QtObject {
  signal read(string line)
}
`)

  w('Quickshell/Services/Pipewire/qmldir', `module Quickshell.Services.Pipewire
singleton Pipewire 1.0 Pipewire.qml
PwObjectTracker 1.0 PwObjectTracker.qml
`)
  w('Quickshell/Services/Pipewire/Pipewire.qml', `pragma Singleton
import QtQuick
QtObject {
  property var defaultAudioSink: null
  property var defaultAudioSource: null
  property var nodes: null
}
`)
  w('Quickshell/Services/Pipewire/PwObjectTracker.qml', `import QtQuick
QtObject {
  property var objects: []
}
`)

  w('Quickshell/Widgets/qmldir', 'module Quickshell.Widgets\nClippingRectangle 1.0 ClippingRectangle.qml\n')
  w('Quickshell/Widgets/ClippingRectangle.qml', `import QtQuick
Rectangle { clip: true }
`)
}

test('headless QML render of surface geometry, themes, and controls', {
  skip: SKIP_REASON || false,
  timeout: 60000
}, () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-window-render-'))
  const stubRoot = path.join(tmpDir, 'imports')
  const keepShots = process.env.ISLAND_WINDOW_SHOTS_DIR || ''
  try {
    writeStubs(stubRoot)
    const repoUrl = pathToFileURL(repoRoot).href.replace(/\/$/, '')
    const testFile = path.join(tmpDir, 'tst_window.qml')
    const qml = harness
      .replace(/__REPO_IMPORT__/g, repoUrl)
      .replace(/__REPO_URL__/g, JSON.stringify(repoUrl))
      .replace('__SHOTS_DIR__', JSON.stringify(tmpDir))
      .replace('__THEMES__', `(${JSON.stringify(themes)})`)
      .replace('__GEOMS__', `(${JSON.stringify(geoms)})`)
    fs.writeFileSync(testFile, qml)

    const env = Object.assign({}, process.env, {
      QT_QPA_PLATFORM: 'offscreen',
      QT_QUICK_BACKEND: 'software',
      QML_IMPORT_PATH: stubRoot
    })
    const result = spawnSync(qmlTestRunner, ['-input', testFile, '-o', '-,txt'], {
      cwd: tmpDir,
      env,
      encoding: 'utf8',
      timeout: 55000
    })
    const output = `${result.stdout || ''}\n${result.stderr || ''}`
    assert.equal(result.status, 0, `qmltestrunner failed (${result.status}):\n${output}`)
    assert.match(output, /Totals: \d+ passed, 0 failed, 0 skipped/)
    for (const name of [
      'external-dark-compact.png', 'external-light-compact.png', 'external-low-compact.png',
      'cutout-dark-compact.png', 'cutout-tall-bar-compact.png', 'cutout-dark-alert.png',
      'cutout-dark-hud.png', 'cutout-dark-home.png', 'narrow-dark-home.png',
      'controls-dark.png', 'controls-dark-focus.png', 'controls-light-focus.png',
      'controls-low-focus.png', 'timer-dark.png', 'timer-light.png',
      'recording-dark.png', 'recording-light.png',
      'card-settings-dark.png', 'card-settings-dark-large.png', 'card-settings-light.png'
    ]) {
      const file = path.join(tmpDir, name)
      assert.ok(fs.existsSync(file), `missing screenshot ${name}`)
      assert.ok(fs.statSync(file).size > 100, `empty screenshot ${name}`)
      if (keepShots) {
        fs.mkdirSync(keepShots, { recursive: true })
        fs.copyFileSync(file, path.join(keepShots, name))
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

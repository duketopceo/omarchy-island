import QtQuick 6.11
import QtQuick.Shapes
import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import qs.Commons as Commons
import "Hover.js" as Hover
import "Intent.js" as Intent
import "Geom.js" as Geom
import "Zone.js" as Zone
import "Screens.js" as Screens
import "Activity.js" as Activity
import "Presentation.js" as Presentation
import "Alert.js" as Alert
import "Pages.js" as Pages
import "Fonts.js" as Fonts
import "Tokens.js" as Tokens
import "Motion.js" as Motion
import "Shape.js" as Outline
import "Notch.js" as Notch
import "Edge.js" as Edge
import "ShellBar.js" as ShellBar

// One screen's island. The window is fixed at card size plus the Zone slop and
// never resizes; it is anchored at the true screen center, flush with the top
// edge (the camera on a notched MacBook). The input mask is the hot zone: a
// separate, non-animating item whose rectangle changes only when Hover.js
// commits a state change. The one HoverHandler lives on it; Hover.js owns every
// open/close rule and this file feeds it events and runs its one timer. The
// body is Boring Notch's shape on a black fill: exactly the camera when idle,
// ears for live activity, the open card dropping from it on hover or click.
PanelWindow {
  id: win

  LiveTheme { id: theme }

  // The Island root: settings, probe, cameraWidth, fullscreenOn(), saveSettings().
  property var island: null
  required property var modelData

  // The single place that picks the layer. Overlay, because the Omarchy bar is
  // also on Top and two Top surfaces stack by map order, which a shell restart
  // can flip (U1 probe, 2026-11-15). The window hides under real fullscreen
  // (KTD6), so Overlay never costs a fullscreen app its direct scanout.
  readonly property int windowLayer: WlrLayer.Overlay

  screen: modelData
  color: "transparent"
  anchors.top: true
  anchors.left: true
  margins.left: win.leftMargin
  margins.top: 0
  exclusionMode: ExclusionMode.Ignore
  WlrLayershell.namespace: "omarchy-island"
  WlrLayershell.layer: win.windowLayer
  WlrLayershell.keyboardFocus: win.model.focused && win.isOwner && !win.fullscreenNow ? WlrKeyboardFocus.OnDemand : WlrKeyboardFocus.None

  // ---- state ----
  property var model: Hover.initial()
  // The card's page (Pages.js); every open starts on Music unless a summon names one.
  property string page: "music"
  // The calendar event a page should open directly (activity click or a
  // focused calendar request); cleared when leaving the calendar page or
  // closing the card.
  property var focusEvent: null
  // The chip row and More list, frozen at each commit so nothing moves under
  // the pointer while the card is open (pages plan KTD3).
  property var chips: Pages.chips(win.island ? win.island.pageAvail : ({}), win.island ? win.island.pageLive : ({}))
  readonly property bool cardShown: Hover.cardShown(win.model)
  readonly property string screenName: win.screen ? String(win.screen.name || "") : ""
  // Stable name survives screen teardown for root ownership cleanup.
  property string stableScreenName: ""
  readonly property var cardView: card
  readonly property string systemSection: win.cardView ? String(win.cardView.systemSection || "controls") : "controls"
  readonly property bool isOwner: win.island && typeof win.island.isOwner === "function"
    ? win.island.isOwner(win.screenName) : win.model.focused
  readonly property string zone: Hover.zoneFor(win.model)
  // Recent pointer motion on the bar pill, for the hover-intent check on the
  // open timer (Intent.js). Bar-widget coordinates; cleared when the zone
  // commits and on leave.
  property var motion: []

  // ---- hover and pointer motion ----
  // One surface: the hot zone itself (the notch when closed, the card while
  // open). A leave waits 60 ms and is dropped if the pointer came back, so a
  // crossing that briefly leaves the mask never closes or re-arms.
  property bool anyHover: false
  function syncHover() {
    var h = hoverHandler.hovered
    if (h) leaveBeat.stop()
    if (h === win.anyHover) return
    if (!h) {
      if (win.cardShown) leaveBeat.restart()
      else win.dropHover()
      return
    }
    win.anyHover = true
    win.send("enter")
  }
  Timer {
    id: leaveBeat
    interval: 60
    onTriggered: {
      if (hoverHandler.hovered || !win.anyHover) return
      win.dropHover()
    }
  }
  function dropHover() {
    win.anyHover = false
    win.motion = []
    win.send("leave")
  }
  // Samples only while arming: the one state whose timer reads them.
  function trackMotion(x, y) {
    if (win.model.state === "arming") win.motion = Intent.add(win.motion, x, y, Date.now())
  }
  readonly property int leftMargin: Geom.centeredLeft(win.winSize.width, win.screen ? win.screen.width : win.winSize.width)
  onZoneChanged: win.motion = []
  onCardShownChanged: {
    if (win.cardShown && win.island && typeof win.island.claimCard === "function") win.island.claimCard(win)
    if (!win.cardShown) {
      if (win.island && typeof win.island.releaseCard === "function") win.island.releaseCard(win)
      win.page = "music"
      win.focusEvent = null
      win.chips = Pages.chips(win.island ? win.island.pageAvail : ({}), win.island ? win.island.pageLive : ({}), win.page)
    } else {
      win.zoneCardH = win.geom.card.height
      win.zoneCardW = win.geom.card.width
      win.zoneFresh = true
    }
    win.recomputeLayout()
    if (win.island) win.island.refreshOpened()
    win.refreshAlert()
    if (win.cardShown) Qt.callLater(win.commitCard)
  }
  onPageChanged: {
    if (win.page !== "calendar") win.focusEvent = null
    if (win.island) win.island.refreshOpened()
    if (win.cardShown) Qt.callLater(win.commitCard)
  }
  Connections {
    target: card
    function onContentHeightChanged() {
      if (win.cardShown && (win.page === "settings" || win.page === "system")) Qt.callLater(win.commitCard)
    }
  }

  // ---- card size commit (KTD2) ----
  // Every page is as tall as its content, computed when the card opens and
  // when the page changes, then fixed while open; the chip row is frozen at
  // the same moment. The hot zone follows the committed height and never
  // shrinks while the card is open, so switching from the tall Settings page
  // to a short Home page cannot leave the pointer outside the zone. Neither
  // is bound to live data.
  property int cardH: win.geom.card.height
  property int cardW: win.geom.card.width
  property string cardSurface: "home"
  property int cardRows: 2
  property int zoneCardH: win.geom.card.height
  property int zoneCardW: win.geom.card.width
  property bool zoneFresh: true
  readonly property string timerPhase: win.island && win.island.timerState ? String(win.island.timerState.phase || "idle") : "idle"
  readonly property bool recordingActive: win.island ? win.island.recordingActive === true : false
  function surfaceFor(page) {
    if (page === "music") return "home"
    if (page === "timer") return win.timerPhase === "idle" ? "timerSetup" : "timer"
    if (page === "recording") return win.recordingActive ? "screenrecording" : "home"
    return "utility"
  }
  function commitCard() {
    if (!win.cardShown) return
    var avail = win.island ? win.island.pageAvail : ({})
    // A tab frozen in the row still opens its page (its empty state) after
    // its backend goes away; IPC and stale pages fall back to the first
    // available page.
    var frozen = win.chips.chips.indexOf(win.page) >= 0 || win.chips.more.indexOf(win.page) >= 0 ||
                 win.page === "timer" || win.page === "recording" ||
                 win.page === "calendar" || win.page === "reminders" ||
                 win.page === "system"
    var page = frozen ? win.page : Pages.reachable(win.page, avail)
    win.chips = Pages.chips(avail, win.island ? win.island.pageLive : ({}), page)
    if (page !== win.page) { win.page = page; return }   // onPageChanged commits again
    var surface = win.surfaceFor(page)
    var rows = surface === "utility" ? card.countFor(page) : 0
    var legacyH = surface === "utility" ? card.heightFor(page, rows) : 0
    var spec = Notch.expanded(win.geom, surface, {
      screenWidth: win.screen ? win.screen.width : 0,
      height: legacyH
    })
    var h = Math.min(win.geom.card.height, surface === "utility" ? legacyH : spec.height)
    var w = spec.width
    win.cardRows = rows
    win.cardH = h
    win.cardW = w
    win.cardSurface = surface
    win.zoneCardH = win.zoneFresh ? h : Math.max(win.zoneCardH, h)
    win.zoneCardW = win.zoneFresh ? w : Math.max(win.zoneCardW, w)
    win.zoneFresh = false
  }
  // Set while this window is being destroyed, so the root's aggregate
  // `opened` stops counting a card that is going away with it (R17).
  property bool destroying: false
  Component.onDestruction: {
    win.destroying = true
    if (win.island && typeof win.island.unregisterWindow === "function") win.island.unregisterWindow(win)
  }

  // ---- live activities (KTD3) ----
  // Ids this window's card is showing, in slot order; empty while closed.
  // Mutated in place, never reassigned: the layout only needs the hold the
  // next time the activities or cardShown change, and a notifying write here
  // would make `layout` depend on its own result (a binding loop).
  property var hold: ({ ids: [] })
  // The activity explicitly promoted from the secondary bubble, stored once
  // at root. Once it expires or is no longer eligible root clears it.
  readonly property string promoteId: win.island && typeof win.island.promotedId === "function"
    ? win.island.promotedId() : ""
  property var layout: ({ top: null, second: null, rows: [], held: [] })
  function layoutHas(lay, id) {
    if (lay.top && lay.top.id === id) return true
    for (var i = 0; i < lay.rows.length; i++) {
      if (lay.rows[i] && lay.rows[i].id === id) return true
    }
    return false
  }
  // Computed explicitly rather than as a binding: updating the hold from the
  // result inside a binding would make `layout` depend on itself.
  function recomputeLayout() {
    var acts = win.island && typeof win.island.activitiesFor === "function"
      ? win.island.activitiesFor(win.screenName)
      : (win.island ? win.island.activities : [])
    var next = Activity.layout(acts, win.hold.ids,
                               win.cardShown, win.island ? win.island.activityClock : 0,
                               win.promoteId)
    win.layout = next
    win.hold.ids = win.cardShown ? next.held : []
    if (win.promoteId !== "" && !win.layoutHas(next, win.promoteId) &&
        win.island && typeof win.island.clearPromotion === "function") win.island.clearPromotion()
  }
  onPromoteIdChanged: win.recomputeLayout()

  // ---- geometry ----
  readonly property var monitor: Hyprland.monitorFor(win.screen)
  readonly property var screenInfo: Screens.describe(win.screen, win.monitor ? win.monitor.lastIpcObject : null)
  readonly property var baseGeom: Geom.compute(win.island ? win.island.probe : null, win.screenInfo,
                                               win.island ? win.island.cameraWidth : 0)
  readonly property var barStyle: ({ sizeHorizontal: Commons.Style.bar.sizeHorizontal,
                                     notchHeight: Commons.Style.bar.notchHeight })
  readonly property var barOpts: ShellBar.options(win.island ? win.island.shellText : "",
    win.barStyle, win.baseGeom.cutoutHeight, win.baseGeom.hasCutout)
  readonly property var geom: Geom.compute(win.island ? win.island.probe : null, win.screenInfo,
                                           win.island ? win.island.cameraWidth : 0, win.barOpts)
  readonly property var displayBounds: ({ width: win.screen ? win.screen.width : 0,
                                          height: win.screen ? win.screen.height : 0 })
  property string geomKey: ""
  readonly property string geomSignature: JSON.stringify([
    win.geom.hasCutout, win.geom.cameraWidth, win.geom.cutoutHeight, win.geom.compactHeight,
    win.geom.barHeight, win.geom.card.width, win.geom.card.height,
    win.displayBounds.width, win.displayBounds.height, win.leftMargin
  ])
  property bool geomPending: false
  // Commons.Style updates its shell values one property at a time. Coalesce
  // those intermediate notifications so a font change that keeps the final
  // bar thickness does not close an open card for one transient value.
  function syncGeometry() {
    win.geomPending = false
    if (win.geomKey === win.geomSignature) return
    win.geomKey = win.geomSignature
    if (win.cardShown) win.send("ipcClose")
    if (win.island && typeof win.island.geometryChanged === "function")
      win.island.geometryChanged(win.screenName)
    win.initBody()
  }
  onGeomSignatureChanged: {
    if (win.geomKey === "") { win.geomKey = win.geomSignature; return }
    if (win.geomSignature === win.geomKey) return
    if (!win.geomPending) { win.geomPending = true; Qt.callLater(win.syncGeometry) }
  }
  // The hot-zone frame (Zone.js) is the window itself: card size plus the
  // Zone slop on both sides and below, big enough for the ears and the open
  // spring's overshoot. The body is centred in it and flush with its top.
  readonly property var zoneWin: Zone.windowSize(win.geom, win.displayBounds)
  readonly property var winSize: win.zoneWin
  readonly property int zoneDX: 0
  function shifted(r) { return { x: r.x, y: r.y, width: r.width, height: r.height } }

  // ---- presentation (KTD2, KTD4-KTD7) ----
  // The alert this window shows now, or null; gated per window so an alert
  // seen while the card is open or under fullscreen never shows later.
  property var alertShown: null
  // Exposed for tests: the hot zone must not open the card under an alert's
  // own Join/Dismiss controls.
  readonly property bool hotZoneTapEnabled: hotTap.enabled
  property int alertBlockedId: 0
  function refreshAlert() {
    if (!win.island) return
    var blocked = !Presentation.showAlert({ cardShown: win.cardShown, fullscreen: win.fullscreenNow, state: win.model.state })
    var g = Alert.gate(win.island.alertModel, win.alertBlockedId, blocked, Date.now())
    win.alertBlockedId = g.blockedId
    if (typeof win.island.syncAlertState === "function") win.island.syncAlertState()
    var permitted = win.island && typeof win.island.alertFor === "function"
      ? win.island.alertFor(win.screenName) : true
    var a = g.show && permitted ? Alert.current(win.island.alertModel, Date.now()) : null
    if (a !== win.alertShown) win.alertShown = a
    if (a) { alertEnd.interval = Math.max(1, a.until - Date.now() + 20); alertEnd.restart() }
  }
  Connections {
    target: win.island
    function onAlertModelChanged() { win.refreshAlert() }
    function onActivitiesChanged() { win.recomputeLayout() }
    function onActivityClockChanged() { win.recomputeLayout() }
    function onDisplayStateChanged() { win.recomputeLayout(); win.refreshAlert() }
  }
  // One-shot, armed to the shown alert's end, so it collapses on time.
  Timer {
    id: alertEnd
    interval: 3000 // always overwritten by refreshAlert() before it starts
    onTriggered: win.refreshAlert()
  }
  onModelChanged: win.refreshAlert()

  readonly property string mode: win.cardShown ? "expanded" : (win.alertShown !== null ? "alert" : "compact")
  readonly property string surfaceRole: Presentation.surface(win.geom.hasCutout, win.mode)
  readonly property var surfacePalette: win.surfaceRole === "notifications" ? theme.notifications
    : (win.surfaceRole === "popups" ? theme.popups : theme.bar)
  readonly property bool notch: win.surfaceRole === "notch"
  readonly property var bridge: Presentation.bridge(win.geom, win.mode)
  readonly property int dotCount: (win.island && win.island.micInUse ? 1 : 0) + (win.island && win.island.cameraInUse ? 1 : 0)
  // The compact target: a discrete size from the content, never the animating
  // width, so the hot zone only moves when content or state commits (KTD2).
  readonly property var target: Notch.compact(win.geom, {
    kind: win.layout.top ? String(win.layout.top.id || "") : "",
    timerLabel: win.layout.top ? String(win.layout.top.text || "") : "",
    dots: win.dotCount,
    screenWidth: win.screen ? win.screen.width : 0
  })
  readonly property var alertLayout: Presentation.alertLayout(win.geom,
    win.alertHeld ? String(win.alertHeld.kind || "") : "",
    { screenWidth: win.screen ? win.screen.width : 0 })
  readonly property var alertSize: ({ width: win.alertLayout.width, height: win.alertLayout.height })
  readonly property var zoneRaw: Zone.rect(win.zone, win.geom, win.target, win.zoneCardH, win.zoneCardW,
    win.displayBounds)
  // The hot zone is always active: the notch itself when closed (hover and
  // click open it), the card while open. The window is not resized for it.
  readonly property var zoneRect: win.shifted(win.zoneRaw)

  // ---- media on top: album art tint (R13) ----
  readonly property bool mediaTop: win.layout.top !== null && win.layout.top.id === "media"
  // The art the tint reads: the top activity's, or on an open Music page the
  // media activity's wherever it sits in the layout.
  readonly property var mediaAct: win.island ? win.island.mediaActivity : null
  readonly property bool musicOpen: win.cardShown && win.page === "music" && win.mediaAct !== null
  onTimerPhaseChanged: if (win.cardShown && win.page === "timer") Qt.callLater(win.commitCard)
  onRecordingActiveChanged: {
    if (!win.cardShown) return
    if (win.page === "recording" && !win.recordingActive) win.page = "music"
    else if (win.page === "recording") Qt.callLater(win.commitCard)
  }
  readonly property string mediaArt: win.mediaTop ? String(win.layout.top.art || "")
    : (win.musicOpen ? String(win.mediaAct.art || "") : "")
  // Most saturated art color that reads on the card, else the theme accent.
  readonly property color mediaTint: theme.tint(artTint.colors, theme.popups.accent)

  // ---- edge light (KTD10, R20) ----
  // Edge.js maps the top activity and the newest alert id to off, fill or
  // sweep. Re-evaluated only when one of those inputs changes (edgeKey), so an
  // off light costs nothing.
  readonly property bool reduceMotion: Commons.Style.duration(1) === 0
  // Animation scale (Settings.js animationScale, 0..200%). It scales emitted
  // spring/feedback motion params, never the boundary geometry or zone rects.
  readonly property int animationScale: win.island && win.island.settings && win.island.settings.animationScale !== undefined
    ? Math.round(Motion.clampScale(win.island.settings.animationScale)) : Motion.SCALE_DEFAULT
  readonly property var edgeTop: {
    var top = win.layout.top
    if (top === null) return null
    var p = top.progress
    return { id: top.id, progress: typeof p === "number" ? Math.round(p * 100) / 100 : undefined }
  }
  readonly property int edgeAlertId: win.alertShown ? win.alertShown.id : 0
  readonly property bool edgeEnabled: win.island && win.island.settings ? win.island.settings.edgeLight !== false : true
  readonly property string edgeKey: (win.edgeTop ? win.edgeTop.id + ":" + win.edgeTop.progress : "-") + "|" + win.edgeAlertId + "|" + win.edgeEnabled
  property var edge: ({ mode: "off", progress: 0, alertId: 0 })
  function refreshEdge() {
    var r = Edge.step({ top: win.edgeTop, alertId: win.edgeAlertId,
                        prevAlertId: win.edge.alertId, enabled: win.edgeEnabled })
    win.edge = r
    if (r.mode === "sweep") sweepEnd.restart()
  }
  onEdgeKeyChanged: win.refreshEdge()
  // A sweep plays once: after it, the same alert id steps to the underlying mode.
  Timer {
    id: sweepEnd
    interval: 700
    onTriggered: win.refreshEdge()
  }
  // Drawn on the compact family (pill, alert), never on the open card, and not under fullscreen.
  readonly property bool edgeVisible: win.edge.mode !== "off" && win.slot !== "card" && !win.fullscreenNow

  // ---- one morphing body (KTD5) ----
  // Compact, alert and card are one shape. Its width and height are two springs
  // (Motion.js), stepped by the one FrameAnimation below, which runs only while
  // unsettled. `slot` is the surface the body is sized for. Content fades in
  // with the shape while the body clips it, so an open never waits on a settled
  // body or lands as a second, delayed animation. Every retarget keeps the
  // current value and velocity, so an interrupt never restarts from rest.
  readonly property var want: ({
    slot: win.mode === "expanded" ? "card" : (win.mode === "alert" ? "alert" : "pill"),
    w: win.mode === "expanded" ? win.cardW : (win.mode === "alert" ? win.alertSize.width : win.target.width),
    h: win.mode === "expanded" ? win.cardH : (win.mode === "alert" ? win.alertSize.height : win.target.height)
  })
  onWantChanged: win.morph()

  property string slot: "pill"
  property bool unsettled: false
  property real bodyW: 0
  property real bodyH: 0
  property var spring: ({ w: { x: 0, v: 0, target: 0 }, h: { x: 0, v: 0, target: 0 }, preset: Motion.preset("resize") })
  // Detached secondary bubble (R1): computed from the layout's second slot
  // and the actual animating body width/height, so it can never overlap the
  // notch body. Hidden while the card is open or under fullscreen.
  readonly property var bubbleRaw: Activity.bubbleRect(win.layout, {
    stageWidth: win.zoneWin.width,
    stageHeight: win.zoneWin.height,
    bodyWidth: Math.max(1, win.bodyW),
    bodyHeight: Math.max(1, win.bodyH),
    cardShown: win.cardShown || (win.island ? win.island.opened === true : false),
    fullscreen: win.fullscreenNow,
    height: Activity.BUBBLE_H,
    gap: Activity.BUBBLE_GAP,
    margin: Activity.BUBBLE_MARGIN
  })
  readonly property bool bubbleHere: win.island && typeof win.island.bubbleFor === "function"
    ? win.island.bubbleFor(win.screenName) : true
  readonly property var bubble: win.bubbleHere ? win.bubbleRaw
    : ({ show: false, activity: null, rect: { x: 0, y: 0, width: 0, height: 0 } })
  property var last: null
  // The last alert, kept while its content fades out after the alert ends.
  property var alertHeld: null
  onAlertShownChanged: if (win.alertShown) win.alertHeld = win.alertShown
  // The card keeps the target page's layout when growing. While shrinking it
  // follows the animating body, so the departing page is clipped smoothly
  // instead of jumping to the new height on its first frame.
  readonly property int layoutH: Math.max(win.cardH, Math.ceil(win.bodyH))

  function initBody() {
    var w = win.want
    win.last = w
    win.slot = w.slot
    win.spring = { w: { x: w.w, v: 0, target: w.w }, h: { x: w.h, v: 0, target: w.h }, preset: Motion.preset("resize") }
    win.bodyW = w.w
    win.bodyH = w.h
  }

  function morph() {
    if (win.last === null) return
    var w = win.want
    var prev = win.last
    if (w.slot === prev.slot && w.w === prev.w && w.h === prev.h) return
    win.last = w
    var name
    if (w.slot !== prev.slot) {
      win.slot = w.slot
      name = w.slot === "pill" ? "close" : (prev.slot === "alert" ? "resize" : "open")
    } else {
      name = win.unsettled ? win.spring.preset.name : "resize"
    }
    win.startBody(w, name)
  }

  function startBody(w, name) {
    var st = win.spring
    if (win.reduceMotion || win.animationScale <= 0) {
      // Reduce motion or animation scale 0: an instant set, nothing drawn in between.
      win.spring = { w: { x: w.w, v: 0, target: w.w }, h: { x: w.h, v: 0, target: w.h },
                     preset: Motion.scaledPreset("resize", win.animationScale) }
      win.bodyW = w.w
      win.bodyH = w.h
      win.unsettled = false
      return
    }
    win.spring = { w: Motion.retarget(st.w, w.w), h: Motion.retarget(st.h, w.h),
                   preset: Motion.scaledPreset(name, win.animationScale) }
    win.unsettled = true
  }

  function tick(dt) {
    var st = win.spring
    // A frame clock that paused while the body was at rest can report a large
    // gap. Cap the step at two 60 Hz frames so motion always starts visibly
    // from its current point instead of teleporting on the first frame.
    var frame = Math.max(0, Math.min(dt, 0.033))
    st.w = Motion.step(st.w, frame, st.preset)
    st.h = Motion.step(st.h, frame, st.preset)
    win.bodyW = Math.max(0, st.w.x)
    win.bodyH = Math.max(0, st.h.x)
    if (Motion.settled(st.w) && Motion.settled(st.h)) {
      st.w = { x: st.w.target, v: 0, target: st.w.target }
      st.h = { x: st.h.target, v: 0, target: st.h.target }
      win.bodyW = st.w.x
      win.bodyH = st.h.x
      win.unsettled = false
    }
  }

  FrameAnimation {
    running: win.unsettled
    onTriggered: win.tick(frameTime)
  }

  implicitWidth: win.winSize.width
  implicitHeight: win.winSize.height

  // ---- fullscreen step-aside (KTD6) ----
  // Re-read when the root's Hyprland snapshot settles, not bound: the binding
  // looped through the window's own visibility (shell log, 2026-11-15).
  property bool fullscreenNow: false
  function refreshFullscreen() {
    var on = win.island ? win.island.fullscreenOn(win.screen) : false
    if (on === win.fullscreenNow) return
    win.fullscreenNow = on
    win.send(on ? "fullscreenOn" : "fullscreenOff")
    if (win.island && typeof win.island.setFullscreen === "function")
      win.island.setFullscreen(win.screenName, on)
    if (win.island) win.island.refreshOpened()
  }
  Connections {
    target: win.island
    function onHyprRevisionChanged() { win.refreshFullscreen() }
  }
  Component.onCompleted: {
    win.stableScreenName = win.screen ? String(win.screen.name || "") : ""
    if (win.island && typeof win.island.registerWindow === "function") win.island.registerWindow(win)
    win.geomKey = win.geomSignature
    win.recomputeLayout()
    win.initBody()
    win.refreshFullscreen()
    // The alert already current when this window starts never sweeps.
    win.edge = { mode: "off", progress: 0, alertId: win.edgeAlertId }
    win.refreshEdge()
  }
  visible: !win.fullscreenNow

  mask: Region {
    item: hotZone
    Region { item: bubbleView.visible ? bubbleView : null }
  }

  // ---- event plumbing ----
  // Calendar and reminder activities route to their own pages; Presentation
  // maps the media/recording activities. A refused click (fullscreen) must not
  // leave the next open on that page.
  function activityTarget(activity) {
    var id = activity && activity.id !== undefined ? String(activity.id) : ""
    if (id === "calendar") return "calendar"
    if (id === "reminder") return "reminders"
    if (id === "focus" || id === "drives") return "system"
    if (activity && String(activity.page || "") === "system") return "system"
    return Presentation.splitTarget(activity)
  }
  // Activities that route to the System page also name their section. Focus
  // asks for explicit confirmation before any DND write; drives opens Drives.
  function systemIntent(activity) {
    var id = activity && activity.id !== undefined ? String(activity.id) : ""
    if (id === "focus") return { section: "controls", focusConfirm: true }
    if (id === "drives") return { section: "drives", focusConfirm: false }
    if (activity && String(activity.page || "") === "system") {
      var section = String(activity.section || "controls")
      if (section !== "controls" && section !== "stats" && section !== "drives" &&
          section !== "vpn" && section !== "camera") section = "controls"
      return { section: section, focusConfirm: false }
    }
    return null
  }
  function applySystemIntent(activity) {
    if (!win.cardShown || win.page !== "system") return false
    var intent = win.systemIntent(activity)
    if (!intent) return false
    if (intent.focusConfirm) {
      if (card && typeof card.requestFocusConfirm === "function") return card.requestFocusConfirm()
      return false
    }
    if (card && typeof card.openSystemSection === "function") return card.openSystemSection(intent.section)
    return false
  }
  function focusForPage(page) {
    if (page !== "calendar" || !win.island || typeof win.island.calendarFocusEvent !== "function") return null
    return win.island.calendarFocusEvent()
  }
  function clickOpening(activity) {
    var target = win.activityTarget(activity)
    win.focusEvent = win.focusForPage(target)
    if (target !== "") win.page = target
    win.send("click")
    if (target === "system" && win.cardShown) win.applySystemIntent(activity)
    if (target !== "" && !win.cardShown) {
      win.page = "music"
      win.focusEvent = null
    }
  }

  // Secondary bubble activation (R1): promote it into the primary slot, then
  // open its surface when Presentation maps one. Pointer activation is
  // consumed by the bubble's own handler; this never re-enters the pill.
  function activateBubble() {
    var a = win.layout.second
    if (!a || win.cardShown || win.fullscreenNow) return
    var id = String(a.id || "")
    if (id === "") return
    if (win.island && typeof win.island.promoteBubble === "function")
      win.island.promoteBubble(win.screenName, id)
    var target = win.activityTarget(a)
    if (target !== "") {
      win.focusEvent = win.focusForPage(target)
      win.page = target
      win.send("click")
      if (target === "system" && win.cardShown) win.applySystemIntent(a)
      if (!win.cardShown) {
        win.page = "music"
        win.focusEvent = null
      }
    }
  }

  // Downward card swipe dismissed it at release (R3); close through the same
  // escape rule as Escape, after the gesture pointer already released.
  function dismissByGesture() {
    if (!win.cardShown) return
    win.send("escape")
  }

  function send(event) {
    var r = Hover.step(win.model, event, win.island ? win.island.settings : null)
    win.model = r.model
    if (r.timer > 0) {
      hoverTimer.interval = r.timer
      hoverTimer.restart()
    } else if (r.timer === 0) {
      hoverTimer.stop()
    }
  }

  // The single open/close/summon timer. It re-reads the live hover state when
  // it fires instead of trusting a stale enter/leave.
  Timer {
    id: hoverTimer
    interval: 1000 // always overwritten by send() before it starts
    repeat: false
    onTriggered: win.send({ type: "timer", hovered: win.anyHover,
                            moving: Intent.moving(win.motion, Date.now()) })
  }

  // IPC entry points (the root picks the window).
  function summon(pageId) {
    // A named page resolves against what exists now (unknown or unavailable
    // names open the first available page); no name keeps the page the card
    // was on.
    win.focusEvent = null
    if (String(pageId === null || pageId === undefined ? "" : pageId) !== "")
      win.page = Pages.reachable(pageId, win.island ? win.island.pageAvail : ({}))
    win.send("summon")
    // A refused summon (fullscreen) must not leave the next open on that page.
    if (!win.cardShown) win.page = "music"
  }
  function closeByIpc() { win.send("ipcClose") }
  function focusCard() { win.send("focus") }

  function snapshot() {
    // The reply keeps the hot-zone frame (Zone.js), which is now the window.
    var s = Zone.snapshot(win.screen.name, win.model, win.zoneRaw)
    s.zone = win.zone
    s.hidden = win.fullscreenNow
    s.origin = { x: win.screen.x + win.leftMargin, y: win.screen.y }
    s.window = win.zoneWin
    s.pillRect = { x: Math.round((win.zoneWin.width - win.target.width) / 2), y: 0,
                   width: win.target.width, height: win.target.height }
    s.cardRect = Zone.rect("card", win.geom, null, win.zoneCardH, win.zoneCardW)
    s.mediaTint = win.mediaTop || win.musicOpen ? String(win.mediaTint) : ""
    s.page = win.page
    s.focusEvent = win.focusEvent && win.focusEvent.id !== undefined ? String(win.focusEvent.id) : ""
    s.chips = win.chips.chips
    s.more = win.chips.more
    s.top = win.layout.top ? win.layout.top.id : ""
    s.second = win.layout.second ? win.layout.second.id : ""
    s.held = win.hold.ids
    s.promoted = win.promoteId
    s.animationScale = win.animationScale
    s.bubble = {
      show: win.bubble.show,
      id: win.bubble.activity ? win.bubble.activity.id : "",
      rect: win.bubble.rect,
      minimal: win.bubble.activity ? win.bubble.activity.minimal : null
    }
    s.gesture = {
      active: card.gesture.active, axis: card.gesture.axis, dx: card.gesture.dx, dy: card.gesture.dy,
      reason: card.gesture.reason, fired: card.gesture.fired, feedback: card.gestureFeedback
    }
    s.presentation = { mode: win.mode, surface: win.surfaceRole, pillWidth: win.target.width,
                       earWidth: win.target.earWidth, cardSurface: win.cardSurface,
                       cardWidth: win.cardW, cardHeight: win.cardH }
    s.notch = { hasCutout: win.geom.hasCutout, width: win.geom.cameraWidth,
                height: win.geom.compactHeight, cutoutHeight: win.geom.cutoutHeight,
                barHeight: win.geom.barHeight, cardWidth: win.cardW, cardHeight: win.cardH,
                baseWidth: Notch.baseWidth(win.geom), compactKind: win.layout.top ? win.layout.top.id : "",
                topRadius: body.topR, bottomRadius: body.bottomR,
                bridgeRect: Presentation.bridgeRect(win.geom, win.mode,
                  { x: 0, y: 0, width: win.zoneWin.width }) }
    s.display = { bounds: win.displayBounds, scale: Geom.scaleOf(win.screenInfo),
                  center: { x: win.screen ? win.screen.x + win.leftMargin + win.zoneWin.width / 2 : 0,
                            y: win.screen ? win.screen.y : 0 } }
    s.alertLayout = win.alertLayout
    s.owner = win.isOwner
    s.target = win.island && typeof win.island.isTarget === "function" ? win.island.isTarget(win.screenName) : false
    s.ipcTarget = win.island && typeof win.island.ipcSelected === "function" ? win.island.ipcSelected(win.screenName) : false
    s.systemSection = win.systemSection
    s.alert = win.alertShown ? { id: win.alertShown.id, key: win.alertShown.key,
                                 kind: win.alertShown.kind, title: win.alertShown.title } : null
    return s
  }

  // ---- keyboard (KTD5) ----
  // OnDemand focus only, no HyprlandFocusGrab: the U1 probe showed an active
  // grab stops Hyprland sending pointer leave, which would keep a focused
  // card open after the pointer leaves.
  Shortcut {
    sequence: "Escape"
    enabled: win.isOwner && win.model.focused && win.cardShown
    onActivated: win.send("escape")
  }

  // ---- hot zone, hover source and visuals ----
  Item {
    id: hotZone
    x: win.zoneRect.x
    y: win.zoneRect.y
    width: win.zoneRect.width
    height: win.zoneRect.height

    HoverHandler {
      id: hoverHandler
      onHoveredChanged: win.syncHover()
      onPointChanged: if (point) win.trackMotion(point.position.x, point.position.y)
    }

    // A click on the closed notch opens the card (Boring Notch: tap to open).
    // While a transient alert is showing its own controls, keep the hot zone
    // from also opening the card underneath a Join/Dismiss click.
    TapHandler {
      id: hotTap
      objectName: "hotZoneTap"
      enabled: !win.cardShown && win.alertShown === null
      onTapped: win.clickOpening(win.layout.top)
    }

    // File drops on the pill (KTD12). Accepts any drag over the hot zone and
    // hands the file:// URLs to the shelf; it never touches the hover model,
    // so a drop neither opens nor pins the card. Off with the shelf setting.
    DropArea {
      anchors.fill: parent
      enabled: win.island && win.island.settings ? win.island.settings.shelf === true : false
      onDropped: function(drop) {
        drop.accept(Qt.CopyAction)
        if (win.island) win.island.shelfDrop(drop.hasUrls ? drop.urls : [])
      }
    }

    // Window-sized and window-anchored: the visuals animate inside the
    // zone's input area without ever moving it.
    Item {
      id: stage
      x: -hotZone.x
      y: -hotZone.y
      width: win.winSize.width
      height: win.winSize.height

      // The UI typeface for everything in this window (Fonts.js): Face.qml
      // walks up to here. The `sansFont` setting flips it live.
      readonly property string uiFont: Fonts.family(win.island && win.island.settings ? win.island.settings.sansFont !== false : true,
                                                    Commons.Style.font.family, Qt.fontFamilies())

      // Reads the track art's colors. Outside the body, which hides at rest,
      // because a Canvas that is not visible never paints: the bar pill's tint
      // needs it while the card is closed. Almost transparent (ArtTint.qml).
      ArtTint {
        id: artTint
        x: (stage.width - width) / 2
        y: 0
        source: win.mediaArt
      }

      // The one body. Its size comes from the springs above. Content fades in
      // and out while this rectangle clips it, so it never paints outside the
      // growing or shrinking notch.
      Item {
        id: body
        clip: true
        x: Math.round((stage.width - width) / 2)
        y: 0
        width: win.bodyW
        height: win.bodyH
        // DynamicNotch radii: closed compact radius follows the notch height;
        // open surfaces use their own larger top/bottom corners.
        readonly property real open: win.slot === "card"
          ? Math.max(0, Math.min(1, (height - win.geom.compactHeight) / Math.max(1, win.cardH - win.geom.compactHeight)))
          : 0
        readonly property var surfaceRadii: {
          var k = win.cardSurface
          var spec = Notch.SURFACES[k] || Notch.SURFACES.home
          return { top: spec.top, bottom: spec.bottom }
        }
        readonly property real closedTop: Math.max(0, win.geom.compactHeight / 3 - 4)
        readonly property real closedBottom: win.geom.compactHeight / 3
        readonly property real targetTop: win.slot === "card" ? surfaceRadii.top : closedTop
        readonly property real targetBottom: win.slot === "card" ? surfaceRadii.bottom : closedBottom
        readonly property real topR: win.geom.hasCutout ? closedTop + (targetTop - closedTop) * open
                                                        : (win.slot === "card" ? Tokens.radius(height) : 0)
        readonly property real bottomR: win.geom.hasCutout ? closedBottom + (targetBottom - closedBottom) * open
                                                           : Tokens.radius(height)
        // Compact keeps the Boring shoulder shape; an open morph blends it
        // out so the full-width rounded card's padding meets the real edge.
        // Page resizes while already open stay full-width instead of pinching.
        readonly property real shoulder: !win.geom.hasCutout ? 0
          : (win.slot === "card" ? (win.spring.preset.name === "open" ? 1 - open : 0) : 1)

        // The outline uses the surface role token; on a matched cutout the
        // camera bridge above it is drawn in the notch token.
        Shape {
          id: outline
          objectName: "islandOutline"
          readonly property bool hudDrop: win.slot === "pill" && win.layout.top &&
            String(win.layout.top.id || "") === "hud"
          readonly property var g: outline.hudDrop
            ? Outline.drop(body.width, body.height, body.topR, body.bottomR, body.shoulder,
                           pill.bandHeight, pill.hudDropW)
            : Outline.build(body.width, body.height, body.topR, body.bottomR, body.shoulder)
          readonly property string fillPath: Outline.svg(outline.g.fill)
          x: 0
          y: 0
          width: body.width
          height: body.height
          preferredRendererType: Shape.CurveRenderer

          ShapePath {
            fillColor: win.surfacePalette.surface
            strokeWidth: -1
            PathSvg { path: outline.fillPath }
          }
        }

        // Physical camera bridge: only a matched cutout, above the body and
        // below content, always at the physical cutout height.
        Shape {
          id: cameraBridge
          objectName: "cameraBridge"
          visible: win.bridge !== null && win.bridge !== undefined
          x: (body.width - width) / 2
          y: 0
          width: win.bridge ? win.bridge.width : 0
          height: win.bridge ? win.bridge.height : 0
          preferredRendererType: Shape.CurveRenderer

          ShapePath {
            fillColor: theme.notch.surface
            strokeWidth: -1
            PathSvg { path: win.bridge ? Outline.svg(Outline.bridge(win.bridge.width, win.bridge.height, win.bridge.bottomRadius).fill) : "" }
          }
        }

        Pill {
          id: pill
          theme: theme
          x: (body.width - width) / 2
          y: 0
          width: win.target.width
          height: win.target.height
          opacity: win.slot === "pill" ? 1 : 0
          visible: opacity > 0.01
          now: win.island ? win.island.now : new Date()
          bandHeight: Notch.baseHeight(win.geom)
          earWidth: win.target.earWidth
          textWidth: win.target.textWidth
          dotSlot: win.target.dotSlot
          cameraWidth: win.geom.cameraWidth
          hasCutout: win.geom.hasCutout
          topActivity: win.layout.top
          micInUse: win.island ? win.island.micInUse : false
          cameraInUse: win.island ? win.island.cameraInUse : false
          hud: win.island ? win.island.hudSource : null
          Behavior on opacity {
            NumberAnimation { duration: Commons.Style.duration(win.slot === "pill" ? 160 : 110); easing.type: Easing.OutCubic }
          }
        }

        AlertView {
          theme: theme
          x: (body.width - width) / 2
          y: win.alertLayout.contentY
          width: win.alertSize.width
          height: win.alertLayout.contentHeight
          opacity: win.slot === "alert" ? 1 : 0
          visible: opacity > 0.01
          alert: win.alertHeld
          onJoinRequested: function(url) {
            if (win.island) win.island.act("calendar", "join", url)
          }
          onDismissRequested: function(key) {
            if (win.island) win.island.act("calendar", "dismiss", key)
          }
          Behavior on opacity {
            NumberAnimation { duration: Commons.Style.duration(win.slot === "alert" ? 160 : 110); easing.type: Easing.OutCubic }
          }
        }

        Card {
          id: card
          theme: theme
          x: (body.width - width) / 2
          y: 0
          width: win.cardW
          // The card owns the whole open body. Home and DynamicNotch surfaces
          // are full-bleed below the notch; utility pages keep their tab header.
          height: Math.max(0, body.height)
          layoutH: win.layoutH
          band: win.geom.compactHeight
          cameraWidth: win.geom.cameraWidth
          cornerTop: body.topR
          cornerBottom: body.bottomR
          maxHeight: win.geom.card.height
          maxRows: win.cardRows
          surface: win.cardSurface
          mediaActivity: win.mediaAct
          animationScale: win.animationScale
          opacity: win.slot === "card" ? 1 : 0
          visible: opacity > 0.01
          now: win.island ? win.island.now : new Date()
          page: win.page
          chips: win.chips.chips
          island: win.island
          tint: win.mediaTint
          focusEvent: win.focusEvent
          cardActive: win.cardShown
          fullscreen: win.fullscreenNow
          onAct: function(id, action, value) { if (win.island) win.island.act(id, action, value) }
          onPageSelected: function(id) { win.page = id }
          onCardClicked: win.send("cardClick")
          onHoldStart: win.send("holdStart")
          onHoldEnd: win.send("holdEnd")
          onDismissRequested: win.dismissByGesture()

          Behavior on opacity {
            NumberAnimation { duration: Commons.Style.duration(win.slot === "card" ? 180 : 120); easing.type: Easing.OutCubic }
          }
        }

        // Edge light (R20): a 2 px line along the body's bottom edge, inside the rim,
        // between the corner curves. Nothing animates unless breathe or sweep is
        // showing, and reduce-motion holds every mode still.
        Item {
          id: edgeLine
          readonly property real rim: Commons.Style.normalBorderWidth
          readonly property real run: Math.max(0, body.width - 2 * body.bottomR)
          readonly property real sweepLen: 96   // sweep segment length in px (12 * 8)
          x: body.bottomR
          y: body.height - height - rim - 1
          width: run
          height: Tokens.EDGE_LIGHT_H
          visible: win.edgeVisible
          clip: true

          Rectangle {
            id: edgeBar
            readonly property string m: win.edge.mode
            property real breatheLevel: 0.35   // animated 0.35 <-> 1 only while breathe shows
            property real sweepX: 0            // animated 0 -> run - width only while sweep shows
            property real sweepFade: 0         // reduce-motion sweep: fade in and out in place
            height: parent.height
            radius: 1
            color: m === "sweep" ? win.surfacePalette.urgent : win.surfacePalette.accent
            width: m === "fill" ? edgeLine.run * fillLevel
                 : (m === "sweep" ? Math.min(edgeLine.run, edgeLine.sweepLen) : edgeLine.run)
            x: m === "sweep" && !win.reduceMotion ? sweepX : 0
            opacity: m === "breathe" ? (win.reduceMotion ? 0.7 : breatheLevel)
                   : (m === "sweep" && win.reduceMotion ? sweepFade : 1)
            property real fillLevel: win.edge.progress   // eased with the snap preset; instant under reduce-motion
            Behavior on fillLevel {
              enabled: edgeBar.m === "fill" && !win.reduceMotion
              NumberAnimation { duration: Commons.Style.duration(Motion.SNAP_MS) }
            }

            SequentialAnimation {
              loops: Animation.Infinite
              running: edgeBar.m === "breathe" && win.edgeVisible && !win.reduceMotion
              NumberAnimation { target: edgeBar; property: "breatheLevel"; from: 0.35; to: 1; duration: 1200; easing.type: Easing.InOutSine }
              NumberAnimation { target: edgeBar; property: "breatheLevel"; from: 1; to: 0.35; duration: 1200; easing.type: Easing.InOutSine }
            }
            NumberAnimation {
              target: edgeBar; property: "sweepX"
              running: edgeBar.m === "sweep" && win.edgeVisible && !win.reduceMotion
              from: 0; to: Math.max(0, edgeLine.run - edgeBar.width); duration: 600; easing.type: Easing.InOutQuad
            }
            SequentialAnimation {
              running: edgeBar.m === "sweep" && win.edgeVisible && win.reduceMotion
              NumberAnimation { target: edgeBar; property: "sweepFade"; from: 0; to: 1; duration: 120 }
              NumberAnimation { target: edgeBar; property: "sweepFade"; from: 1; to: 0; duration: 120 }
            }
          }
        }

        // Compact-pill clicks arrive from the bar widget (clickOpening).
      }

      // Detached secondary activity bubble: separate top-layer item in stage
      // coordinates, outside the notch body and its own mask region.
      ActivityBubble {
        id: bubbleView
        theme: theme
        z: 10
        x: win.bubble.rect.x
        y: win.bubble.rect.y
        width: win.bubble.rect.width
        height: win.bubble.rect.height
        visible: win.bubble.show
        activity: win.bubble.activity
        onActivated: win.activateBubble()
      }
    }
  }
}

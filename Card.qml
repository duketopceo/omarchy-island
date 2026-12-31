import QtQuick 6.11
import qs.Commons as Commons
import "Pages.js" as Pages
import "Layout.js" as Layout
import "Gesture.js" as Gesture
import "Motion.js" as Motion

// The expanded card, routed by surface:
// - home           -> HomeView (Boring-style wide player, calendar, shortcuts)
// - timer          -> TimerView (running/paused/finished) or TimerSetupView
// - screenrecording -> ScreenRecordingView
// - utility pages  -> Messages / Shelf / Settings with the tab header, plus
//                     the Calendar / Reminders subpages.
Item {
  id: card
  clip: true
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property date now: new Date()
  property string page: "music"
  property string surface: "home"
  property int layoutH: 0
  property var chips: ["music", "settings"]
  property var island: null
  property var focusEvent: null
  // Set by the hosting window: true only while the card is actually open.
  property bool cardActive: false
  property bool fullscreen: false
  property color tint: card.t.accent
  property int band: 32
  property int cameraWidth: 186
  property real cornerTop: 24
  property real cornerBottom: 24
  property int maxHeight: 420
  property int maxRows: 0
  property var mediaActivity: null
  property int animationScale: 100
  property var gesture: Gesture.initial()

  readonly property var gestureFeedback: Gesture.feedback(card.gesture, card.animationScale)
  readonly property int gestureReturnMs: Motion.scaledMs(140, card.animationScale)

  signal pageSelected(string id)
  signal contentHeightChanged()
  signal cardClicked()
  signal holdStart()
  signal holdEnd()
  signal act(string id, string action, real value)
  signal dismissRequested()

  function gestureOptions() {
    var media = card.page === "music" && card.mediaActivity !== null
    return {
      cardShown: true,
      mediaSurface: media,
      canGoPrevious: media && card.mediaActivity.canGoPrevious === true,
      canGoNext: media && card.mediaActivity.canGoNext === true
    }
  }
  // Measure gestures in window coordinates. The drag feedback translates the
  // card itself, so local mouse coordinates shrink toward the pointer while a
  // drag is active; mapping to the scene removes that feedback from the delta.
  function gesturePoint(mouse) {
    return card.mapToItem(null, mouse.x, mouse.y)
  }

  onVisibleChanged: {
    if (!card.visible) card.gesture = Gesture.cancel(card.gesture)
    else card.gesture = Gesture.initial()
    if (card.visible) card.refreshReminders()
  }
  onPageChanged: {
    if (card.page === "reminders" && card.previousPage !== "reminders")
      card.remindersReturnPage = card.previousPage === "calendar" ? "calendar" : "music"
    if (card.page === "system" && card.previousPage !== "system") {
      var ret = Pages.normalize(card.previousPage)
      if (ret !== "" && ret !== "system") card.systemReturnPage = ret
      if (systemPage) {
        systemPage.cancelFocusConfirm()
        systemPage.openSection("controls")
      }
    }
    card.previousPage = card.page
    if (card.page === "reminders") card.refreshReminders()
    card.syncSystemView()
  }
  onCardActiveChanged: card.syncSystemView()
  function remindersEnabled() {
    return !card.island || !card.island.settings || card.island.settings.reminders !== false
  }
  function refreshReminders() {
    if (!card.visible || !remindersPage || remindersPage.busy || !card.remindersEnabled()) return
    remindersPage.refresh()
  }

  // Drag feedback translates the card visually; the window's body geometry is
  // never read from the gesture, and the return is scaled by animationScale.
  transform: Translate {
    id: gestureShift
    x: card.gestureFeedback.x
    y: card.gestureFeedback.y
    Behavior on x {
      enabled: !card.gesture.active
      NumberAnimation { duration: card.gestureReturnMs; easing.type: Easing.OutCubic }
    }
    Behavior on y {
      enabled: !card.gesture.active
      NumberAnimation { duration: card.gestureReturnMs; easing.type: Easing.OutCubic }
    }
  }

  Theme { id: defaultTheme }

  // Utility chrome keeps a minimum 32 px tab band even when the top bar is thinner.
  readonly property int headerBand: Math.max(32, card.band > 0 ? card.band : 32)
  readonly property int headerH: card.headerBand + 40
  readonly property int headerX: Layout.utility.pad
  readonly property int sidePad: Layout.utility.pad
  readonly property int bottomPad: Layout.utility.bottomPad
  readonly property int tabHeight: 28
  readonly property int homeMinH: 190
  readonly property bool utilitySurface: card.surface === "utility"
  readonly property color textColor: card.t.text

  readonly property var leftTabs: {
    var out = []
    for (var i = 0; i < card.chips.length; i++) {
      if (card.chips[i] !== "settings") out.push(card.chips[i])
    }
    return out
  }

  // A page leaving fades out at once; the incoming page waits for that exit,
  // then fades in while the card's height spring finishes. Two pages never
  // overlap their text at partial opacity.
  // Where Reminders' Back returns: the Calendar page when opened from there,
  // otherwise Home. `previousPage` tracks direct page changes (IPC/activity)
  // as well as Card.open().
  property string previousPage: "music"
  property string remindersReturnPage: "music"
  property string systemReturnPage: "music"
  readonly property string systemSection: systemPage ? String(systemPage.section || "controls") : "controls"
  readonly property string currentKey: card.surface + ":" + card.page
  function fadeFor(key) { return Commons.Style.duration(card.currentKey === key ? 150 : 80) }
  function delayFor(key) { return Commons.Style.duration(card.currentKey === key ? 70 : 0) }

  function pageItem(id) {
    switch (id) {
      case "messages": return messagesPage
      case "shelf": return shelfPage
      case "settings": return settingsPage
      case "calendar": return calendarPage
      case "reminders": return remindersPage
      case "system": return systemPage
      default: return null
    }
  }
  function remindersRefresh() { return remindersPage.refresh() }
  function remindersCreate(minutes, message) { return remindersPage.create(minutes, message) }
  function remindersClearAll() { return remindersPage.clearAll() }
  function remindersOverlay() { return remindersPage.openOverlay() }
  function openSystemSection(id) {
    return systemPage ? systemPage.openSection(id || "controls") : false
  }
  function requestFocusConfirm() {
    if (!systemPage) return false
    systemPage.openSection("controls")
    return systemPage.requestFocusConfirm()
  }
  function syncSystemView() {
    if (!card.island || typeof card.island.refreshOpened !== "function") return
    card.island.refreshOpened()
  }
  Component.onCompleted: card.syncSystemView()
  Connections {
    target: systemPage
    function onSectionChanged() { card.syncSystemView() }
  }

  // Utility pages still report their natural list height to the window.
  function countFor(id) {
    var p = card.pageItem(id)
    if (!p || p.count === undefined) return 0
    return typeof p.count === "function" ? p.count() : (Number(p.count) || 0)
  }

  function heightFor(id, rows) {
    // Calendar and Reminders are fixed-height card pages (344 px total,
    // including the shared utility header), matching their authored page
    // geometry. Other pages measure their content under the generic cap.
    if (id === "calendar" || id === "reminders") return 344
    var p = card.pageItem(id)
    if (!p) return card.maxHeight
    var content = p.heightFor ? p.heightFor(rows) : 0
    return Math.min(card.maxHeight, Math.max(card.homeMinH,
      Math.ceil(card.headerH + content + card.bottomPad)))
  }

  function open(id) {
    card.pageSelected(id)
    card.cardClicked()
  }

  TapHandler { onTapped: card.cardClicked() }

  // Background gesture layer: behind every surface, control, slider and
  // scroll area, so those claim their drags first. Only a press that lands on
  // card background reaches this MouseArea.
  Item {
    id: gestureLayer
    anchors.fill: parent
    z: 0

    MouseArea {
      id: gestureArea
      anchors.fill: parent
      acceptedButtons: Qt.LeftButton
      hoverEnabled: false
      onPressed: function(mouse) {
        var p = card.gesturePoint(mouse)
        card.gesture = Gesture.start(p.x, p.y, { claimed: false })
      }
      onPositionChanged: function(mouse) {
        if (!pressed) return
        var p = card.gesturePoint(mouse)
        card.gesture = Gesture.move(card.gesture, p.x, p.y, {})
      }
      onReleased: function(mouse) {
        if (!card.gesture.active) return
        var p = card.gesturePoint(mouse)
        var r = Gesture.finish(card.gesture, p.x, p.y, card.gestureOptions())
        card.gesture = r.state
        if (r.action === "dismiss") card.dismissRequested()
        else if (r.action === "next" || r.action === "previous") card.act("media", r.action, 0)
        else if (card.gesture.axis === "" && r.reason === "below-threshold") card.cardClicked()
      }
      onCanceled: card.gesture = Gesture.cancel(card.gesture)
    }
  }

  // ---- utility header (hidden on DynamicNotch surfaces) ----
  Item {
    id: header
    visible: card.utilitySurface
    x: 0; y: 0
    width: card.width
    height: card.headerH

    Row {
      id: tabRow
      x: card.headerX
      y: card.headerBand + 8
      height: card.tabHeight
      spacing: 4

      Repeater {
        model: card.leftTabs

        DnButton {
          id: tab
          required property string modelData
          readonly property bool lit: card.page === tab.modelData
          width: Math.max(64, tabLabel.implicitWidth + 24)
          height: card.tabHeight
          radius: height / 2
          theme: card.theme
          fillColor: tab.lit ? card.t.selected : "transparent"
          hoverColor: card.t.hover
          pressColor: card.t.pressed
          onClicked: card.open(tab.modelData)

          Face {
            id: tabLabel
            anchors.centerIn: parent
            text: Pages.label(tab.modelData)
            color: tab.lit ? card.t.text : card.t.muted
            font.pixelSize: Math.round(13 * t.fontScale)
            font.weight: tab.lit ? Font.DemiBold : Font.Medium
          }
        }
      }
    }

    DnButton {
      id: remindersTab
      objectName: "calendarRemindersButton"
      visible: card.page === "calendar" && card.remindersEnabled()
      anchors.right: settingsTab.left
      anchors.rightMargin: 4
      y: card.headerBand + 8
      width: Math.max(92, remindersTabLabel.implicitWidth + 24)
      height: card.tabHeight
      radius: height / 2
      theme: card.theme
      fillColor: card.t.hover
      hoverColor: card.t.selected
      pressColor: card.t.pressed
      onClicked: card.open("reminders")

      Face {
        id: remindersTabLabel
        anchors.centerIn: parent
        text: remindersPage.count > 0 ? "Reminders · " + remindersPage.count : "Reminders"
        color: card.t.text
        font.pixelSize: Math.round(11 * t.fontScale)
        font.weight: Font.Medium
      }
    }

    DnButton {
      id: settingsTab
      readonly property bool lit: card.page === "settings"
      anchors.right: parent.right
      anchors.rightMargin: card.headerX
      y: card.headerBand + 8
      width: 32; height: card.tabHeight; radius: height / 2
      theme: card.theme
      fillColor: settingsTab.lit ? card.t.selected : "transparent"
      hoverColor: card.t.hover
      pressColor: card.t.pressed
      onClicked: card.open("settings")

      NotchIcon {
        anchors.centerIn: parent
        width: 16; height: 16; name: "settings"
        color: settingsTab.lit ? card.t.text : card.t.muted
      }
    }
  }

  // ---- full-bleed surfaces: each view handles the notch band itself ----
  HomeView {
    theme: card.theme
    id: homeView
    visible: card.currentKey === "home:music" && opacity > 0.01
    opacity: card.currentKey === "home:music" ? 1 : 0
    Behavior on opacity {
      SequentialAnimation {
        PauseAnimation { duration: card.delayFor("home:music") }
        NumberAnimation { duration: card.fadeFor("home:music"); easing.type: Easing.OutCubic }
      }
    }
    width: parent.width; height: card.layoutH > 0 ? card.layoutH : card.height
    island: card.island
    activity: card.mediaActivity
    now: card.now
    notchHeight: card.band
    cameraWidth: card.cameraWidth
    cornerTop: card.cornerTop
    cornerBottom: card.cornerBottom
    tint: card.tint
    onAct: function(id, action, value) { card.act(id, action, value) }
    onOpenPage: function(id) { card.open(id) }
  }

  TimerSetupView {

    theme: card.theme
    id: timerSetup
    visible: card.currentKey === "timerSetup:timer" && opacity > 0.01
    opacity: card.currentKey === "timerSetup:timer" ? 1 : 0
    Behavior on opacity {
      SequentialAnimation {
        PauseAnimation { duration: card.delayFor("timerSetup:timer") }
        NumberAnimation { duration: card.fadeFor("timerSetup:timer"); easing.type: Easing.OutCubic }
      }
    }
    width: parent.width; height: card.layoutH > 0 ? card.layoutH : card.height
    island: card.island
    notchHeight: card.band
    cameraWidth: card.cameraWidth
  }

  TimerView {

    theme: card.theme
    id: timerView
    visible: card.currentKey === "timer:timer" && opacity > 0.01
    opacity: card.currentKey === "timer:timer" ? 1 : 0
    Behavior on opacity {
      SequentialAnimation {
        PauseAnimation { duration: card.delayFor("timer:timer") }
        NumberAnimation { duration: card.fadeFor("timer:timer"); easing.type: Easing.OutCubic }
      }
    }
    width: parent.width; height: card.layoutH > 0 ? card.layoutH : card.height
    island: card.island
    notchHeight: card.band
  }

  ScreenRecordingView {

    theme: card.theme
    id: recordingView
    visible: card.currentKey === "screenrecording:recording" && opacity > 0.01
    opacity: card.currentKey === "screenrecording:recording" ? 1 : 0
    Behavior on opacity {
      SequentialAnimation {
        PauseAnimation { duration: card.delayFor("screenrecording:recording") }
        NumberAnimation { duration: card.fadeFor("screenrecording:recording"); easing.type: Easing.OutCubic }
      }
    }
    width: parent.width; height: card.layoutH > 0 ? card.layoutH : card.height
    island: card.island
    notchHeight: card.band
  }

  // ---- utility pages (Messages, Shelf, Settings, Calendar, Reminders) ----
  Item {
    id: pageArea
    visible: card.utilitySurface
    x: card.sidePad
    y: card.headerH
    width: card.width - card.sidePad * 2
    height: card.layoutH > 0 ? Math.max(0, card.layoutH - card.headerH - card.bottomPad)
                             : Math.max(0, card.height - card.headerH - card.bottomPad)
    clip: true

    MessagesPage {

      theme: card.theme
      id: messagesPage
      anchors.fill: parent
      opacity: card.currentKey === "utility:messages" ? 1 : 0
      visible: opacity > 0.01
      Behavior on opacity {
        SequentialAnimation {
          PauseAnimation { duration: card.delayFor("utility:messages") }
          NumberAnimation { duration: card.fadeFor("utility:messages"); easing.type: Easing.OutCubic }
        }
      }
      island: card.island
      maxRows: card.maxRows
    }
    ShelfPage {
      theme: card.theme
      id: shelfPage
      anchors.fill: parent
      opacity: card.currentKey === "utility:shelf" ? 1 : 0
      visible: opacity > 0.01
      Behavior on opacity {
        SequentialAnimation {
          PauseAnimation { duration: card.delayFor("utility:shelf") }
          NumberAnimation { duration: card.fadeFor("utility:shelf"); easing.type: Easing.OutCubic }
        }
      }
      island: card.island
      maxRows: card.maxRows
    }
    SettingsPage {
      theme: card.theme
      id: settingsPage
      anchors.fill: parent
      opacity: card.currentKey === "utility:settings" ? 1 : 0
      visible: opacity > 0.01
      Behavior on opacity {
        SequentialAnimation {
          PauseAnimation { duration: card.delayFor("utility:settings") }
          NumberAnimation { duration: card.fadeFor("utility:settings"); easing.type: Easing.OutCubic }
        }
      }
      island: card.island
      onContentHeightChanged: card.contentHeightChanged()
      onSystemRequested: card.open("system")
    }
    CalendarPage {
      theme: card.theme
      id: calendarPage
      anchors.fill: parent
      opacity: card.currentKey === "utility:calendar" ? 1 : 0
      visible: opacity > 0.01
      Behavior on opacity {
        SequentialAnimation {
          PauseAnimation { duration: card.delayFor("utility:calendar") }
          NumberAnimation { duration: card.fadeFor("utility:calendar"); easing.type: Easing.OutCubic }
        }
      }
      island: card.island
      focusEvent: card.focusEvent
      onBackRequested: card.open("music")
    }
    RemindersPage {
      theme: card.theme
      id: remindersPage
      anchors.fill: parent
      opacity: card.currentKey === "utility:reminders" ? 1 : 0
      visible: opacity > 0.01
      Behavior on opacity {
        SequentialAnimation {
          PauseAnimation { duration: card.delayFor("utility:reminders") }
          NumberAnimation { duration: card.fadeFor("utility:reminders"); easing.type: Easing.OutCubic }
        }
      }
      island: card.island
      autoRefresh: false
      onBackRequested: card.open(card.remindersReturnPage)
      onChanged: {
        if (card.island && typeof card.island.reminderRefresh === "function") card.island.reminderRefresh()
        if (card.island && typeof card.island.setReminderCount === "function") card.island.setReminderCount(remindersPage.count)
      }
      onCountChanged: if (card.island && typeof card.island.setReminderCount === "function") card.island.setReminderCount(remindersPage.count)
    }
    SystemPage {
      theme: card.theme
      id: systemPage
      anchors.fill: parent
      opacity: card.currentKey === "utility:system" ? 1 : 0
      visible: opacity > 0.01
      Behavior on opacity {
        SequentialAnimation {
          PauseAnimation { duration: card.delayFor("utility:system") }
          NumberAnimation { duration: card.fadeFor("utility:system"); easing.type: Easing.OutCubic }
        }
      }
      island: card.island
      active: card.cardActive === true && card.page === "system"
      fullscreen: card.fullscreen === true
      dndActive: card.island ? card.island.dndOn === true : false
      dndAvailable: card.island ? card.island.dndAvailable === true : false
      dndError: card.island ? String(card.island.dndError || "") : ""
      sharedHud: card.island ? card.island.hudSource : null
      sharedDrives: card.island ? card.island.drivesSource : null
      sharedVpn: card.island ? card.island.vpnSource : null
      onDndToggleRequested: {
        if (card.island && typeof card.island.toggleDnd === "function") card.island.toggleDnd()
      }
      onBackRequested: {
        if (systemPage.cameraBacking) return
        card.open(card.systemReturnPage || "music")
      }
      onCloseRequested: card.dismissRequested()
    }
  }
}

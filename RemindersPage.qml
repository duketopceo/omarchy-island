import QtQuick 6.11
import Quickshell
import Quickshell.Io
import "Reminders.js" as Reminders
import "Reminder.js" as Reminder
import "Fonts.js" as Fonts

// Reminders subpage of the calendar entry: real omarchy-reminder operations
// only. The list is whatever `show --json` last returned; creates and clear-all
// wait for the CLI and re-read it, so no row is shown optimistically. Per-item
// cancellation is absent because the CLI does not expose it.
Item {
  id: page
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property var island: null
  // Injection seam for tests; the default resolves through PATH.
  property string executable: "omarchy-reminder"
  property bool autoRefresh: true
  property bool frozen: false
  property real now: Date.now()
  // Non-interactive CLI actions have a deadline; a hung helper is terminated
  // (SIGTERM, then SIGKILL after killGrace) and its pending state fails closed.
  property int commandTimeout: 10000
  property int killGrace: 1000

  property var state: Reminders.initial()
  property string minutesText: ""
  property string messageText: ""
  property string lastResult: ""
  property var lastArgv: []

  // Internal command bookkeeping. state.pending is the authoritative busy
  // guard; _req mirrors it while a process exists.
  property var _req: null
  property string _origin: ""
  property string _stdout: ""
  property string _stderr: ""
  property int _exitCode: 0

  readonly property bool busy: page.state.pending !== null || page._req !== null
  readonly property bool loaded: page.state.loaded === true
  readonly property string error: page.state.error ? String(page.state.error) : ""
  readonly property var rows: Array.isArray(page.state.rows) ? page.state.rows : []
  readonly property int count: page.state.count || 0
  readonly property var entry: Reminders.entry(page.state)
  readonly property bool canClear: page.count > 0 && !page.busy
  readonly property string inputFont: {
    var p = page.parent
    while (p) {
      if (p.uiFont !== undefined) return p.uiFont
      p = p.parent
    }
    return Fonts.SANS
  }

  signal backRequested()
  signal changed()

  Theme { id: defaultTheme }

  function refreshClock() {
    if (!page.frozen) page.now = Date.now()
  }

  onMinutesTextChanged: {
    if (minutesInput && minutesInput.text !== page.minutesText) minutesInput.text = page.minutesText
  }
  onMessageTextChanged: {
    if (messageInput && messageInput.text !== page.messageText) messageInput.text = page.messageText
  }

  Component.onCompleted: if (page.autoRefresh) page.refresh()
  onVisibleChanged: if (page.visible && page.autoRefresh) page.refresh()

  // All actions pass through Reminders.js request/response. Busy is detected
  // from Reminders state.pending so a second action cannot race the first.
  function _start(action) {
    if (page.state.pending !== null || page._req !== null || runner.running || kill.running) {
      page.lastResult = "busy"
      return "busy"
    }
    page.refreshClock()
    var out = Reminders.request(page.state, action)
    page.state = out.state
    if (!out.request) {
      page.lastResult = "invalid"
      return "invalid"
    }
    page._origin = out.request.type
    page._req = out.request
    page.lastResult = "started"
    page._run(out.request)
    return "started"
  }

  function refresh() { return page._start({ type: "refresh" }) }
  function create(minutes, message) {
    return page._start({ type: "create", minutes: minutes, message: message === undefined ? "" : message })
  }
  function clearAll() { return page._start({ type: "clear" }) }
  function openOverlay() { return page._start({ type: "overlay" }) }

  // Card page geometry hook, matching CalendarPage's 344px content height.
  function heightFor() { return 344 }

  function _commandFor(argv) {
    var out = argv.slice()
    if (out.length > 0) out[0] = page.executable
    return out
  }

  function _run(req) {
    page._req = req
    var cmd = page._commandFor(req.command)
    page.lastArgv = cmd
    page._stdout = ""
    page._stderr = ""
    page._exitCode = 0
    stall.stop()
    kill.stop()
    runner.command = cmd
    runner.running = true
    if (req.type !== "overlay") stall.restart()
  }

  function _timeout() {
    if (!page._req || page._req.type === "overlay" || page._origin === "overlay") return
    var req = page._req
    page._req = null
    page._origin = ""
    stall.stop()
    if (runner.running) {
      runner.running = false
      kill.restart()
    }
    page.refreshClock()
    page.state = Reminders.response(page.state, req,
      { ok: false, error: "omarchy-reminder timed out" }, page.now).state
    page.lastResult = "error"
  }

  function _finish() {
    if (!page._req) return
    var req = page._req
    var origin = page._origin
    page._req = null
    page.refreshClock()
    var res = Reminders.response(page.state, req, {
      ok: page._exitCode === 0,
      code: page._exitCode,
      stdout: page._stdout,
      stderr: page._stderr
    }, page.now)
    // Reminders.response leaves overlay state untouched on success, so a
    // stale error from an earlier action would stay on screen.
    if (origin === "overlay" && page._exitCode === 0 && res.state.error !== "") {
      var cleaned = {}
      for (var k in res.state) cleaned[k] = res.state[k]
      cleaned.error = ""
      res = { state: cleaned, request: res.request }
    }
    page.state = res.state
    if (res.request) {
      page._req = res.request
      page._run(res.request)
      return
    }
    page._origin = ""
    if (origin === "create" && page.state.error === "" && page.state.loaded === true) {
      page.minutesText = ""
      page.messageText = ""
      if (minutesInput) minutesInput.text = ""
      if (messageInput) messageInput.text = ""
    }
    page.lastResult = page.state.error !== "" ? "error" : "done"
    if (origin !== "overlay" && page.state.error === "") page.changed()
  }

  function _remainingText(row) {
    if (!row) return ""
    var ms = row.at * 1000 - page.now
    if (ms <= 0) return "due"
    return Reminder.fmt(Math.ceil(ms / 1000))
  }

  function _hasDue() {
    for (var i = 0; i < page.rows.length; i++) {
      if (page.rows[i].at * 1000 <= page.now) return true
    }
    return false
  }

  Process {
    id: runner
    command: []
    stdout: StdioCollector {
      onStreamFinished: page._stdout = String(text || "")
    }
    stderr: StdioCollector {
      onStreamFinished: page._stderr = String(text || "")
    }
    onExited: function(exitCode) {
      stall.stop()
      kill.stop()
      page._exitCode = exitCode
      finishTimer.restart()
    }
  }

  Timer {
    id: stall
    interval: Math.max(100, page.commandTimeout)
    onTriggered: page._timeout()
  }

  Timer {
    id: kill
    interval: Math.max(50, page.killGrace)
    onTriggered: if (runner.running) runner.signal(9)
  }

  // Let both stream collectors finish before applying the result.
  Timer {
    id: finishTimer
    interval: 0
    onTriggered: page._finish()
  }

  Timer {
    interval: 1000
    running: page.visible
    repeat: true
    onTriggered: {
      page.refreshClock()
      if (!page.frozen && page.visible && !page.busy && page._hasDue()) page.refresh()
    }
  }

  Timer {
    interval: 60000
    running: page.visible && page.autoRefresh && !page.busy
    repeat: true
    onTriggered: {
      page.refreshClock()
      page.refresh()
    }
  }

  Item {
    id: topBar
    x: 0
    y: 0
    width: page.width
    height: 28

    DnButton {
      theme: page.theme
      x: 0
      y: 2
      width: 54
      height: 24
      radius: 8
      fillColor: page.t.hover
      hoverColor: page.t.selected
      pressColor: page.t.pressed
      onClicked: page.backRequested()
      Row {
        anchors.centerIn: parent
        spacing: 3
        Face {
          anchors.verticalCenter: parent.verticalCenter
          text: "‹"
          color: page.t.text
          font.pixelSize: Math.round(14 * t.fontScale)
        }
        Face {
          anchors.verticalCenter: parent.verticalCenter
          text: "Back"
          color: page.t.text
          font.pixelSize: Math.round(11 * t.fontScale)
          font.weight: Font.DemiBold
        }
      }
    }

    Row {
      x: 62
      anchors.verticalCenter: parent.verticalCenter
      spacing: 8

      Face {
        anchors.verticalCenter: parent.verticalCenter
        text: "Reminders"
        color: page.t.text
        font.pixelSize: Math.round(13 * t.fontScale)
        font.weight: Font.DemiBold
        textFormat: Text.PlainText
      }
      Face {
        anchors.verticalCenter: parent.verticalCenter
        visible: page.loaded && page.error === ""
        text: page.entry.label
        color: page.t.muted
        font.pixelSize: Math.round(10 * t.fontScale)
        font.weight: Font.Medium
        textFormat: Text.PlainText
      }
      Face {
        anchors.verticalCenter: parent.verticalCenter
        visible: page.busy
        text: "Working…"
        color: page.t.muted
        font.pixelSize: Math.round(10 * t.fontScale)
        textFormat: Text.PlainText
      }
    }

    Row {
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      spacing: 6

      DnButton {
      theme: page.theme
        width: 92
        height: 24
        radius: 12
        fillColor: page.t.hover
        hoverColor: page.t.selected
        pressColor: page.t.pressed
        enabled: !page.busy
        onClicked: page.openOverlay()
        Face {
          anchors.centerIn: parent
          text: "Open Omarchy"
          color: page.t.text
          font.pixelSize: Math.round(10 * t.fontScale)
          font.weight: Font.DemiBold
        }
      }

      DnButton {
      theme: page.theme
        width: 62
        height: 24
        radius: 12
        fillColor: page.t.selected
        hoverColor: page.t.selected
        pressColor: page.t.pressed
        enabled: page.canClear
        onClicked: page.clearAll()
        Face {
          anchors.centerIn: parent
          text: "Clear all"
          color: page.t.urgent
          font.pixelSize: Math.round(10 * t.fontScale)
          font.weight: Font.DemiBold
        }
      }
    }
  }

  Item {
    id: formRow
    x: 0
    y: 36
    width: page.width
    height: 30

    Rectangle {
      id: minutesBox
      x: 0
      y: 0
      width: 72
      height: 30
      radius: 10
      color: page.t.hover
      border.width: minutesInput.activeFocus ? 1 : 0
      border.color: page.t.focus

      Face {
        anchors.left: parent.left
        anchors.leftMargin: 10
        anchors.verticalCenter: parent.verticalCenter
        visible: minutesInput.text.length === 0
        text: "Minutes"
        color: page.t.muted
        font.pixelSize: Math.round(11 * t.fontScale)
        textFormat: Text.PlainText
      }
      TextInput {
        id: minutesInput
        anchors.fill: parent
        anchors.leftMargin: 10
        anchors.rightMargin: 10
        verticalAlignment: TextInput.AlignVCenter
        color: page.t.text
        font.family: page.inputFont
        font.pixelSize: Math.round(12 * t.fontScale)
        selectionColor: page.t.accent
        selectedTextColor: page.t.accentText
        clip: true
        maximumLength: 6
        inputMethodHints: Qt.ImhDigitsOnly
        onTextChanged: page.minutesText = text
        onAccepted: page.create(page.minutesText, page.messageText)
      }
    }

    Rectangle {
      id: messageBox
      x: 80
      y: 0
      width: Math.max(80, page.width - 80 - 62 - 8)
      height: 30
      radius: 10
      color: page.t.hover
      border.width: messageInput.activeFocus ? 1 : 0
      border.color: page.t.focus

      Face {
        anchors.left: parent.left
        anchors.leftMargin: 10
        anchors.verticalCenter: parent.verticalCenter
        visible: messageInput.text.length === 0
        text: "Message (optional)"
        color: page.t.muted
        font.pixelSize: Math.round(11 * t.fontScale)
        textFormat: Text.PlainText
      }
      TextInput {
        id: messageInput
        anchors.fill: parent
        anchors.leftMargin: 10
        anchors.rightMargin: 10
        verticalAlignment: TextInput.AlignVCenter
        color: page.t.text
        font.family: page.inputFont
        font.pixelSize: Math.round(12 * t.fontScale)
        selectionColor: page.t.accent
        selectedTextColor: page.t.accentText
        clip: true
        maximumLength: Reminders.MAX_MESSAGE
        onTextChanged: page.messageText = text
        onAccepted: page.create(page.minutesText, page.messageText)
      }
    }

    DnButton {
      theme: page.theme
      x: page.width - 62
      y: 0
      width: 62
      height: 30
      radius: 10
      fillColor: page.t.accent
      hoverColor: page.t.accentHover
      pressColor: page.t.accentPressed
      enabled: !page.busy
      onClicked: page.create(page.minutesText, page.messageText)
      Face {
        anchors.centerIn: parent
        text: "Add"
        color: page.t.accentText
        font.pixelSize: Math.round(11 * t.fontScale)
        font.weight: Font.DemiBold
      }
    }
  }

  Rectangle {
    id: errorBanner
    x: 0
    y: 76
    width: page.width
    height: errorFace.height + 16
    radius: 10
    visible: page.error !== ""
    color: page.t.surface
    border.width: 1
    border.color: page.t.urgent

    Face {
      id: errorFace
      x: 10
      y: 8
      width: page.width - 20
      text: page.error
      color: page.t.urgent
      font.pixelSize: Math.round(11 * t.fontScale)
      font.weight: Font.Medium
      textFormat: Text.PlainText
      wrapMode: Text.Wrap
    }
  }

  readonly property real listY: 76 + (errorBanner.visible ? errorBanner.height + 10 : 0)

  Item {
    id: listPane
    x: 0
    y: page.listY
    width: page.width
    height: Math.max(0, page.height - page.listY)

    Face {
      id: clearHint
      visible: page.loaded && page.rows.length > 0 && page.error === ""
      text: "omarchy-reminder clears every pending reminder at once; individual cancel is not available"
      color: page.t.muted
      font.pixelSize: Math.round(9 * t.fontScale)
      textFormat: Text.PlainText
      elide: Text.ElideRight
      width: parent.width
      y: 0
    }

    Flickable {
      id: rowsFlick
      x: 0
      y: clearHint.visible ? 18 : 0
      width: parent.width
      height: Math.max(0, parent.height - (clearHint.visible ? 18 : 0))
      visible: page.loaded && page.rows.length > 0
      contentWidth: width
      contentHeight: rowsColumn.height
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      interactive: contentHeight > height

      WheelHandler {
        acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
        onWheel: function(event) {
          var maxY = Math.max(0, rowsFlick.contentHeight - rowsFlick.height)
          rowsFlick.contentY = Math.max(0, Math.min(maxY, rowsFlick.contentY - event.angleDelta.y / 2))
        }
      }

      Column {
        id: rowsColumn
        width: rowsFlick.width
        spacing: 4

        Repeater {
          model: page.rows

          Rectangle {
            id: rowCard
            required property var modelData
            readonly property string title: String(rowCard.modelData.title || Reminders.DEFAULT_TITLE)
            readonly property string detail: {
              var m = String(rowCard.modelData.message || "")
              var at = String(rowCard.modelData.atTime || "")
              if (m !== "" && m !== rowCard.title) return at !== "" ? m + " · " + at : m
              var mins = Number(rowCard.modelData.minutes) || 0
              var base = mins > 0 ? mins + " min" : ""
              if (base !== "" && at !== "") return base + " · " + at
              return at !== "" ? at : base
            }
            width: rowsColumn.width
            height: 46
            radius: 10
            color: page.t.hover

            Rectangle {
              x: 10
              y: 11
              width: 3
              height: 24
              radius: 1.5
              color: page.t.accent
            }

            Column {
              x: 22
              width: Math.max(40, rowCard.width - 22 - 66)
              anchors.verticalCenter: parent.verticalCenter
              spacing: 1

              Face {
                width: parent.width
                text: rowCard.title
                color: page.t.text
                font.pixelSize: Math.round(12 * t.fontScale)
                font.weight: Font.DemiBold
                textFormat: Text.PlainText
                elide: Text.ElideRight
                maximumLineCount: 1
              }
              Face {
                visible: rowCard.detail !== ""
                width: parent.width
                text: rowCard.detail
                color: page.t.muted
                font.pixelSize: Math.round(10 * t.fontScale)
                textFormat: Text.PlainText
                elide: Text.ElideRight
                maximumLineCount: 1
              }
            }

            Face {
              anchors.right: parent.right
              anchors.rightMargin: 12
              anchors.verticalCenter: parent.verticalCenter
              text: page._remainingText(rowCard.modelData)
              color: page.t.text
              font.pixelSize: Math.round(11 * t.fontScale)
              font.weight: Font.DemiBold
              textFormat: Text.PlainText
            }
          }
        }
      }
    }

    EmptyState {
      theme: page.theme
      anchors.fill: parent
      visible: !page.loaded && page.error === ""
      icon: "timer"
      title: "Loading reminders…"
      hint: ""
    }

    EmptyState {
      theme: page.theme
      anchors.fill: parent
      visible: page.loaded && page.rows.length === 0 && page.error === ""
      icon: "timer"
      title: "No reminders"
      hint: "Add a reminder or open Omarchy's overlay"
    }
  }
}

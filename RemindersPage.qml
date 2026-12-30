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
      x: 0
      y: 2
      width: 54
      height: 24
      radius: 8
      fillColor: Qt.rgba(1, 1, 1, 0.07)
      hoverColor: Qt.rgba(1, 1, 1, 0.13)
      pressColor: Qt.rgba(1, 1, 1, 0.18)
      onClicked: page.backRequested()
      Row {
        anchors.centerIn: parent
        spacing: 3
        Face {
          anchors.verticalCenter: parent.verticalCenter
          text: "‹"
          color: "white"
          font.pixelSize: 14
        }
        Face {
          anchors.verticalCenter: parent.verticalCenter
          text: "Back"
          color: "white"
          font.pixelSize: 11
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
        color: "white"
        font.pixelSize: 13
        font.weight: Font.DemiBold
        textFormat: Text.PlainText
      }
      Face {
        anchors.verticalCenter: parent.verticalCenter
        visible: page.loaded && page.error === ""
        text: page.entry.label
        color: "white"
        opacity: 0.48
        font.pixelSize: 10
        font.weight: Font.Medium
        textFormat: Text.PlainText
      }
      Face {
        anchors.verticalCenter: parent.verticalCenter
        visible: page.busy
        text: "Working…"
        color: "white"
        opacity: 0.6
        font.pixelSize: 10
        textFormat: Text.PlainText
      }
    }

    Row {
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      spacing: 6

      DnButton {
        width: 92
        height: 24
        radius: 12
        fillColor: Qt.rgba(1, 1, 1, 0.08)
        hoverColor: Qt.rgba(1, 1, 1, 0.15)
        pressColor: Qt.rgba(1, 1, 1, 0.2)
        enabled: !page.busy
        onClicked: page.openOverlay()
        Face {
          anchors.centerIn: parent
          text: "Open Omarchy"
          color: "white"
          font.pixelSize: 10
          font.weight: Font.DemiBold
        }
      }

      DnButton {
        width: 62
        height: 24
        radius: 12
        fillColor: Qt.rgba(1, 0.32, 0.28, 0.28)
        hoverColor: Qt.rgba(1, 0.32, 0.28, 0.38)
        pressColor: Qt.rgba(1, 0.32, 0.28, 0.48)
        enabled: page.canClear
        onClicked: page.clearAll()
        Face {
          anchors.centerIn: parent
          text: "Clear all"
          color: "white"
          font.pixelSize: 10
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
      color: Qt.rgba(1, 1, 1, 0.06)
      border.width: minutesInput.activeFocus ? 1 : 0
      border.color: Qt.rgba(1, 1, 1, 0.28)

      Face {
        anchors.left: parent.left
        anchors.leftMargin: 10
        anchors.verticalCenter: parent.verticalCenter
        visible: minutesInput.text.length === 0
        text: "Minutes"
        color: "white"
        opacity: 0.32
        font.pixelSize: 11
        textFormat: Text.PlainText
      }
      TextInput {
        id: minutesInput
        anchors.fill: parent
        anchors.leftMargin: 10
        anchors.rightMargin: 10
        verticalAlignment: TextInput.AlignVCenter
        color: "white"
        font.family: page.inputFont
        font.pixelSize: 12
        selectionColor: "#0a84ff"
        selectedTextColor: "white"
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
      color: Qt.rgba(1, 1, 1, 0.06)
      border.width: messageInput.activeFocus ? 1 : 0
      border.color: Qt.rgba(1, 1, 1, 0.28)

      Face {
        anchors.left: parent.left
        anchors.leftMargin: 10
        anchors.verticalCenter: parent.verticalCenter
        visible: messageInput.text.length === 0
        text: "Message (optional)"
        color: "white"
        opacity: 0.32
        font.pixelSize: 11
        textFormat: Text.PlainText
      }
      TextInput {
        id: messageInput
        anchors.fill: parent
        anchors.leftMargin: 10
        anchors.rightMargin: 10
        verticalAlignment: TextInput.AlignVCenter
        color: "white"
        font.family: page.inputFont
        font.pixelSize: 12
        selectionColor: "#0a84ff"
        selectedTextColor: "white"
        clip: true
        maximumLength: Reminders.MAX_MESSAGE
        onTextChanged: page.messageText = text
        onAccepted: page.create(page.minutesText, page.messageText)
      }
    }

    DnButton {
      x: page.width - 62
      y: 0
      width: 62
      height: 30
      radius: 10
      fillColor: "white"
      hoverColor: "#e6e6e6"
      pressColor: "#cccccc"
      enabled: !page.busy
      onClicked: page.create(page.minutesText, page.messageText)
      Face {
        anchors.centerIn: parent
        text: "Add"
        color: "black"
        font.pixelSize: 11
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
    color: Qt.rgba(1, 0.26, 0.22, 0.16)
    border.width: 1
    border.color: Qt.rgba(1, 0.4, 0.36, 0.34)

    Face {
      id: errorFace
      x: 10
      y: 8
      width: page.width - 20
      text: page.error
      color: "#ff8a80"
      font.pixelSize: 11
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
      color: "white"
      opacity: 0.34
      font.pixelSize: 9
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
            color: Qt.rgba(1, 1, 1, 0.055)

            Rectangle {
              x: 10
              y: 11
              width: 3
              height: 24
              radius: 1.5
              color: "#0a84ff"
            }

            Column {
              x: 22
              width: Math.max(40, rowCard.width - 22 - 66)
              anchors.verticalCenter: parent.verticalCenter
              spacing: 1

              Face {
                width: parent.width
                text: rowCard.title
                color: "white"
                font.pixelSize: 12
                font.weight: Font.DemiBold
                textFormat: Text.PlainText
                elide: Text.ElideRight
                maximumLineCount: 1
              }
              Face {
                visible: rowCard.detail !== ""
                width: parent.width
                text: rowCard.detail
                color: "white"
                opacity: 0.52
                font.pixelSize: 10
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
              color: "white"
              opacity: 0.82
              font.pixelSize: 11
              font.weight: Font.DemiBold
              textFormat: Text.PlainText
            }
          }
        }
      }
    }

    EmptyState {
      anchors.fill: parent
      visible: !page.loaded && page.error === ""
      icon: "timer"
      title: "Loading reminders…"
      hint: ""
    }

    EmptyState {
      anchors.fill: parent
      visible: page.loaded && page.rows.length === 0 && page.error === ""
      icon: "timer"
      title: "No reminders"
      hint: "Add a reminder or open Omarchy's overlay"
    }
  }
}

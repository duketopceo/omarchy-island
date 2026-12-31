import QtQuick 6.11
import "Record.js" as Record

// Expanded screen-recording live activity. The stop button calls Omarchy's
// real recording helper; elapsed time comes from the recorder's start stamp.
Item {
  id: view
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups
  property var island: null
  property real notchHeight: 32
  readonly property real topInset: view.notchHeight + 8
  Theme { id: defaultTheme }
  readonly property real elapsedMs: view.island
    ? Record.elapsedMs(view.island.recordingState, view.island.timerNow, view.island.recordingState.since) : 0

  Rectangle {
    id: dot
    x: 45
    y: view.topInset + 5
    width: 14; height: 14; radius: 7
    color: view.t.urgent
    SequentialAnimation on opacity {
      loops: Animation.Infinite
      NumberAnimation { from: 0.35; to: 1; duration: 650; easing.type: Easing.InOutSine }
      NumberAnimation { from: 1; to: 0.35; duration: 650; easing.type: Easing.InOutSine }
      running: view.visible
    }
  }
  Face {
    x: 45 + 14 + 6
    y: view.topInset + 1
    text: Record.clock(view.elapsedMs)
    color: view.t.urgent
    font.pixelSize: Math.round(16 * t.fontScale)
    font.weight: Font.Medium
    font.features: ({ "tnum": 1 })
  }
  Face {
    x: 45
    y: view.topInset + 24
    text: "Screen Recording"
    color: view.t.text
    font.pixelSize: Math.round(16 * t.fontScale)
    font.weight: Font.Medium
  }
  DnButton {
    x: view.width - 38 - width
    y: view.topInset
    width: 46; height: 46; radius: 23
    theme: view.theme
    fillColor: view.t.hover
    hoverColor: view.t.selected
    pressColor: view.t.pressed
    Rectangle {
      anchors.fill: parent
      radius: 23
      color: "transparent"
      border.color: view.t.text
      border.width: 2.5
    }
    Rectangle {
      anchors.centerIn: parent
      width: 18; height: 18; radius: 4
      color: view.t.urgent
    }
    onClicked: if (view.island) view.island.stopRecording()
  }
}

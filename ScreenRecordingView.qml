import QtQuick 6.11
import "Record.js" as Record

// Expanded screen-recording live activity. The stop button calls Omarchy's
// real recording helper; elapsed time comes from the recorder's start stamp.
Item {
  id: view
  property var island: null
  property real notchHeight: 32
  readonly property real topInset: view.notchHeight + 8
  readonly property real elapsedMs: view.island
    ? Record.elapsedMs(view.island.recordingState, view.island.timerNow, view.island.recordingState.since) : 0

  Rectangle {
    id: dot
    x: 45
    y: view.topInset + 5
    width: 14; height: 14; radius: 7
    color: "#ff3b30"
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
    color: "#ff453a"
    font.pixelSize: 16
    font.weight: Font.Medium
    font.features: ({ "tnum": 1 })
  }
  Face {
    x: 45
    y: view.topInset + 24
    text: "Screen Recording"
    color: "white"
    font.pixelSize: 16
    font.weight: Font.Medium
  }
  DnButton {
    x: view.width - 38 - width
    y: view.topInset
    width: 46; height: 46; radius: 23
    fillColor: Qt.rgba(0, 0, 0, 0.4)
    hoverColor: Qt.rgba(1, 1, 1, 0.10)
    pressColor: Qt.rgba(1, 1, 1, 0.16)
    Rectangle {
      anchors.fill: parent
      radius: 23
      color: "transparent"
      border.color: "white"
      border.width: 2.5
    }
    Rectangle {
      anchors.centerIn: parent
      width: 18; height: 18; radius: 4
      color: "#ff3b30"
    }
    onClicked: if (view.island) view.island.stopRecording()
  }
}

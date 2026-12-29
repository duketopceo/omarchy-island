import QtQuick 6.11
import "Timer.js" as TimerLogic

// Expanded local timer: pause/resume and stop on the left, orange label and
// large countdown on the right. Real wall-clock state comes from Island.qml.
Item {
  id: view
  property var island: null
  property real notchHeight: 32
  readonly property string phase: view.island ? String(view.island.timerState.phase || "idle") : "idle"
  readonly property real remaining: view.island ? TimerLogic.remainingSec(view.island.timerState, view.island.timerNow)
                                               : 0
  readonly property real total: view.island ? Number(view.island.timerState.total) || 0 : 0
  readonly property bool hasHours: view.total >= 3600
  readonly property real topInset: view.notchHeight + 8

  Row {
    x: 32
    y: view.topInset
    spacing: 10
    DnButton {
      width: 45; height: 45; radius: 22.5
      fillColor: Qt.rgba(1.0, 0.624, 0.039, 0.30)
      hoverColor: Qt.rgba(1.0, 0.624, 0.039, 0.42)
      pressColor: Qt.rgba(1.0, 0.624, 0.039, 0.52)
      enabled: view.phase === "running" || view.phase === "paused"
      onClicked: if (view.island) view.island.timerToggle()
      NotchIcon {
        anchors.centerIn: parent
        width: 21; height: 21
        name: view.phase === "running" ? "pause" : "play"
        color: "#ff9f0a"
      }
    }
    DnButton {
      width: 45; height: 45; radius: 22.5
      fillColor: Qt.rgba(1, 1, 1, 0.18)
      hoverColor: Qt.rgba(1, 1, 1, 0.28)
      pressColor: Qt.rgba(1, 1, 1, 0.36)
      onClicked: if (view.island) view.island.timerStop()
      NotchIcon { anchors.centerIn: parent; width: 19; height: 19; name: "close"; color: Qt.rgba(1, 1, 1, 0.85) }
    }
  }

  Row {
    anchors.right: parent.right
    anchors.rightMargin: 38
    y: view.topInset + 4
    spacing: 8
    Face {
      text: "Timer"
      color: "#ff9f0a"
      font.pixelSize: 14
      font.weight: Font.Medium
      anchors.baseline: clockText.baseline
    }
    Face {
      id: clockText
      text: TimerLogic.clock(view.remaining)
      color: "#ff9f0a"
      font.pixelSize: view.hasHours ? 26 : 36
      font.weight: Font.Light
      font.features: ({ "tnum": 1 })
    }
  }
}

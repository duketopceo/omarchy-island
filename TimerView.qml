import QtQuick 6.11
import "Timer.js" as TimerLogic

// Expanded local timer: pause/resume and stop on the left, orange label and
// large countdown on the right. Real wall-clock state comes from Island.qml.
Item {
  id: view
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups
  property var island: null
  property real notchHeight: 32
  readonly property string phase: view.island ? String(view.island.timerState.phase || "idle") : "idle"
  readonly property real remaining: view.island ? TimerLogic.remainingSec(view.island.timerState, view.island.timerNow)
                                               : 0
  readonly property real total: view.island ? Number(view.island.timerState.total) || 0 : 0
  readonly property bool hasHours: view.total >= 3600
  readonly property real topInset: view.notchHeight + 8
  Theme { id: defaultTheme }

  Row {
    x: 32
    y: view.topInset
    spacing: 10
    DnButton {
      width: 45; height: 45; radius: 22.5
      theme: view.theme
      fillColor: view.t.selected
      hoverColor: view.t.hover
      pressColor: view.t.pressed
      enabled: view.phase === "running" || view.phase === "paused"
      onClicked: if (view.island) view.island.timerToggle()
      NotchIcon {
        anchors.centerIn: parent
        width: 21; height: 21
        name: view.phase === "running" ? "pause" : "play"
        color: view.t.warning
      }
    }
    DnButton {
      width: 45; height: 45; radius: 22.5
      theme: view.theme
      fillColor: view.t.hover
      hoverColor: view.t.selected
      pressColor: view.t.pressed
      onClicked: if (view.island) view.island.timerStop()
      NotchIcon { anchors.centerIn: parent; width: 19; height: 19; name: "close"; color: view.t.text; theme: view.theme }
    }
  }

  Row {
    anchors.right: parent.right
    anchors.rightMargin: 38
    y: view.topInset + 4
    spacing: 8
    Face {
      text: "Timer"
      color: view.t.warning
      font.pixelSize: Math.round(14 * t.fontScale)
      font.weight: Font.Medium
      anchors.baseline: clockText.baseline
    }
    Face {
      id: clockText
      text: TimerLogic.clock(view.remaining)
      color: view.t.warning
      font.pixelSize: view.hasHours ? 26 : 36
      font.weight: Font.Light
      font.features: ({ "tnum": 1 })
    }
  }
}

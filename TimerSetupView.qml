import QtQuick 6.11
import Quickshell
import "Timer.js" as TimerLogic

// Timer setup ruler from DynamicNotch: a centered tick scale, drag/wheel
// scrolling, selected value in orange, and real Start / Resume / Stop actions.
Item {
  id: view
  property var island: null
  property real cameraWidth: 186
  property real notchHeight: 32
  property int selectedIndex: 20
  property real dragStartIndex: 20
  property real dragStartX: 0
  readonly property real topInset: view.notchHeight + 14
  readonly property real side: 46
  readonly property real rulerW: width - side * 2
  readonly property real tickStep: 9
  readonly property int seconds: TimerLogic.indexToSeconds(view.selectedIndex)
  readonly property string phase: view.island ? String(view.island.timerState.phase || "idle") : "idle"
  readonly property bool active: phase === "running" || phase === "paused"

  function clampIndex(i) { return Math.max(1, Math.min(TimerLogic.MAX_INDEX, Math.round(i))) }
  function nudge(delta) { view.selectedIndex = view.clampIndex(view.selectedIndex + delta) }

  Component.onCompleted: {
    if (view.island) view.island.refreshAudio()
    if (view.island && view.island.timerState.total > 0)
      view.selectedIndex = TimerLogic.secondsToIndex(view.island.timerState.total)
  }
  Connections {
    target: view.island
    function onTimerStateChanged() {
      if (!view.island) return
      if (view.island.timerState.total > 0 && view.island.timerState.phase !== "idle")
        view.selectedIndex = TimerLogic.secondsToIndex(view.island.timerState.total)
    }
  }

  Item {
    id: ruler
    x: view.side
    y: view.topInset
    width: view.rulerW
    height: 60
    clip: true

    Repeater {
      model: 33
      Item {
        required property int index
        readonly property int k: view.selectedIndex - 16 + index
        readonly property real dist: Math.abs(k - view.selectedIndex)
        readonly property bool visibleTick: k >= 0 && k <= TimerLogic.MAX_INDEX
        readonly property string label: TimerLogic.tickLabel(k)
        x: ruler.width / 2 + (k - view.selectedIndex) * view.tickStep
        visible: visibleTick
        opacity: Math.max(0.12, 1 - dist / 18)
        width: 1

        Face {
          visible: parent.label !== "" && parent.x >= 16 && parent.x <= ruler.width - 16
          anchors.horizontalCenter: parent.horizontalCenter
          y: 0
          text: parent.label
          color: parent.k === view.selectedIndex ? "#ff9f0a" : Qt.rgba(1.0, 0.624, 0.039, 0.82)
          font.pixelSize: 14
          font.weight: Font.DemiBold
          font.features: ({ "tnum": 1 })
        }
        Rectangle {
          anchors.horizontalCenter: parent.horizontalCenter
          y: 23
          width: parent.k === view.selectedIndex ? 3 : 2.5
          height: parent.k === view.selectedIndex ? 33 : 31
          radius: width / 2
          color: "#ff9f0a"
        }
      }
    }

    MouseArea {
      anchors.fill: parent
      hoverEnabled: true
      acceptedButtons: Qt.LeftButton
      cursorShape: Qt.PointingHandCursor
      preventStealing: true
      onPressed: function(mouse) {
        view.dragStartIndex = view.selectedIndex
        view.dragStartX = mouse.x
      }
      onPositionChanged: function(mouse) {
        if (!pressed) return
        var delta = (view.dragStartX - mouse.x) / view.tickStep
        view.selectedIndex = view.clampIndex(view.dragStartIndex + delta)
      }
      onReleased: view.dragStartIndex = view.selectedIndex
      onWheel: function(wheel) {
        var step = wheel.angleDelta.y > 0 ? 1 : -1
        view.nudge(step)
        wheel.accepted = true
      }
    }
  }

  Canvas {
    x: view.side + (view.rulerW - 11) / 2
    y: view.topInset + 54
    width: 11
    height: 8
    onPaint: {
      var ctx = getContext("2d")
      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = "#ff9f0a"
      ctx.beginPath()
      ctx.moveTo(width / 2, 0)
      ctx.lineTo(width, height)
      ctx.lineTo(0, height)
      ctx.closePath()
      ctx.fill()
    }
  }

  DnButton {
    x: view.side
    y: view.height - 47
    width: view.active ? 100 : (view.phase === "paused" ? 100 : 120)
    height: 40
    radius: 20
    fillColor: view.phase === "running" ? Qt.rgba(1.0, 0.231, 0.188, 0.24)
              : (view.phase === "paused" ? Qt.rgba(0.204, 0.78, 0.349, 0.24)
                                         : Qt.rgba(1.0, 0.624, 0.039, 0.18))
    hoverColor: view.phase === "running" ? Qt.rgba(1.0, 0.231, 0.188, 0.36)
              : (view.phase === "paused" ? Qt.rgba(0.204, 0.78, 0.349, 0.36)
                                         : Qt.rgba(1.0, 0.624, 0.039, 0.30))
    pressColor: view.phase === "running" ? Qt.rgba(1.0, 0.231, 0.188, 0.46)
              : (view.phase === "paused" ? Qt.rgba(0.204, 0.78, 0.349, 0.46)
                                         : Qt.rgba(1.0, 0.624, 0.039, 0.40))
    onClicked: {
      if (!view.island) return
      if (view.phase === "running") view.island.timerStop()
      else if (view.phase === "paused") view.island.timerToggle()
      else view.island.timerStart(view.seconds)
    }
    Face {
      anchors.centerIn: parent
      text: view.phase === "running" ? "Stop" : (view.phase === "paused" ? "Resume" : "Start Timer")
      color: view.phase === "running" ? "#ff3b30" : (view.phase === "paused" ? "#34c759" : "#ff9f0a")
      font.pixelSize: 15
      font.weight: Font.DemiBold
    }
  }

  Face {
    anchors.right: parent.right
    anchors.rightMargin: view.side
    y: view.height - 52
    text: TimerLogic.clock(view.seconds)
    color: "#ff9f0a"
    font.pixelSize: 36
    font.weight: Font.Light
    font.features: ({ "tnum": 1 })
  }
}

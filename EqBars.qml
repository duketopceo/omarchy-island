import QtQuick 6.11
import qs.Commons as Commons

// Six art-tinted bars, DynamicNotch's Now Playing equalizer. Bars are capsules
// scaled around their centers; paused (or reduced motion) they rest as dots.
Item {
  id: eq
  property bool playing: false
  property var palette: null
  property real barWidth: 2.1
  property real barHeight: 18
  property real gap: 1.8
  readonly property bool moving: eq.playing && eq.visible && Commons.Style.duration(300) > 0
  readonly property var profiles: [
    [0.42, 0.82, 0.38, 1.0, 0.55, 0.31],
    [0.78, 0.35, 0.95, 0.48, 0.86, 0.42],
    [0.36, 0.70, 1.0, 0.40, 0.68, 0.33],
    [0.62, 0.32, 0.78, 0.52, 0.34, 0.92],
    [0.92, 0.50, 0.44, 0.84, 0.39, 0.63],
    [0.46, 0.88, 0.53, 0.32, 0.73, 0.45]
  ]
  implicitWidth: 6 * eq.barWidth + 5 * eq.gap
  implicitHeight: eq.barHeight

  function mixColor(i) {
    var p = eq.palette
    if (!p) return Qt.rgba(1, 1, 1, 0.8)
    var t = i / 5
    var hi = p.highlight, lo = p.base
    var dh = hi.h - lo.h
    if (dh > 0.5) dh -= 1
    if (dh < -0.5) dh += 1
    var h = (lo.h + dh * t + 1) % 1
    return Qt.hsla(h, lo.s + (hi.s - lo.s) * t, lo.l + (hi.l - lo.l) * t, lo.a + (hi.a - lo.a) * t)
  }

  Repeater {
    model: 6
    Item {
      id: slot
      required property int index
      x: slot.index * (eq.barWidth + eq.gap)
      y: (eq.barHeight - height) / 2
      width: eq.barWidth
      height: eq.barHeight
      Rectangle {
        id: bar
        property real wave: 0.6
        anchors.fill: parent
        radius: eq.barWidth / 2
        color: eq.mixColor(slot.index)
        opacity: eq.palette && eq.palette.dark ? 0.96 : 0.92
        transform: Scale {
          origin.x: bar.width / 2
          origin.y: bar.height / 2
          xScale: 1
          yScale: eq.playing ? bar.wave : Math.max(0.08, eq.barWidth / Math.max(1, eq.barHeight))
          Behavior on yScale { enabled: !eq.moving; NumberAnimation { duration: Commons.Style.duration(200) } }
        }
      }
      SequentialAnimation {
        running: eq.moving
        loops: Animation.Infinite
        alwaysRunToEnd: false
        NumberAnimation { target: bar; property: "wave"; to: eq.profiles[slot.index][0]; duration: 160; easing.type: Easing.InOutSine }
        NumberAnimation { target: bar; property: "wave"; to: eq.profiles[slot.index][1]; duration: 210; easing.type: Easing.InOutSine }
        NumberAnimation { target: bar; property: "wave"; to: eq.profiles[slot.index][2]; duration: 180; easing.type: Easing.InOutSine }
        NumberAnimation { target: bar; property: "wave"; to: eq.profiles[slot.index][3]; duration: 250; easing.type: Easing.InOutSine }
        NumberAnimation { target: bar; property: "wave"; to: eq.profiles[slot.index][4]; duration: 190; easing.type: Easing.InOutSine }
        NumberAnimation { target: bar; property: "wave"; to: eq.profiles[slot.index][5]; duration: 210; easing.type: Easing.InOutSine }
      }
    }
  }
  onPlayingChanged: if (!eq.playing) for (var i = 0; i < children.length; i++) {
    var c = children[i]
    if (c && c.children && c.children[0]) c.children[0].wave = 0.4
  }
}

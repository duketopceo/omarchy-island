import QtQuick 6.11
import qs.Commons as Commons
import "Privacy.js" as Privacy
import "Presentation.js" as Presentation
import "Palette.js" as Palette
import "Record.js" as Record
import "Clock.js" as Clock
import "Notch.js" as Notch

// DynamicNotch compact surface on the black notch: idle and Now Playing keep
// the clock in the left ear. Idle pairs it with the date on the right; Now
// Playing pairs it with artwork and art-tinted bars. HUD shows its icon and
// level bar; timer shows a countdown ring and label; screen recording shows a
// live red dot and clock. Privacy dots sit beside the camera in a reserved slot.
Item {
  id: pill

  property date now: new Date()
  property int earWidth:0
  property int textWidth:0
  property int dotSlot:0
  property int cameraWidth:186
  property bool hasCutout:true
  property color tint: Commons.Color.accent
  property var artColors: []
  property var topActivity:null
  property bool micInUse:false
  property bool cameraInUse:false
  readonly property var eqPalette: Palette.equalizer(pill.artColors)
  readonly property string aid: pill.topActivity ? String(pill.topActivity.id || "") : ""
  readonly property bool mediaTop: pill.aid === "media"
  readonly property bool idleTop: pill.aid === ""
  readonly property string clockText: Clock.time(pill.now)
  readonly property string dateText: Clock.date(pill.now)
  readonly property int pad: 6
  readonly property real leftW: pill.hasCutout ? pill.earWidth : Math.max(0, (pill.width - 32) / 2)
  readonly property real rightW: pill.hasCutout ? pill.earWidth : Math.max(0, (pill.width - 32) / 2)
  readonly property real rightEdge: pill.width - (pill.hasCutout ? 0 : 16)
  readonly property real rightUsable: Math.max(0, pill.rightW - pill.dotSlot)
  readonly property real trailingPad: Notch.TRAIL_PAD
  property real blink: 1

  // Right-ear content sits 16 px inside the pill edge, matching DynamicNotch's
  // trailing compact inset. Notchless screens keep the centered ear layout.
  function rightContentX(itemWidth) {
    if (pill.hasCutout) return Math.max(0, pill.rightEdge - pill.trailingPad - itemWidth)
    return pill.rightEdge - pill.rightUsable + Math.max(0, (pill.rightUsable - itemWidth) / 2)
  }

  SequentialAnimation on blink {
    loops: Animation.Infinite
    running: pill.visible && pill.aid === "screenrecording"
    NumberAnimation { from: 0.35; to: 1; duration: 650; easing.type: Easing.InOutSine }
    NumberAnimation { from: 1; to: 0.35; duration: 650; easing.type: Easing.InOutSine }
  }

  // ---- clock: fixed in the left ear, even while media is playing ----
  Face {
    visible: pill.idleTop || pill.mediaTop
    x: pill.hasCutout ? Math.max(0, (pill.leftW - width) / 2) : 16
    anchors.verticalCenter: parent.verticalCenter
    text: pill.clockText
    color: "white"
    font.pixelSize: 14
    font.weight: Font.Medium
    font.features: ({ "tnum": 1 })
  }

  // ---- idle date ----
  Face {
    visible: pill.idleTop
    x: pill.rightContentX(width)
    anchors.verticalCenter: parent.verticalCenter
    text: pill.dateText
    color: Qt.rgba(1, 1, 1, 0.66)
    font.pixelSize: 12
    font.weight: Font.Medium
  }

  // ---- Now Playing artwork and equalizer ----
  Item {
    id: mediaCluster
    visible: pill.mediaTop
    x: pill.rightContentX(width)
    anchors.verticalCenter: parent.verticalCenter
    width: pill.dotSlot > 0 ? pillEq.implicitWidth : mediaArt.width + 4 + pillEq.implicitWidth
    height: 22
    ArtImage {
      id: mediaArt
      visible: pill.dotSlot === 0
      anchors.verticalCenter: parent.verticalCenter
      width: 22
      height: 22
      radius: 5
      ink: Qt.rgba(1, 1, 1, 0.9)
      glyphSize: 13
      source: pill.mediaTop ? String(pill.topActivity.art || "") : ""
    }
    EqBars {
      id: pillEq
      x: mediaArt.visible ? mediaArt.width + 4 : 0
      anchors.verticalCenter: parent.verticalCenter
      barWidth: 2.1
      gap: 1.8
      barHeight: 18
      height: 18
      playing: pill.mediaTop && pill.topActivity.playing === true
      palette: pill.eqPalette
    }
  }

  // ---- HUD ----
  NotchIcon {
    visible: pill.aid === "hud"
    x: pill.hasCutout ? Math.max(0, (pill.leftW - width) / 2) : 16
    anchors.verticalCenter: parent.verticalCenter
    width: 18; height: 18
    name: pill.topActivity && pill.topActivity.kind === "brightness" ? "brightness" : "volume"
    color: "white"
  }
  Rectangle {
    visible: pill.aid === "hud"
    x: pill.rightEdge - pill.rightW + Math.round((pill.rightUsable - width) / 2)
    anchors.verticalCenter: parent.verticalCenter
    width: 50; height: 6; radius: 3
    color: Qt.rgba(1, 1, 1, 0.16)
    readonly property real level: pill.topActivity ? Math.max(0, Math.min(1, Number(pill.topActivity.level) || 0)) : 0
    Rectangle {
      width: parent.width * parent.level
      height: parent.height
      radius: parent.radius
      color: Qt.hsla(0.33 * (1 - parent.level), 0.86, 0.68, 1)
    }
  }

  // ---- Timer ----
  Canvas {
    id: timerRing
    visible: pill.aid === "timer"
    x: pill.hasCutout ? Math.max(0, (pill.leftW - width) / 2) : 16
    anchors.verticalCenter: parent.verticalCenter
    width: 18; height: 18
    property real fraction: pill.topActivity && pill.topActivity.timerTotal > 0
      ? Math.max(0, Math.min(1, Number(pill.topActivity.timerSeconds) / Number(pill.topActivity.timerTotal))) : 0
    onFractionChanged: requestPaint()
    onVisibleChanged: requestPaint()
    onPaint: {
      var ctx = getContext("2d")
      ctx.clearRect(0, 0, width, height)
      var r = width / 2 - 1.6
      ctx.lineWidth = 2.4
      ctx.lineCap = "round"
      ctx.strokeStyle = "rgba(255,159,10,0.28)"
      ctx.beginPath(); ctx.arc(width / 2, height / 2, r, 0, Math.PI * 2); ctx.stroke()
      if (timerRing.fraction > 0) {
        ctx.strokeStyle = "#ff9f0a"
        ctx.beginPath()
        ctx.arc(width / 2, height / 2, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * timerRing.fraction)
        ctx.stroke()
      }
    }
  }
  Face {
    visible: pill.aid === "timer"
    x: pill.rightEdge - pill.rightW + Math.max(0, (pill.rightUsable - width) / 2)
    anchors.verticalCenter: parent.verticalCenter
    text: pill.topActivity ? String(pill.topActivity.text || "") : ""
    color: "white"
    font.pixelSize: 14
    font.weight: Font.Medium
    font.features: ({ "tnum": 1 })
  }

  // ---- Screen Recording ----
  Rectangle {
    visible: pill.aid === "screenrecording"
    x: pill.hasCutout ? Math.round(pill.leftW / 2 - width / 2) : 18
    anchors.verticalCenter: parent.verticalCenter
    width: 14; height: 14; radius: 7
    color: "#ff3b30"
    opacity: pill.blink
  }
  Face {
    visible: pill.aid === "screenrecording"
    x: pill.rightEdge - pill.rightW + Math.max(0, (pill.rightUsable - width) / 2)
    anchors.verticalCenter: parent.verticalCenter
    text: pill.topActivity ? Record.clock(pill.topActivity.recordingMs || 0) : "00:00"
    color: "#ff453a"
    font.pixelSize: 14
    font.weight: Font.Medium
    font.features: ({ "tnum": 1 })
  }

  // ---- Charging / battery ----
  ChargingStatus {
    visible: pill.aid === "charging" || pill.aid === "battery"
    anchors.fill: parent
    title: pill.aid === "battery" ? (pill.topActivity ? String(pill.topActivity.card || "Battery") : "Battery") : "Charging"
    level: pill.topActivity ? Number(pill.topActivity.level) || (parseFloat(pill.topActivity.text) || 0) / 100 : 0
    percentText: pill.topActivity ? String(pill.topActivity.text || "") : ""
  }

  // ---- Bluetooth / calendar / reminder / shelf fallback ----
  NotchIcon {
    visible: pill.aid === "bluetooth"
    x: pill.hasCutout ? Math.max(0, (pill.leftW - width) / 2) : 16
    anchors.verticalCenter: parent.verticalCenter
    width: 18; height: 18
    name: "headphones"
    color: "white"
  }
  Face {
    visible: pill.aid !== "" && pill.aid !== "media" && pill.aid !== "hud" &&
             pill.aid !== "timer" && pill.aid !== "screenrecording" &&
             pill.aid !== "charging" && pill.aid !== "battery" && pill.aid !== "bluetooth"
    x: pill.hasCutout ? 10 : 16
    anchors.verticalCenter: parent.verticalCenter
    width: Math.max(0, pill.leftW - (pill.hasCutout ? 14 : 8))
    text: pill.topActivity ? String(pill.topActivity.card || pill.topActivity.text || "") : ""
    color: "white"
    font.pixelSize: 13
    font.weight: Font.Medium
    elide: Text.ElideRight
  }
  Face {
    visible: pill.aid !== "" && pill.aid !== "media" && pill.aid !== "hud" &&
             pill.aid !== "timer" && pill.aid !== "screenrecording" &&
             pill.aid !== "charging" && pill.aid !== "battery"
    x: pill.rightEdge - pill.rightW + Math.min(6, pill.rightUsable * 0.25)
    anchors.verticalCenter: parent.verticalCenter
    width: Math.max(0, pill.rightUsable - 12)
    text: pill.topActivity && pill.aid === "bluetooth"
      ? String(pill.topActivity.card || pill.topActivity.text || "")
      : (pill.topActivity ? String(pill.topActivity.text || "") : "")
    color: Qt.rgba(1, 1, 1, 0.86)
    font.pixelSize: 13
    font.weight: Font.Medium
    horizontalAlignment: Text.AlignRight
    elide: Text.ElideRight
  }

  // ---- privacy dots: camera then mic, beside the cutout ----
  Row {
    id: dots
    visible: pill.dotSlot > 0
    spacing: Presentation.DOT_GAP
    x: pill.hasCutout ? pill.width / 2 + pill.cameraWidth / 2 + Presentation.DOT_PAD : pill.width - 16 - Presentation.DOT_SLOT
    anchors.verticalCenter: parent.verticalCenter
    readonly property var base: ({ h: Commons.Color.urgent.hslHue, s: Commons.Color.urgent.hslSaturation, l: Commons.Color.urgent.hslLightness })
    Rectangle {
      visible: pill.cameraInUse
      width: Presentation.DOT_SIZE; height: Presentation.DOT_SIZE; radius: Presentation.DOT_SIZE / 2
      readonly property var hsl: Privacy.dotColor("camera", dots.base)
      color: Qt.hsla(hsl.h, hsl.s, hsl.l, 1)
    }
    Rectangle {
      visible: pill.micInUse
      width: Presentation.DOT_SIZE; height: Presentation.DOT_SIZE; radius: Presentation.DOT_SIZE / 2
      readonly property var hsl: Privacy.dotColor("mic", dots.base)
      color: Qt.hsla(hsl.h, hsl.s, hsl.l, 1)
    }
  }
}

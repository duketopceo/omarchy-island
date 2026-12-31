import QtQuick 6.11
import qs.Commons as Commons
import "Privacy.js" as Privacy
import "Presentation.js" as Presentation
import "Record.js" as Record
import "Clock.js" as Clock
import "Notch.js" as Notch

// DynamicNotch compact surface on the black notch: idle and Now Playing keep
// the clock in the left ear. Idle pairs it with the date on the right; Now
// Playing pairs it with artwork and art-tinted bars. HUD drops a short row
// below the notch with its icon and level bar; timer shows a countdown ring
// and label; screen recording shows a live red dot and clock. Privacy dots sit
// beside the camera in a reserved slot.
Item {
  id: pill
  property var theme: null
  readonly property var t: theme ? theme.bar : defaultTheme.bar

  property date now: new Date()
  property int bandHeight: 32
  property int earWidth:0
  property int textWidth:0
  property int dotSlot:0
  property int cameraWidth:186
  property bool hasCutout:true
  property var topActivity:null
  property bool micInUse:false
  property bool cameraInUse:false
  // Shared interactive volume/brightness HUD source (Island.hudSource).
  property var hud: null
  readonly property color timerTrack: pill.t.track
  readonly property color timerAccent: pill.t.warning
  readonly property color recordingAccent: pill.t.urgent
  readonly property var dotBase: pill.t.urgentHsl || ({ s: 0.55, l: 0.5 })
  Theme { id: defaultTheme }
  readonly property string aid: pill.topActivity ? String(pill.topActivity.id || "") : ""
  readonly property string hudKind: pill.aid === "hud" && pill.topActivity
    ? String(pill.topActivity.kind || "") : ""
  readonly property bool hudTop: pill.aid === "hud"
  readonly property bool hudNative: pill.hudTop && pill.topActivity && pill.topActivity.native === true
  readonly property bool hudHasBar: pill.hudTop && pill.topActivity && pill.topActivity.hasProgress === true
  readonly property string hudMessage: pill.hudTop && pill.topActivity ? String(pill.topActivity.message || "") : ""
  readonly property string hudGlyph: pill.hudTop && pill.topActivity ? String(pill.topActivity.glyph || "") : ""
  readonly property bool hudVolumeUsable: pill.hudTop && pill.hud &&
    pill.hud.effective === true && pill.hudKind === "volume" && pill.hud.volumeAvailable === true
  readonly property bool hudBrightnessUsable: pill.hudTop && pill.hud &&
    pill.hud.effective === true && pill.hudKind === "brightness" && pill.hud.brightnessAvailable === true
  readonly property bool hudUsable: pill.hudVolumeUsable || pill.hudBrightnessUsable
  readonly property string hudError: !pill.hud || !pill.hudTop || pill.hudNative ? ""
    : (pill.hudKind === "brightness" ? String(pill.hud.brightnessError || "")
      : (pill.hudKind === "volume" ? String(pill.hud.volumeError || "") : ""))
  readonly property string hudActualText: pill.topActivity ? String(pill.topActivity.text || "") : ""
  readonly property string hudErrorTextValue: (pill.hudActualText !== "" ? pill.hudActualText + " \u00b7 " : "") + pill.hudError
  readonly property real dropHeight: Math.max(0, pill.height - pill.bandHeight)
  readonly property real hudCenterY: pill.bandHeight + pill.dropHeight / 2
  readonly property bool hudLocalIcon: pill.hudTop && !pill.hudNative && pill.hudError === ""
  readonly property bool hudNativeIcon: pill.hudNative && pill.hudGlyph !== ""
  readonly property bool hudIconShown: pill.hudNativeIcon || pill.hudLocalIcon
  readonly property bool hudBarShown: pill.hudTop && pill.hudHasBar &&
    (pill.hudNative || pill.hudError === "")
  readonly property bool hudMessageShown: pill.hudNative && !pill.hudHasBar && pill.hudMessage !== ""
  readonly property bool hudErrorShown: pill.hudTop && !pill.hudNative && pill.hudError !== ""
  readonly property int hudIconSize: 24
  readonly property int hudGap: 10
  // The lobe below the notch hugs its row (icon, bar or message) with a fixed
  // padding. A wide track remains thumb-friendly on the cutout width, but
  // narrow screens shorten the bar before the row can collide with the lobe.
  readonly property real hudDropMaxW: Notch.hudDropMaxWidth(pill.width, pill.hasCutout)
  readonly property int hudBarW: Math.max(44, Math.min(140,
    Math.round(pill.hudDropMaxW - 2 * Notch.HUD_DROP_PAD -
      (pill.hudIconShown ? pill.hudIconSize + pill.hudGap : 0))))
  readonly property real hudMessageMaxW: Math.max(0, pill.hudDropMaxW - 2 * Notch.HUD_DROP_PAD -
    (pill.hudIconShown ? pill.hudIconSize + pill.hudGap : 0))
  readonly property real hudTextPadW: Math.max(0, pill.hudDropMaxW - 2 * Notch.HUD_DROP_PAD)
  readonly property real hudMessageW: pill.hudMessageShown
    ? Math.min(Math.ceil(hudMessageMeasure.implicitWidth), pill.hudMessageMaxW) : 0
  readonly property real hudErrorW: pill.hudErrorShown
    ? Math.min(Math.ceil(hudErrorMeasure.implicitWidth), pill.hudTextPadW) : 0
  readonly property real hudContentW: pill.hudBarShown
    ? (pill.hudIconShown ? pill.hudIconSize + pill.hudGap : 0) + pill.hudBarW
    : (pill.hudMessageShown
      ? (pill.hudIconShown ? pill.hudIconSize + pill.hudGap : 0) + pill.hudMessageW
      : (pill.hudIconShown ? pill.hudIconSize : 0))
  readonly property real hudDropW: pill.hudErrorShown
    ? Notch.hudDropWidth(pill.hudErrorW, pill.width, pill.hasCutout)
    : Notch.hudDropWidth(pill.hudContentW, pill.width, pill.hasCutout)
  readonly property real hudContentX: Math.round((pill.width - pill.hudContentW) / 2)
  readonly property real hudIconX: pill.hudContentX
  readonly property real hudBarX: pill.hudContentX +
    (pill.hudIconShown ? pill.hudIconSize + pill.hudGap : 0)
  readonly property real hudMessageX: pill.hudContentX +
    (pill.hudIconShown ? pill.hudIconSize + pill.hudGap : 0)

  function hudSetFraction(fraction) {
    if (!pill.hudUsable || !pill.hud) return
    var f = Math.max(0, Math.min(1, Number(fraction) || 0))
    if (pill.hudKind === "brightness") pill.hud.requestBrightness(f)
    else if (pill.hudKind === "volume") pill.hud.requestVolume(f)
  }
  function hudStep(direction) {
    if (!pill.hudUsable || !pill.hud) return
    if (pill.hudKind === "brightness") pill.hud.requestBrightnessBy(direction)
    else if (pill.hudKind === "volume") pill.hud.requestVolumeBy(direction)
  }
  function hudToggleMute() {
    if (pill.hudVolumeUsable && pill.hud) pill.hud.toggleMute()
  }
  function hudCancel() {
    if (pill.hud && pill.hudUsable && typeof pill.hud.cancelRequest === "function")
      pill.hud.cancelRequest(pill.hudKind)
  }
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
    color: pill.t.text
    font.pixelSize: Math.round(14 * t.fontScale)
    font.weight: Font.Medium
    font.features: ({ "tnum": 1 })
  }

  // ---- idle date ----
  Face {
    visible: pill.idleTop
    x: pill.rightContentX(width)
    anchors.verticalCenter: parent.verticalCenter
    text: pill.dateText
    color: pill.t.muted
    font.pixelSize: Math.round(12 * t.fontScale)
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
      theme: pill.theme
      id: mediaArt
      visible: pill.dotSlot === 0
      anchors.verticalCenter: parent.verticalCenter
      width: 22
      height: 22
      radius: 5
      ink: pill.t.text
      glyphSize: 13
      source: pill.mediaTop ? String(pill.topActivity.art || "") : ""
    }
    EqBars {
      theme: pill.theme
      id: pillEq
      x: mediaArt.visible ? mediaArt.width + 4 : 0
      anchors.verticalCenter: parent.verticalCenter
      barWidth: 2.1
      gap: 1.8
      barHeight: 18
      height: 18
      playing: pill.mediaTop && pill.topActivity.playing === true
      tint: pill.t.accent
    }
  }

  // ---- HUD: one centered row in the downward notch extension ----
  // Native OSD and the local HUD share the drawn Icons.js set, including the
  // output-specific speaker/headphone/headset/Bluetooth glyph chosen in Hud.js.
  // Invisible copies measure natural text width without the visible label's
  // width or elision affecting the result.
  Face {
    id: hudMessageMeasure
    visible: false
    text: pill.hudMessage
    font.pixelSize: Math.round(13 * t.fontScale)
    font.weight: Font.Medium
  }
  Face {
    id: hudErrorMeasure
    visible: false
    text: pill.hudErrorTextValue
    font.pixelSize: Math.round(11 * t.fontScale)
    font.weight: Font.Medium
  }
  Icon {
    theme: pill.theme
    objectName: "hudNativeIcon"
    visible: pill.hudIconShown
    x: pill.hudIconX
    y: Math.round(pill.hudCenterY - height / 2)
    size: pill.hudIconSize
    pixelSize: 16
    glyph: pill.hudGlyph
    color: pill.t.text
  }
  Face {
    objectName: "hudNativeText"
    visible: pill.hudMessageShown
    x: pill.hudMessageX
    y: Math.round(pill.hudCenterY - height / 2)
    width: pill.hudMessageW
    height: 20
    text: pill.hudMessage
    color: pill.t.text
    font.pixelSize: Math.round(13 * t.fontScale)
    font.weight: Font.Medium
    elide: Text.ElideRight
    maximumLineCount: 1
    verticalAlignment: Text.AlignVCenter
  }
  Face {
    id: hudErrorText
    objectName: "hudErrorText"
    visible: pill.hudErrorShown
    x: Math.round((pill.width - pill.hudDropW) / 2) + Notch.HUD_DROP_PAD
    y: Math.round(pill.hudCenterY - height / 2)
    width: Math.max(0, pill.hudDropW - 2 * Notch.HUD_DROP_PAD)
    height: 20
    text: pill.hudErrorTextValue
    color: pill.t.urgent
    font.pixelSize: Math.round(11 * t.fontScale)
    font.weight: Font.Medium
    elide: Text.ElideRight
    maximumLineCount: 1
    horizontalAlignment: Text.AlignHCenter
    verticalAlignment: Text.AlignVCenter
  }
  Item {
    id: hudBarArea
    objectName: "hudBarArea"
    visible: pill.hudBarShown
    x: pill.hudBarX
    y: Math.round(pill.hudCenterY - height / 2)
    width: pill.hudBarW
    height: 24

    Rectangle {
      objectName: "hudBarTrack"
      anchors.verticalCenter: parent.verticalCenter
      width: parent.width; height: 6; radius: 3
      color: pill.t.track
      readonly property real level: pill.topActivity ? Math.max(0, Math.min(1, Number(pill.topActivity.level) || 0)) : 0
      property real shownLevel: level
      Behavior on shownLevel {
        NumberAnimation { duration: Commons.Style.duration(140); easing.type: Easing.OutCubic }
      }
      Rectangle {
        objectName: "hudBarFill"
        width: parent.width * parent.shownLevel
        height: parent.height
        radius: parent.radius
        color: pill.t.accent
      }
    }

    MouseArea {
      id: hudDragArea
      objectName: "hudDragArea"
      anchors.fill: parent
      enabled: pill.hudUsable
      acceptedButtons: Qt.LeftButton | Qt.MiddleButton
      preventStealing: true
      hoverEnabled: enabled
      focus: pill.hudUsable
      cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor

      function requestAt(px) {
        pill.hudSetFraction(Number(px) / pill.hudBarW)
      }
      onPressed: function(mouse) {
        if (!pill.hudUsable) return
        forceActiveFocus()
        if (mouse.button === Qt.MiddleButton) {
          pill.hudToggleMute()
          mouse.accepted = true
          return
        }
        requestAt(mouse.x)
      }
      onPositionChanged: function(mouse) {
        if (!pill.hudUsable || !pressed || mouse.buttons !== Qt.LeftButton) return
        requestAt(mouse.x)
      }
      onDoubleClicked: function(mouse) {
        if (pill.hudVolumeUsable) pill.hudToggleMute()
      }
      onWheel: function(wheel) {
        if (!pill.hudUsable) return
        pill.hudStep(wheel.angleDelta.y > 0 ? 1 : -1)
        wheel.accepted = true
      }
      Keys.onPressed: function(event) {
        if (!pill.hudUsable) return
        if (event.key === Qt.Key_Left || event.key === Qt.Key_Down) {
          pill.hudStep(-1); event.accepted = true
        } else if (event.key === Qt.Key_Right || event.key === Qt.Key_Up) {
          pill.hudStep(1); event.accepted = true
        } else if (event.key === Qt.Key_M && pill.hudVolumeUsable) {
          pill.hudToggleMute(); event.accepted = true
        } else if (event.key === Qt.Key_Escape) {
          pill.hudCancel(); event.accepted = true
        }
      }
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
    Connections {
      target: pill
      function onTimerTrackChanged() { timerRing.requestPaint() }
      function onTimerAccentChanged() { timerRing.requestPaint() }
    }
    onPaint: {
      var ctx = getContext("2d")
      ctx.clearRect(0, 0, width, height)
      var r = width / 2 - 1.6
      ctx.lineWidth = 2.4
      ctx.lineCap = "round"
      ctx.strokeStyle = String(pill.timerTrack)
      ctx.beginPath(); ctx.arc(width / 2, height / 2, r, 0, Math.PI * 2); ctx.stroke()
      if (timerRing.fraction > 0) {
        ctx.strokeStyle = String(pill.timerAccent)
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
    color: pill.t.text
    font.pixelSize: Math.round(14 * t.fontScale)
    font.weight: Font.Medium
    font.features: ({ "tnum": 1 })
  }

  // ---- Screen Recording ----
  Rectangle {
    visible: pill.aid === "screenrecording"
    x: pill.hasCutout ? Math.round(pill.leftW / 2 - width / 2) : 18
    anchors.verticalCenter: parent.verticalCenter
    width: 14; height: 14; radius: 7
    color: pill.recordingAccent
    opacity: pill.blink
  }
  Face {
    visible: pill.aid === "screenrecording"
    x: pill.rightEdge - pill.rightW + Math.max(0, (pill.rightUsable - width) / 2)
    anchors.verticalCenter: parent.verticalCenter
    text: pill.topActivity ? Record.clock(pill.topActivity.recordingMs || 0) : "00:00"
    color: pill.recordingAccent
    font.pixelSize: Math.round(14 * t.fontScale)
    font.weight: Font.Medium
    font.features: ({ "tnum": 1 })
  }

  // ---- Charging / battery ----
  ChargingStatus {
    visible: pill.aid === "charging" || pill.aid === "battery"
    anchors.fill: parent
    title: pill.aid === "battery" ? (pill.topActivity ? String(pill.topActivity.card || "Battery") : "Battery") : "Charging"
    status: pill.aid === "charging" ? "Charging"
      : (pill.topActivity && pill.topActivity.status ? String(pill.topActivity.status) : "Discharging")
    level: pill.topActivity ? Number(pill.topActivity.level) || (parseFloat(pill.topActivity.text) || 0) / 100 : 0
    percentText: pill.topActivity ? String(pill.topActivity.text || "") : ""
    theme: pill.theme
  }

  // ---- Bluetooth / calendar / reminder / shelf fallback ----
  NotchIcon {
    theme: pill.theme
    visible: pill.aid === "bluetooth"
    x: pill.hasCutout ? Math.max(0, (pill.leftW - width) / 2) : 16
    anchors.verticalCenter: parent.verticalCenter
    width: 18; height: 18
    name: "headphones"
    color: pill.t.text
  }
  Face {
    visible: pill.aid !== "" && pill.aid !== "media" && pill.aid !== "hud" &&
             pill.aid !== "timer" && pill.aid !== "screenrecording" &&
             pill.aid !== "charging" && pill.aid !== "battery" && pill.aid !== "bluetooth"
    x: pill.hasCutout ? 10 : 16
    anchors.verticalCenter: parent.verticalCenter
    width: Math.max(0, pill.leftW - (pill.hasCutout ? 14 : 8))
    text: pill.topActivity ? String(pill.topActivity.card || pill.topActivity.text || "") : ""
    color: pill.t.text
    font.pixelSize: Math.round(13 * t.fontScale)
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
    color: pill.t.text
    font.pixelSize: Math.round(13 * t.fontScale)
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
    y: Math.round(pill.bandHeight / 2 - height / 2)
    readonly property var base: pill.dotBase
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

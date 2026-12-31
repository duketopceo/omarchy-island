import QtQuick 6.11
import "Media.js" as Media

// Self-contained media controls for the Island card. QtQuick only: no
// Quickshell, qs.Commons, or network access, so it can render headless.
//
// Public API:
//   property var activity       Media.activity() object (null hides the item)
//   signals                     shuffleRequested, loopRequested, rateRequested,
//                               previousRequested, toggleRequested,
//                               nextRequested, seekRequested(real seconds)
//   readonly hasMedia, ctrl, canShuffle, canLoop, canRate, canSeek,
//           positionSupported
//
// Controls exist only when the player advertises the capability. There is no
// favorite button: MPRIS has no interoperable favorite operation.
Item {
  id: controls
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property var activity: null
  property color textColor: controls.t.text
  property color mutedColor: controls.t.muted
  property color accentColor: controls.t.accent
  property string fontFamily: ""
  property real scrub: -1

  readonly property var ctrl: Media.controls(controls.activity)
  readonly property bool hasMedia: controls.ctrl.hasMedia
  readonly property bool canShuffle: controls.ctrl.canShuffle
  readonly property bool canLoop: controls.ctrl.canLoop
  readonly property bool canRate: controls.ctrl.canRate
  readonly property bool canSeek: controls.ctrl.canSeek
  readonly property bool positionSupported: controls.ctrl.positionSupported
  readonly property bool progressVisible: controls.positionSupported && controls.ctrl.length > 0
  readonly property real progress: {
    var len = controls.ctrl.length
    if (!(len > 0)) return 0
    var pos = controls.scrub >= 0 ? controls.scrub * len : controls.ctrl.position
    return Math.max(0, Math.min(1, pos / len))
  }
  readonly property string resolvedFont: controls.fontFamily
  readonly property color activeFill: controls.t.selected

  Theme { id: defaultTheme }

  implicitWidth: 304
  implicitHeight: controls.progressVisible ? 52 : 32
  visible: controls.hasMedia

  signal shuffleRequested()
  signal loopRequested()
  signal rateRequested()
  signal previousRequested()
  signal toggleRequested()
  signal nextRequested()
  signal seekRequested(real seconds)

  Component.onCompleted: {
    var p = controls.parent
    while (p) {
      if (p.uiFont !== undefined) {
        controls.fontFamily = String(p.uiFont)
        break
      }
      p = p.parent
    }
  }

  function seekAt(x, trackWidth, done) {
    var len = controls.ctrl.length
    if (!(len > 0) || trackWidth <= 0 || !controls.ctrl.canSeek) return
    var f = Math.max(0, Math.min(1, x / trackWidth))
    if (done === true) {
      controls.scrub = -1
      controls.seekRequested(Media.seekTarget(f, len))
    } else {
      controls.scrub = f
    }
  }

  // ---- progress / seek ----
  Item {
    id: progressRow
    objectName: "progressRow"
    visible: controls.progressVisible
    width: controls.width
    height: 16
    y: 0

    Text {
      id: elapsedLabel
      objectName: "elapsedLabel"
      anchors.left: parent.left
      anchors.verticalCenter: parent.verticalCenter
      width: 36
      text: Media.fmt(controls.scrub >= 0 ? controls.scrub * controls.ctrl.length : controls.ctrl.position)
      textFormat: Text.PlainText
      color: controls.mutedColor
      font.family: controls.resolvedFont
      font.pixelSize: Math.round(10 * t.fontScale)
      horizontalAlignment: Text.AlignLeft
    }

    Text {
      id: totalLabel
      objectName: "totalLabel"
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      width: 36
      text: Media.fmt(controls.ctrl.length)
      textFormat: Text.PlainText
      color: controls.mutedColor
      font.family: controls.resolvedFont
      font.pixelSize: Math.round(10 * t.fontScale)
      horizontalAlignment: Text.AlignRight
    }

    Item {
      id: track
      anchors.left: elapsedLabel.right
      anchors.right: totalLabel.left
      anchors.leftMargin: 6
      anchors.rightMargin: 6
      anchors.verticalCenter: parent.verticalCenter
      height: 18

      Rectangle {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        height: 3
        radius: 1.5
        color: controls.t.track
      }
      Rectangle {
        anchors.left: parent.left
        anchors.verticalCenter: parent.verticalCenter
        width: parent.width * controls.progress
        height: 3
        radius: 1.5
        color: controls.ctrl.canSeek ? controls.accentColor : controls.mutedColor
      }
      Rectangle {
        visible: controls.scrub >= 0 && controls.ctrl.canSeek
        anchors.verticalCenter: parent.verticalCenter
        x: Math.max(0, Math.min(parent.width, parent.width * controls.progress)) - 4
        width: 8
        height: 8
        radius: 4
        color: controls.accentColor
      }
      Rectangle {
        anchors.fill: parent
        anchors.margins: -3
        radius: 7
        color: "transparent"
        border.width: 2
        border.color: controls.t.focus
        visible: seekArea.activeFocus
      }
      MouseArea {
        id: seekArea
        objectName: "seekBar"
        anchors.fill: parent
        enabled: controls.ctrl.canSeek
        focus: enabled
        activeFocusOnTab: true
        hoverEnabled: true
        cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
        onPressed: function(mouse) { controls.seekAt(mouse.x, track.width, false) }
        onPositionChanged: function(mouse) { if (pressed) controls.seekAt(mouse.x, track.width, false) }
        onReleased: function(mouse) {
          if (pressed) controls.seekAt(mouse.x, track.width, true)
        }
        onCanceled: controls.scrub = -1
      }
    }
  }

  // ---- transport / mode controls ----
  Row {
    id: controlsRow
    objectName: "controlsRow"
    anchors.horizontalCenter: parent.horizontalCenter
    y: controls.progressVisible ? 20 : 0
    height: 32
    spacing: 2

    DnButton {
      theme: controls.theme
      id: shuffleButton
      objectName: "shuffleButton"
      visible: controls.ctrl.canShuffle
      enabled: controls.ctrl.canShuffle
      width: shuffleLabel.implicitWidth + 14
      height: 22
      y: (controlsRow.height - height) / 2
      radius: 11
      fillColor: controls.ctrl.shuffle ? controls.activeFill : "transparent"
      onClicked: controls.shuffleRequested()
      Accessible.name: "Shuffle"
      Text {
        id: shuffleLabel
        objectName: "shuffleLabel"
        anchors.centerIn: parent
        text: "Shuffle"
        textFormat: Text.PlainText
        color: controls.ctrl.shuffle ? controls.accentColor : controls.textColor
        opacity: controls.ctrl.shuffle ? 1 : 0.82
        font.family: controls.resolvedFont
        font.pixelSize: Math.round(9 * t.fontScale)
        font.weight: Font.DemiBold
      }
    }

    DnButton {
      theme: controls.theme
      id: previousButton
      objectName: "previousButton"
      visible: controls.ctrl.canPrevious
      enabled: controls.ctrl.canPrevious
      width: 28
      height: 28
      y: (controlsRow.height - height) / 2
      radius: 14
      onClicked: controls.previousRequested()
      Accessible.name: "Previous track"
      NotchIcon {
        anchors.centerIn: parent
        width: 16
        height: 16
        name: "prev"
        color: controls.textColor
      }
    }

    DnButton {
      theme: controls.theme
      id: toggleButton
      objectName: "toggleButton"
      visible: controls.ctrl.canTogglePlaying
      enabled: controls.ctrl.canTogglePlaying
      width: 32
      height: 32
      y: (controlsRow.height - height) / 2
      radius: 16
      fillColor: controls.activeFill
      onClicked: controls.toggleRequested()
      Accessible.name: controls.ctrl.playing ? "Pause" : "Play"
      NotchIcon {
        anchors.centerIn: parent
        width: 18
        height: 18
        name: controls.ctrl.playing ? "pause" : "play"
        color: controls.accentColor
      }
    }

    DnButton {
      theme: controls.theme
      id: nextButton
      objectName: "nextButton"
      visible: controls.ctrl.canNext
      enabled: controls.ctrl.canNext
      width: 28
      height: 28
      y: (controlsRow.height - height) / 2
      radius: 14
      onClicked: controls.nextRequested()
      Accessible.name: "Next track"
      NotchIcon {
        anchors.centerIn: parent
        width: 16
        height: 16
        name: "next"
        color: controls.textColor
      }
    }

    DnButton {
      theme: controls.theme
      id: loopButton
      objectName: "loopButton"
      visible: controls.ctrl.canLoop
      enabled: controls.ctrl.canLoop
      width: loopLabel.implicitWidth + 14
      height: 22
      y: (controlsRow.height - height) / 2
      radius: 11
      fillColor: controls.ctrl.loopState !== "none" ? controls.activeFill : "transparent"
      onClicked: controls.loopRequested()
      Accessible.name: "Repeat " + controls.ctrl.loopLabel
      Text {
        id: loopLabel
        objectName: "loopLabel"
        anchors.centerIn: parent
        text: "Repeat: " + controls.ctrl.loopLabel
        textFormat: Text.PlainText
        color: controls.ctrl.loopState !== "none" ? controls.accentColor : controls.textColor
        opacity: controls.ctrl.loopState !== "none" ? 1 : 0.82
        font.family: controls.resolvedFont
        font.pixelSize: Math.round(9 * t.fontScale)
        font.weight: Font.DemiBold
      }
    }

    DnButton {
      theme: controls.theme
      id: rateButton
      objectName: "rateButton"
      visible: controls.ctrl.canRate
      enabled: controls.ctrl.canRate
      width: rateLabel.implicitWidth + 14
      height: 22
      radius: 11
      fillColor: Math.abs(controls.ctrl.rate - 1) > 1e-9 ? controls.activeFill : "transparent"
      onClicked: controls.rateRequested()
      Accessible.name: "Playback speed " + controls.ctrl.rateLabel
      Text {
        id: rateLabel
        objectName: "rateLabel"
        anchors.centerIn: parent
        text: controls.ctrl.rateLabel
        textFormat: Text.PlainText
        color: Math.abs(controls.ctrl.rate - 1) > 1e-9 ? controls.accentColor : controls.textColor
        opacity: Math.abs(controls.ctrl.rate - 1) > 1e-9 ? 1 : 0.82
        font.family: controls.resolvedFont
        font.pixelSize: Math.round(9 * t.fontScale)
        font.weight: Font.DemiBold
      }
    }
  }
}

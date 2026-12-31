import QtQuick 6.11

// Camera mirror page: a live, display-only preview with an explicit capture
// lifecycle. The parent opens the page by setting `active`; the page stops and
// releases the device whenever it is hidden, deactivated, fullscreen, removed
// or errored. Frames are rendered only and never snapshotted or saved.
Item {
  id: page
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property var island: null
  property bool active: false
  property bool fullscreen: false
  property alias mirror: src.mirror

  readonly property string phase: src.phase
  readonly property string title: src.title
  readonly property string hint: src.hint
  readonly property string deviceId: src.deviceId
  readonly property string deviceName: src.deviceName
  readonly property string selectedInputId: src.selectedInputId
  readonly property int frameCount: src.frameCount
  readonly property int videoWidth: src.videoWidth
  readonly property int videoHeight: src.videoHeight
  readonly property bool hasCapture: src.hasCapture
  readonly property bool showPreview: src.phase === "live"

  readonly property int gap: 8
  readonly property int headerH: 28
  readonly property int previewH: 272
  readonly property int footerH: 20
  readonly property int contentHeight: page.headerH + page.gap + page.previewH + page.gap + page.footerH
  readonly property string cameraGlyph: "\uDB80\uDD00"

  signal closeRequested()

  Theme { id: defaultTheme }

  implicitHeight: page.contentHeight

  function count() { return 0 }
  function heightFor(rows) { return page.contentHeight }

  Column {
    id: content
    x: 0
    y: 0
    width: page.width
    spacing: page.gap

    Item {
      id: header
      width: parent.width
      height: page.headerH

      DnButton {
        theme: page.theme
        id: backButton
        anchors.left: parent.left
        anchors.verticalCenter: parent.verticalCenter
        width: 64
        height: 28
        radius: 14
        fillColor: page.t.hover
        hoverColor: page.t.selected
        pressColor: page.t.pressed
        onClicked: page.closeRequested()

        Face {
          anchors.centerIn: parent
          text: "Back"
          color: page.t.text
          opacity: 1
          font.pixelSize: Math.round(12 * t.fontScale)
          font.weight: Font.DemiBold
        }
      }

      Face {
        anchors.left: backButton.right
        anchors.leftMargin: 12
        anchors.verticalCenter: parent.verticalCenter
        text: "Camera"
        color: page.t.text
        opacity: 1
        font.pixelSize: Math.round(15 * t.fontScale)
        font.weight: Font.DemiBold
      }

      DnButton {
        theme: page.theme
        id: mirrorButton
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        width: 104
        height: 28
        radius: 14
        enabled: page.showPreview
        fillColor: page.mirror ? page.t.selected : page.t.hover
        hoverColor: page.mirror ? page.t.hover : page.t.selected
        pressColor: page.t.pressed
        onClicked: page.mirror = !page.mirror

        Face {
          anchors.centerIn: parent
          text: "Mirror " + (page.mirror ? "On" : "Off")
          color: page.t.text
          opacity: 1
          font.pixelSize: Math.round(12 * t.fontScale)
          font.weight: Font.DemiBold
        }
      }
    }

    Rectangle {
      id: previewBox
      width: parent.width
      height: page.previewH
      radius: 12
      color: page.t.surface
      border.width: 1
      border.color: page.t.divider
      clip: true

      Item {
        id: previewHost
        anchors.fill: parent
        anchors.margins: 1
        clip: true
      }

      Item {
        id: overlay
        visible: !page.showPreview
        anchors.fill: parent

        Column {
          anchors.centerIn: parent
          width: Math.min(parent.width - 64, 460)
          spacing: 8

          Icon {
            theme: page.theme
            anchors.horizontalCenter: parent.horizontalCenter
            glyph: page.cameraGlyph
            size: 32
            color: page.t.muted
          }

          Face {
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            text: page.title
            color: page.t.text
            font.pixelSize: Math.round(14 * t.fontScale)
            font.weight: Font.DemiBold
          }

          Face {
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            text: page.hint
            color: page.t.muted
            font.pixelSize: Math.round(12 * t.fontScale)
            font.weight: Font.Medium
            lineHeight: 1.25
          }
        }
      }
    }

    Item {
      id: footer
      width: parent.width
      height: page.footerH

      Face {
        id: statusText
        anchors.left: parent.left
        anchors.verticalCenter: parent.verticalCenter
        width: parent.width - mirrorState.width - (mirrorState.text !== "" ? 12 : 0)
        elide: Text.ElideRight
        visible: page.showPreview
        text: {
          var name = page.deviceName
          var detail = page.hint
          if (name !== "" && detail !== "" && detail.indexOf(name) !== 0) {
            return name + " \u00b7 " + detail
          }
          if (name !== "") return name
          return detail
        }
        color: page.t.muted
        font.pixelSize: Math.round(11 * t.fontScale)
        font.weight: Font.Medium
      }

      Face {
        id: mirrorState
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        visible: page.showPreview
        text: page.showPreview ? ("Mirror " + (page.mirror ? "On" : "Off")) : ""
        color: page.t.muted
        font.pixelSize: Math.round(11 * t.fontScale)
        font.weight: Font.Medium
      }
    }
  }

  CameraSource {
    id: src
    active: page.active
    pageVisible: page.visible && page.opacity > 0.01
    fullscreen: page.fullscreen
    videoParent: previewHost
  }
}

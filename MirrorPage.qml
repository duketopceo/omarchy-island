import QtQuick 6.11

// Camera mirror page: a live, display-only preview with an explicit capture
// lifecycle. The parent opens the page by setting `active`; the page stops and
// releases the device whenever it is hidden, deactivated, fullscreen, removed
// or errored. Frames are rendered only and never snapshotted or saved.
Item {
  id: page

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
        id: backButton
        anchors.left: parent.left
        anchors.verticalCenter: parent.verticalCenter
        width: 64
        height: 28
        radius: 14
        fillColor: Qt.rgba(1, 1, 1, 0.08)
        hoverColor: Qt.rgba(1, 1, 1, 0.14)
        pressColor: Qt.rgba(1, 1, 1, 0.20)
        onClicked: page.closeRequested()

        Face {
          anchors.centerIn: parent
          text: "Back"
          color: "white"
          opacity: 0.86
          font.pixelSize: 12
          font.weight: Font.DemiBold
        }
      }

      Face {
        anchors.left: backButton.right
        anchors.leftMargin: 12
        anchors.verticalCenter: parent.verticalCenter
        text: "Camera"
        color: "white"
        opacity: 0.94
        font.pixelSize: 15
        font.weight: Font.DemiBold
      }

      DnButton {
        id: mirrorButton
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        width: 104
        height: 28
        radius: 14
        enabled: page.showPreview
        fillColor: page.mirror ? Qt.rgba(1, 1, 1, 0.18) : Qt.rgba(1, 1, 1, 0.08)
        hoverColor: page.mirror ? Qt.rgba(1, 1, 1, 0.24) : Qt.rgba(1, 1, 1, 0.14)
        pressColor: Qt.rgba(1, 1, 1, 0.28)
        onClicked: page.mirror = !page.mirror

        Face {
          anchors.centerIn: parent
          text: "Mirror " + (page.mirror ? "On" : "Off")
          color: "white"
          opacity: 0.9
          font.pixelSize: 12
          font.weight: Font.DemiBold
        }
      }
    }

    Rectangle {
      id: previewBox
      width: parent.width
      height: page.previewH
      radius: 12
      color: "#000000"
      border.width: 1
      border.color: Qt.rgba(1, 1, 1, 0.10)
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
            anchors.horizontalCenter: parent.horizontalCenter
            glyph: page.cameraGlyph
            size: 32
            color: "white"
            opacity: 0.36
          }

          Face {
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            text: page.title
            color: "white"
            opacity: 0.92
            font.pixelSize: 14
            font.weight: Font.DemiBold
          }

          Face {
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            text: page.hint
            color: "white"
            opacity: 0.58
            font.pixelSize: 12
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
        color: "white"
        opacity: 0.62
        font.pixelSize: 11
        font.weight: Font.Medium
      }

      Face {
        id: mirrorState
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        visible: page.showPreview
        text: page.showPreview ? ("Mirror " + (page.mirror ? "On" : "Off")) : ""
        color: "white"
        opacity: 0.48
        font.pixelSize: 11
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

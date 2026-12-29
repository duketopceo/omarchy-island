import QtQuick 6.11
import "Presentation.js" as Presentation
import "Layout.js" as Layout

// Shelf: the files dropped on the pill, newest first. Four rows show at once
// and the rest scroll inside the card's fixed height. Each row is the file name
// over its folder, with Open, Folder, Copy and Remove actions. The shelf holds
// references only; it empties itself after an hour (Shelf.js).
Item {
  id: page

  property var island: null
  property int maxRows: 0

  readonly property int cap: 4
  readonly property int rowH: Layout.shelf.rowH
  readonly property int gap: Layout.shelf.gap
  readonly property int emptyH: Layout.shelf.emptyH
  readonly property var rows: page.island ? page.island.shelfRows : []

  function count() { return Presentation.reservedRows(page.rows.length, page.cap) }
  function heightFor(n) {
    return Presentation.listHeight({ rows: n, rowH: page.rowH, gap: page.gap,
      empty: page.rows.length === 0, noteH: page.emptyH })
  }

  readonly property real maxScroll: Math.max(0, flick.contentHeight - flick.height)
  onVisibleChanged: if (page.visible) flick.contentY = 0
  onMaxScrollChanged: if (flick.contentY > page.maxScroll) flick.contentY = page.maxScroll

  component ActionButton: DnButton {
    id: action
    property string label: ""
    property bool danger: false
    width: actionLabel.implicitWidth + Layout.shelf.actionPad * 2
    height: Layout.shelf.actionH
    radius: 8
    fillColor: action.danger ? Qt.rgba(1, 0.27, 0.23, 0.13) : Qt.rgba(1, 1, 1, 0.08)
    hoverColor: action.danger ? Qt.rgba(1, 0.27, 0.23, 0.22) : Qt.rgba(1, 1, 1, 0.14)
    pressColor: action.danger ? Qt.rgba(1, 0.27, 0.23, 0.3) : Qt.rgba(1, 1, 1, 0.2)

    Face {
      id: actionLabel
      anchors.centerIn: parent
      text: action.label
      color: action.danger ? "#ff7a70" : "white"
      opacity: action.danger ? 0.95 : 0.82
      font.pixelSize: 11
      font.weight: Font.DemiBold
    }
  }

  Flickable {
    id: flick
    anchors.fill: parent
    visible: page.rows.length > 0
    clip: true
    contentWidth: width
    contentHeight: list.height
    boundsBehavior: Flickable.StopAtBounds
    flickableDirection: Flickable.VerticalFlick

    WheelHandler {
      acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
      onWheel: function(event) {
        var delta = event.pixelDelta.y !== 0 ? event.pixelDelta.y : event.angleDelta.y / 2
        flick.contentY = Math.max(0, Math.min(page.maxScroll, flick.contentY - delta))
      }
    }

    Column {
      id: list
      width: flick.width - (page.maxScroll > 0 ? Layout.shelf.scrollGutter : 0)
      spacing: page.gap

      Repeater {
        model: page.rows

        Rectangle {
          id: cell
          required property var modelData
          width: list.width
          height: page.rowH
          radius: 12
          color: Qt.rgba(1, 1, 1, 0.06)

          Column {
            anchors.left: parent.left
            anchors.leftMargin: Layout.shelf.pad
            anchors.right: actions.left
            anchors.rightMargin: Layout.shelf.pad
            anchors.verticalCenter: parent.verticalCenter
            spacing: 4

            Face {
              width: parent.width
              text: cell.modelData.name
              color: "white"
              opacity: 0.94
              font.pixelSize: 12
              font.weight: Font.DemiBold
              elide: Text.ElideRight
            }
            Face {
              width: parent.width
              text: cell.modelData.dir
              color: "white"
              opacity: 0.46
              font.pixelSize: 10
              font.weight: Font.Medium
              elide: Text.ElideRight
            }
          }

          Row {
            id: actions
            anchors.right: parent.right
            anchors.rightMargin: Layout.shelf.pad
            anchors.verticalCenter: parent.verticalCenter
            spacing: Layout.shelf.actionGap

            ActionButton {
              label: "Open"
              onClicked: if (page.island) page.island.shelfOpen(cell.modelData.path)
            }
            ActionButton {
              label: "Folder"
              onClicked: if (page.island) page.island.shelfShow(cell.modelData.path)
            }
            ActionButton {
              label: "Copy"
              onClicked: if (page.island) page.island.shelfCopy(cell.modelData.path)
            }
            ActionButton {
              label: "Remove"
              danger: true
              onClicked: if (page.island) page.island.shelfRemove(cell.modelData.path)
            }
          }
        }
      }
    }
  }

  Rectangle {
    visible: flick.visible && page.maxScroll > 0
    anchors.right: parent.right
    width: Layout.shelf.scrollW
    radius: Layout.shelf.scrollW / 2
    height: Math.round(flick.height * flick.height / Math.max(1, flick.contentHeight))
    y: page.maxScroll > 0 ? Math.round((flick.height - height) * flick.contentY / page.maxScroll) : 0
    color: Qt.rgba(1, 1, 1, 0.28)
  }

  EmptyState {
    visible: page.rows.length === 0
    width: parent.width
    height: page.emptyH
    icon: "shelf"
    title: "Drop files on the island"
    hint: "Dropped files wait here for an hour"
  }
}

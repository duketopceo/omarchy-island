import QtQuick 6.11

// Messages: Blip's unread chats as two columns of soft tiles. Each tile is an
// avatar, the chat label and its unread badge. A summary pill and Open Blip sit
// above. Clicking a tile opens that chat through the root's openBlipChat(),
// which only passes ids Blip's own toast would accept. Counts only: message text
// is never read (More.js).
Item {
  id: page

  property var island: null
  property int maxRows: 0

  readonly property var rows: page.island ? page.island.messages.rows : []
  readonly property int unread: page.island ? page.island.messages.unread : 0
  readonly property int cols: 2
  readonly property int maxList: 6
  readonly property int gap: 10
  readonly property int rowH: 30
  readonly property int tileH: 56
  readonly property int emptyH: 138

  function count() { return Math.min(page.maxList, page.rows.length) }
  function heightFor(n) {
    if (n <= 0) return page.rowH + page.gap + page.emptyH
    var r = Math.ceil(n / page.cols)
    return page.rowH + page.gap + r * page.tileH + (r - 1) * page.gap
  }

  Column {
    width: parent.width
    spacing: page.gap

    Item {
      width: parent.width
      height: page.rowH

      Rectangle {
        visible: page.unread > 0
        anchors.left: parent.left
        anchors.verticalCenter: parent.verticalCenter
        width: summaryRow.implicitWidth + 22
        height: 24
        radius: 12
        color: Qt.rgba(1, 1, 1, 0.08)

        Row {
          id: summaryRow
          anchors.centerIn: parent
          spacing: 6

          Rectangle {
            anchors.verticalCenter: parent.verticalCenter
            width: 6; height: 6; radius: 3
            color: "#30d158"
          }
          Face {
            text: page.unread + " unread"
            color: "white"
            opacity: 0.86
            font.pixelSize: 11
            font.weight: Font.DemiBold
          }
        }
      }

      DnButton {
        id: openBlip
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        width: 94; height: 28; radius: 14
        fillColor: "white"
        hoverColor: "#e9e9e9"
        pressColor: "#d4d4d4"
        onClicked: if (page.island) page.island.openBlip()

        Face {
          anchors.centerIn: parent
          text: "Open Blip"
          color: "black"
          font.pixelSize: 12
          font.weight: Font.DemiBold
        }
      }
    }

    Grid {
      id: grid
      width: parent.width
      columns: page.cols
      columnSpacing: page.gap
      rowSpacing: page.gap
      visible: page.rows.length > 0
      readonly property int tileW: Math.floor((width - page.gap * (page.cols - 1)) / page.cols)

      Repeater {
        model: page.rows.slice(0, Math.max(0, page.maxRows))

        DnButton {
          id: tile
          required property var modelData
          readonly property bool muted: tile.modelData.muted === true
          width: grid.tileW
          height: page.tileH
          radius: 12
          fillColor: Qt.rgba(1, 1, 1, 0.065)
          hoverColor: Qt.rgba(1, 1, 1, 0.11)
          pressColor: Qt.rgba(1, 1, 1, 0.155)
          opacity: tile.muted ? 0.58 : 1
          onClicked: if (page.island) page.island.openBlipChat(tile.modelData.chat)

          Rectangle {
            id: avatar
            x: 12
            anchors.verticalCenter: parent.verticalCenter
            width: 34; height: 34; radius: 17
            color: Qt.rgba(1, 1, 1, 0.14)

            Face {
              anchors.centerIn: parent
              visible: tile.modelData.initials !== ""
              text: tile.modelData.initials
              color: "white"
              font.pixelSize: 12
              font.weight: Font.DemiBold
            }
            NotchIcon {
              anchors.centerIn: parent
              visible: tile.modelData.initials === ""
              width: 16; height: 16
              name: "messages"
              color: "white"
              opacity: 0.8
            }
          }

          Face {
            anchors.left: avatar.right
            anchors.leftMargin: 10
            anchors.right: badge.left
            anchors.rightMargin: 8
            anchors.verticalCenter: parent.verticalCenter
            text: tile.modelData.label
            color: "white"
            opacity: 0.94
            font.pixelSize: 12
            font.weight: Font.Medium
            elide: Text.ElideRight
          }

          Rectangle {
            id: badge
            visible: badgeLabel.text !== ""
            anchors.right: parent.right
            anchors.rightMargin: 12
            anchors.verticalCenter: parent.verticalCenter
            width: Math.max(24, badgeLabel.implicitWidth + 14)
            height: 21; radius: 10.5
            color: tile.muted ? "transparent" : Qt.rgba(1, 1, 1, 0.16)
            border.width: tile.muted ? 1 : 0
            border.color: Qt.rgba(1, 1, 1, 0.36)

            Face {
              id: badgeLabel
              anchors.centerIn: parent
              text: tile.modelData.badge
              color: "white"
              opacity: tile.muted ? 0.72 : 0.95
              font.pixelSize: 11
              font.weight: Font.DemiBold
            }
          }
        }
      }
    }

    EmptyState {
      visible: page.rows.length === 0
      width: parent.width
      height: page.emptyH
      icon: "messages"
      title: "All caught up"
      hint: "Unread Blip chats show here"
    }
  }
}

import QtQuick 6.11
import "Layout.js" as Layout

// Messages: Blip's unread chats as two columns of soft tiles. Each tile is an
// avatar, the chat label and its unread badge. A summary pill and Open Blip sit
// above. Clicking a tile opens that chat through the root's openBlipChat(),
// which only passes ids Blip's own toast would accept. Counts only: message text
// is never read (More.js).
Item {
  id: page
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property var island: null
  property int maxRows: 0

  readonly property var rows: page.island ? page.island.messages.rows : []
  readonly property int unread: page.island ? page.island.messages.unread : 0
  readonly property int cols: Layout.messages.cols
  readonly property int maxList: 6
  readonly property int sectionGap: Layout.messages.sectionGap
  readonly property int colGap: Layout.messages.colGap
  readonly property int rowGap: Layout.messages.rowGap
  readonly property int rowH: Layout.messages.headH
  readonly property int tileH: Layout.messages.tileH
  readonly property int emptyH: Layout.messages.emptyH

  Theme { id: defaultTheme }

  function count() { return Math.min(page.maxList, page.rows.length) }
  function heightFor(n) {
    if (n <= 0) return page.rowH + page.sectionGap + page.emptyH
    var r = Math.ceil(n / page.cols)
    return page.rowH + page.sectionGap + Layout.stackHeight(r, page.tileH, page.rowGap)
  }

  Column {
    width: parent.width
    spacing: page.sectionGap

    Item {
      width: parent.width
      height: page.rowH

      Rectangle {
        visible: page.unread > 0
        anchors.left: parent.left
        anchors.verticalCenter: parent.verticalCenter
        width: summaryRow.implicitWidth + Layout.messages.summaryPad * 2
        height: Layout.messages.summaryH
        radius: Layout.messages.summaryH / 2
        color: page.t.hover

        Row {
          id: summaryRow
          anchors.centerIn: parent
          spacing: 6

          Rectangle {
            anchors.verticalCenter: parent.verticalCenter
            width: 6; height: 6; radius: 3
            color: page.t.positive
          }
          Face {
            text: page.unread + " unread"
            color: page.t.text
            opacity: 0.86
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.DemiBold
          }
        }
      }

      DnButton {
        theme: page.theme
        id: openBlip
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        width: Layout.messages.actionW; height: Layout.messages.actionH
        radius: Layout.messages.actionH / 2
        fillColor: page.t.accent
        hoverColor: page.t.accentHover
        pressColor: page.t.accentPressed
        onClicked: if (page.island) page.island.openBlip()

        Face {
          anchors.centerIn: parent
          text: "Open Blip"
          color: page.t.accentText
          font.pixelSize: Math.round(12 * t.fontScale)
          font.weight: Font.DemiBold
        }
      }
    }

    Grid {
      id: grid
      width: parent.width
      columns: page.cols
      columnSpacing: page.colGap
      rowSpacing: page.rowGap
      visible: page.rows.length > 0
      readonly property real tileW: Layout.evenColumnWidth(width, page.cols, page.colGap)

      Repeater {
        model: page.rows.slice(0, Math.max(0, page.maxRows))

        DnButton {
        theme: page.theme
          id: tile
          required property var modelData
          readonly property bool muted: tile.modelData.muted === true
          width: grid.tileW
          height: page.tileH
          radius: 12
          fillColor: page.t.hover
          hoverColor: page.t.selected
          pressColor: page.t.pressed
          opacity: tile.muted ? 0.58 : 1
          onClicked: if (page.island) page.island.openBlipChat(tile.modelData.chat)

          Rectangle {
            id: avatar
            x: Layout.messages.tilePad
            anchors.verticalCenter: parent.verticalCenter
            width: Layout.messages.avatar; height: Layout.messages.avatar
            radius: Layout.messages.avatar / 2
            color: page.t.selected

            Face {
              anchors.centerIn: parent
              visible: tile.modelData.initials !== ""
              text: tile.modelData.initials
              color: page.t.text
              font.pixelSize: Math.round(12 * t.fontScale)
              font.weight: Font.DemiBold
            }
            NotchIcon {
              theme: page.theme
              anchors.centerIn: parent
              visible: tile.modelData.initials === ""
              width: 16; height: 16
              name: "messages"
              color: page.t.text
              opacity: 0.8
            }
          }

          Face {
            anchors.left: avatar.right
            anchors.leftMargin: Layout.messages.avatarGap
            anchors.right: badge.left
            anchors.rightMargin: Layout.messages.avatarGap
            anchors.verticalCenter: parent.verticalCenter
            text: tile.modelData.label
            color: page.t.text
            opacity: 0.94
            font.pixelSize: Math.round(12 * t.fontScale)
            font.weight: Font.Medium
            elide: Text.ElideRight
          }

          Rectangle {
            id: badge
            visible: badgeLabel.text !== ""
            anchors.right: parent.right
            anchors.rightMargin: Layout.messages.tilePad
            anchors.verticalCenter: parent.verticalCenter
            width: Math.max(Layout.messages.badgeMinW,
              badgeLabel.implicitWidth + Layout.messages.badgePad)
            height: Layout.messages.badgeH; radius: Layout.messages.badgeH / 2
            color: tile.muted ? "transparent" : page.t.accent
            border.width: tile.muted ? 1 : 0
            border.color: page.t.border

            Face {
              id: badgeLabel
              anchors.centerIn: parent
              text: tile.modelData.badge
              color: tile.muted ? page.t.muted : page.t.accentText
              font.pixelSize: Math.round(11 * t.fontScale)
              font.weight: Font.DemiBold
            }
          }
        }
      }
    }

    EmptyState {
      theme: page.theme
      visible: page.rows.length === 0
      width: parent.width
      height: page.emptyH
      icon: "messages"
      title: "All caught up"
      hint: "Unread Blip chats show here"
    }
  }
}

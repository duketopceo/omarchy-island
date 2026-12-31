import QtQuick 6.11

// Context menu for the shelf row/selection. It exposes only actions that
// exist for the current selection: Open, Reveal in Folder (single row only),
// Copy Path(s), Remove. Clear All lives in the shelf toolbar. Position is
// clamped inside the page so a single-row card never clips the menu.
Item {
  id: menu
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property real preferredX: 0
  property real preferredY: 0
  property real availW: 0
  property real availH: 0
  property int selectedCount: 0
  property bool canOpen: true
  property bool canReveal: false
  property bool canCopy: true
  property bool canRemove: true
  property bool actionsEnabled: true

  signal openRequested()
  signal revealRequested()
  signal copyRequested()
  signal removeRequested()

  readonly property int pad: 4
  readonly property int itemH: 22
  readonly property int itemGap: 2
  readonly property int menuW: 176
  Theme { id: defaultTheme }

  width: menuW
  height: column.implicitHeight + pad * 2
  x: Math.max(4, Math.min(Math.max(4, availW - width - 4), preferredX))
  y: Math.max(4, Math.min(Math.max(4, availH - height - 4), preferredY))

  Rectangle {
    anchors.fill: parent
    radius: 11
    color: menu.t.surface
    border.width: 1
    border.color: menu.t.border
  }

  Column {
    id: column
    x: menu.pad
    y: menu.pad
    width: menu.width - menu.pad * 2
    spacing: menu.itemGap

    ShelfMenuItem {
      theme: menu.theme
      visible: menu.canOpen
      enabled: menu.actionsEnabled && menu.canOpen
      label: menu.selectedCount > 1 ? "Open " + menu.selectedCount + " Files" : "Open"
      onClicked: menu.openRequested()
    }
    ShelfMenuItem {
      theme: menu.theme
      visible: menu.canReveal
      enabled: menu.actionsEnabled && menu.canReveal
      label: "Reveal in Folder"
      onClicked: menu.revealRequested()
    }
    ShelfMenuItem {
      theme: menu.theme
      visible: menu.canCopy
      enabled: menu.actionsEnabled && menu.canCopy
      label: menu.selectedCount > 1 ? "Copy " + menu.selectedCount + " Paths" : "Copy Path"
      onClicked: menu.copyRequested()
    }
    ShelfMenuItem {
      theme: menu.theme
      visible: menu.canRemove
      enabled: menu.actionsEnabled && menu.canRemove
      label: menu.selectedCount > 1 ? "Remove " + menu.selectedCount : "Remove"
      danger: true
      onClicked: menu.removeRequested()
    }
  }
}

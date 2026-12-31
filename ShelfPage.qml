import QtQuick 6.11
import Quickshell
import "Presentation.js" as Presentation
import "Layout.js" as Layout
import "Shelf.js" as Shelf

// Shelf: the files dropped on the pill, newest first (or oldest first when
// reverseOrder is on). Four rows show at once and the rest scroll inside the
// card's fixed height. Rows support selection (click, Shift/Ctrl-click,
// keyboard), a batch toolbar, a context menu, and Wayland drag-out using
// text/uri-list + text/plain for exactly the selected existing rows in visible
// order. All mutations go through Island/ShelfSource; this page never removes
// or saves anything optimistically and shows the helper's busy/error state.
FocusScope {
  id: page
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property var island: null
  property int maxRows: 0

  readonly property int cap: 4
  readonly property int rowH: Layout.shelf.rowH
  readonly property int gap: Layout.shelf.gap
  readonly property int emptyH: Layout.shelf.emptyH
  readonly property int toolbarH: Layout.shelf.actionH
  readonly property int toolbarGap: Layout.shelf.gap
  readonly property int toolbarTotal: page.toolbarH + page.toolbarGap
  readonly property var rows: page.island ? page.island.shelfRows : []
  Theme { id: defaultTheme }

  readonly property bool busy: page.island ? page.island.shelfBusy === true : false
  readonly property bool loading: page.island ? page.island.shelfLoading === true : false
  readonly property string error: page.island && page.island.shelfError
    ? String(page.island.shelfError) : ""
  readonly property bool actionsEnabled: !page.busy && !page.loading
  readonly property bool canRetry: page.island !== null && typeof page.island.shelfReload === "function"
  readonly property bool canOpenAction: page.island !== null && (
    typeof page.island.shelfOpenMany === "function" || typeof page.island.shelfOpen === "function")
  readonly property bool canRevealAction: page.island !== null && typeof page.island.shelfShow === "function"
  readonly property bool canCopyAction: page.island !== null
  readonly property bool canRemoveAction: page.island !== null && (
    typeof page.island.shelfRemoveMany === "function" || typeof page.island.shelfRemove === "function")
  readonly property bool canClearAction: page.island !== null && (
    typeof page.island.shelfClear === "function" || typeof page.island.shelfRemove === "function")

  property var selection: Shelf.emptySelection()
  property var selectedPaths: []
  readonly property int selectedCount: page.selectedPaths.length
  property int activeIndex: -1

  property bool menuOpen: false
  property real menuX: 0
  property real menuY: 0
  property string menuPath: ""
  property int lastDragAction: -1

  focus: page.visible
  clip: false

  function count() { return Presentation.reservedRows(page.rows.length, page.cap) }
  function heightFor(n) {
    var list = Presentation.listHeight({ rows: n, rowH: page.rowH, gap: page.gap,
      empty: page.rows.length === 0, noteH: page.emptyH })
    return page.rows.length > 0 ? page.toolbarTotal + list : list
  }

  readonly property real maxScroll: Math.max(0, flick.contentHeight - flick.height)
  onMaxScrollChanged: if (flick.contentY > page.maxScroll) flick.contentY = page.maxScroll

  Component.onCompleted: page.syncSelectedPaths()
  onSelectionChanged: page.syncSelectedPaths()

  function samePaths(a, b) {
    if (!a || !b || a.length !== b.length) return false
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }

  function sameSelection(a, b) {
    if (!a || !b || a.anchor !== b.anchor) return false
    return page.samePaths(a.selected, b.selected)
  }

  function syncSelectedPaths() {
    var next = Shelf.selectedPaths(page.selection, page.rows)
    if (page.samePaths(page.selectedPaths, next)) return
    page.selectedPaths = next
  }

  onRowsChanged: {
    var nextSel = Shelf.reconcile(page.selection, page.rows)
    if (!page.sameSelection(page.selection, nextSel)) page.selection = nextSel
    page.syncSelectedPaths()
    if (page.rows.length === 0) {
      page.activeIndex = -1
      page.menuOpen = false
    } else if (page.activeIndex >= page.rows.length) {
      page.activeIndex = page.rows.length - 1
    }
    if (page.menuOpen && page.selectedCount === 0) page.menuOpen = false
  }

  onVisibleChanged: {
    if (page.visible) {
      flick.contentY = 0
      page.forceActiveFocus()
      if (page.island && typeof page.island.shelfRefresh === "function")
        page.island.shelfRefresh()
    } else {
      page.menuOpen = false
      page.selection = Shelf.emptySelection()
      page.activeIndex = -1
    }
  }

  function isSelected(path) {
    return page.selection.selected.indexOf(path) >= 0
  }

  function rowIndex(path) {
    for (var i = 0; i < page.rows.length; i++)
      if (page.rows[i].path === path) return i
    return -1
  }

  function openMenuAt(path, px, py) {
    var idx = page.rowIndex(path)
    if (idx < 0) return
    if (!page.isSelected(path))
      page.selection = Shelf.clickSelection(page.selection, page.rows, path, {})
    page.activeIndex = idx
    page.menuPath = path
    page.menuX = px
    page.menuY = py
    page.menuOpen = true
  }

  function moveCursorTo(index, shift, toggle) {
    var n = page.rows.length
    if (n === 0) return
    var idx = Math.max(0, Math.min(n - 1, index))
    page.activeIndex = idx
    page.selection = Shelf.clickSelection(page.selection, page.rows, page.rows[idx].path,
      { shift: shift, toggle: toggle })
  }

  function dragPayloadFor(path) {
    var sel = page.isSelected(path) ? page.selection : { selected: [path], anchor: path }
    return Shelf.dragPayload(sel, page.rows)
  }

  // ---- actions (prefer Island wiring, keep existing single-row methods as fallback) ----

  function batchOpen(paths) {
    if (!page.island || !paths || paths.length === 0 || !page.actionsEnabled) return
    if (typeof page.island.shelfOpenMany === "function") {
      page.island.shelfOpenMany(paths)
      return
    }
    if (typeof page.island.shelfOpen === "function") {
      for (var i = 0; i < paths.length; i++) page.island.shelfOpen(paths[i])
    }
  }

  function reveal(path) {
    if (!page.island || !path || !page.actionsEnabled) return
    if (typeof page.island.shelfShow === "function") page.island.shelfShow(path)
  }

  function batchCopy(paths) {
    if (!page.island || !paths || paths.length === 0 || !page.actionsEnabled) return
    if (typeof page.island.shelfCopyPaths === "function") {
      page.island.shelfCopyPaths(paths)
      return
    }
    if (paths.length === 1 && typeof page.island.shelfCopy === "function") {
      page.island.shelfCopy(paths[0])
      return
    }
    Quickshell.execDetached(["wl-copy", "--", paths.join("\n")])
  }

  function batchRemove(paths) {
    if (!page.island || !paths || paths.length === 0 || !page.actionsEnabled) return
    if (typeof page.island.shelfRemoveMany === "function") {
      page.island.shelfRemoveMany(paths)
      return
    }
    if (typeof page.island.shelfRemove === "function") {
      for (var i = 0; i < paths.length; i++) page.island.shelfRemove(paths[i])
    }
  }

  function clearAll() {
    if (!page.island || !page.actionsEnabled) return
    if (typeof page.island.shelfClear === "function") {
      page.island.shelfClear()
      return
    }
    if (typeof page.island.shelfRemove === "function") {
      var paths = []
      for (var i = 0; i < page.rows.length; i++) paths.push(page.rows[i].path)
      for (var j = 0; j < paths.length; j++) page.island.shelfRemove(paths[j])
    }
  }

  function retry() {
    if (!page.island || !page.canRetry) return
    page.island.shelfReload()
  }

  Keys.onPressed: function(event) {
    var mods = event.modifiers
    var shift = (mods & Qt.ShiftModifier) !== 0
    var ctrl = (mods & (Qt.ControlModifier | Qt.MetaModifier)) !== 0
    if (page.menuOpen && event.key === Qt.Key_Escape) {
      page.menuOpen = false
      event.accepted = true
      return
    }
    var n = page.rows.length
    if (n === 0) return
    if (event.key === Qt.Key_Down || event.key === Qt.Key_Up) {
      var from = page.activeIndex
      var idx = from
      if (idx < 0) idx = event.key === Qt.Key_Down ? 0 : n - 1
      else idx = idx + (event.key === Qt.Key_Down ? 1 : -1)
      page.moveCursorTo(idx, shift, ctrl)
      event.accepted = true
      return
    }
    if (event.key === Qt.Key_Home || event.key === Qt.Key_End) {
      page.moveCursorTo(event.key === Qt.Key_Home ? 0 : n - 1, shift, ctrl)
      event.accepted = true
      return
    }
    if (event.key === Qt.Key_Space) {
      var target = page.activeIndex >= 0 && page.activeIndex < n
        ? page.rows[page.activeIndex].path
        : (page.selection.anchor !== "" ? page.selection.anchor : page.rows[0].path)
      if (page.activeIndex < 0) page.activeIndex = page.rowIndex(target)
      page.selection = Shelf.clickSelection(page.selection, page.rows, target, { toggle: true })
      event.accepted = true
      return
    }
    if (event.key === Qt.Key_A && ctrl) {
      page.selection = Shelf.selectAll(page.rows)
      event.accepted = true
      return
    }
    if (event.key === Qt.Key_Delete || event.key === Qt.Key_Backspace) {
      if (page.selectedCount > 0) {
        page.batchRemove(page.selectedPaths)
        event.accepted = true
      }
      return
    }
    if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
      if (page.selectedCount > 0) {
        page.batchOpen(page.selectedPaths)
        event.accepted = true
      }
      return
    }
    if (event.key === Qt.Key_Escape) {
      if (page.selectedCount > 0) {
        page.selection = Shelf.emptySelection()
        event.accepted = true
      }
    }
  }

  component ActionButton: DnButton {
    id: action
    property string label: ""
    property bool danger: false
    width: actionLabel.implicitWidth + Layout.shelf.actionPad * 2
    height: Layout.shelf.actionH
    radius: 8
    theme: page.theme
    fillColor: action.danger ? action.t.selected : action.t.hover
    hoverColor: action.danger ? action.t.selected : action.t.hover
    pressColor: action.t.pressed

    Face {
      id: actionLabel
      anchors.centerIn: parent
      text: action.label
      color: action.danger ? action.t.urgent : action.t.text
      font.pixelSize: Math.round(11 * t.fontScale)
      font.weight: Font.DemiBold
    }
  }

  // ---- toolbar ----
  Item {
    id: toolbar
    visible: page.rows.length > 0
    width: parent.width
    height: page.toolbarTotal

    Item {
      width: parent.width
      height: page.toolbarH

      Row {
        id: toolbarButtons
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        spacing: Layout.shelf.actionGap

        ActionButton {
          visible: page.selectedCount === 0
          label: "Select All"
          enabled: page.actionsEnabled
          onClicked: page.selection = Shelf.selectAll(page.rows)
        }
        ActionButton {
          visible: page.selectedCount > 0 && page.canOpenAction
          label: "Open"
          enabled: page.actionsEnabled
          onClicked: page.batchOpen(page.selectedPaths)
        }
        ActionButton {
          visible: page.selectedCount > 0 && page.canCopyAction
          label: "Copy Paths"
          enabled: page.actionsEnabled
          onClicked: page.batchCopy(page.selectedPaths)
        }
        ActionButton {
          visible: page.selectedCount > 0 && page.canRemoveAction
          label: "Remove"
          danger: true
          enabled: page.actionsEnabled
          onClicked: page.batchRemove(page.selectedPaths)
        }
        ActionButton {
          visible: page.canClearAction
          label: "Clear All"
          danger: true
          enabled: page.actionsEnabled
          onClicked: page.clearAll()
        }
      }

      Face {
        anchors.left: parent.left
        anchors.right: toolbarButtons.left
        anchors.rightMargin: 10
        anchors.verticalCenter: parent.verticalCenter
        text: page.loading ? "Loading shelf..."
          : page.busy ? "Saving..."
          : page.error !== "" ? page.error
          : page.selectedCount > 0 ? page.selectedCount + " selected"
          : page.rows.length + (page.rows.length === 1 ? " file" : " files")
        color: page.error !== "" && !page.loading && !page.busy ? page.t.urgent : page.t.muted
        font.pixelSize: Math.round(11 * t.fontScale)
        font.weight: Font.Medium
        elide: Text.ElideRight
      }
    }
  }

  Flickable {
    id: flick
    x: 0
    y: page.rows.length > 0 ? page.toolbarTotal : 0
    width: parent.width
    height: Math.max(0, parent.height - y)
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
          required property int index
          width: list.width
          height: page.rowH
          radius: 12
          z: dragGhost.canDrag ? 10 : 0
          color: page.isSelected(cell.modelData.path)
            ? page.t.selected
            : (rowArea.containsMouse ? page.t.hover : "transparent")

          MouseArea {
            id: rowArea
            anchors.fill: parent
            hoverEnabled: true
            preventStealing: true
            acceptedButtons: Qt.LeftButton | Qt.RightButton
            drag.target: rowArea.leftPressed ? dragGhost : null
            drag.axis: Drag.XAndYAxis
            drag.threshold: 8

            property bool leftPressed: false
            property bool pressWasSelected: false
            property bool pressShift: false
            property bool pressToggle: false
            property bool didDrag: false

            onPressed: function(mouse) {
              rowArea.leftPressed = mouse.button === Qt.LeftButton
              rowArea.didDrag = false
              dragGhost.x = mouse.x - dragGhost.width / 2
              dragGhost.y = mouse.y - dragGhost.height / 2
              page.activeIndex = cell.index
              if (mouse.button === Qt.RightButton) {
                var p = cell.mapToItem(page, mouse.x, mouse.y)
                page.openMenuAt(cell.modelData.path, p.x, p.y)
                return
              }
              if (mouse.button !== Qt.LeftButton) return
              rowArea.pressWasSelected = page.isSelected(cell.modelData.path)
              rowArea.pressShift = (mouse.modifiers & Qt.ShiftModifier) !== 0
              rowArea.pressToggle = (mouse.modifiers & (Qt.ControlModifier | Qt.MetaModifier)) !== 0
              if (rowArea.pressShift || rowArea.pressToggle || !rowArea.pressWasSelected) {
                page.selection = Shelf.clickSelection(page.selection, page.rows, cell.modelData.path,
                  { shift: rowArea.pressShift, toggle: rowArea.pressToggle })
              }
            }
            onPositionChanged: function(mouse) {
              if (rowArea.drag.active) rowArea.didDrag = true
            }
            onReleased: function(mouse) {
              rowArea.leftPressed = false
              if (mouse.button !== Qt.LeftButton) return
              var wasDrag = rowArea.didDrag || rowArea.drag.active
              rowArea.didDrag = false
              if (!wasDrag && rowArea.pressWasSelected && !rowArea.pressShift && !rowArea.pressToggle) {
                if (page.selection.selected.length > 1)
                  page.selection = Shelf.clickSelection(page.selection, page.rows, cell.modelData.path, {})
              }
            }
            onCanceled: {
              rowArea.leftPressed = false
              rowArea.didDrag = false
            }
          }

          Rectangle {
            anchors.left: parent.left
            anchors.leftMargin: Layout.shelf.pad
            anchors.verticalCenter: parent.verticalCenter
            width: 14
            height: 14
            radius: 7
            color: "transparent"
            border.width: 1
            border.color: page.isSelected(cell.modelData.path) ? page.t.accent : page.t.border

            Rectangle {
              anchors.centerIn: parent
              width: 8
              height: 8
              radius: 4
              color: page.t.accentText
              visible: page.isSelected(cell.modelData.path)
            }
          }

          Column {
            anchors.left: parent.left
            anchors.leftMargin: Layout.shelf.pad + 14 + 10
            anchors.right: actions.left
            anchors.rightMargin: Layout.shelf.pad
            anchors.verticalCenter: parent.verticalCenter
            spacing: 4

            Face {
              width: parent.width
              text: cell.modelData.name
              color: page.t.text
              font.pixelSize: Math.round(12 * t.fontScale)
              font.weight: Font.DemiBold
              elide: Text.ElideRight
            }
            Face {
              width: parent.width
              text: cell.modelData.dir
              color: page.t.muted
              font.pixelSize: Math.round(10 * t.fontScale)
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
              visible: page.canOpenAction
              label: "Open"
              enabled: page.actionsEnabled
              onClicked: page.batchOpen([cell.modelData.path])
            }
            ActionButton {
              visible: page.canRevealAction
              label: "Folder"
              enabled: page.actionsEnabled
              onClicked: page.reveal(cell.modelData.path)
            }
            ActionButton {
              visible: page.canCopyAction
              label: "Copy"
              enabled: page.actionsEnabled
              onClicked: page.batchCopy([cell.modelData.path])
            }
            ActionButton {
              visible: page.canRemoveAction
              label: "Remove"
              danger: true
              enabled: page.actionsEnabled
              onClicked: page.batchRemove([cell.modelData.path])
            }
          }

          Rectangle {
            anchors.fill: parent
            radius: parent.radius
            color: "transparent"
            border.width: 1
            border.color: page.t.focus
            visible: page.activeIndex === cell.index
            z: 2
          }

          Rectangle {
            id: dragGhost
            width: 100
            height: 28
            radius: 9
            color: page.t.surface
            border.width: 1
            border.color: page.t.divider
            visible: dragGhost.canDrag
            z: 20

            readonly property var payload: page.dragPayloadFor(cell.modelData.path)
            readonly property bool canDrag: rowArea.drag.active &&
              dragGhost.payload.paths.length > 0 && page.actionsEnabled

            Drag.active: dragGhost.canDrag
            Drag.dragType: Drag.Automatic
            Drag.mimeData: ({
              "text/uri-list": dragGhost.payload.uriList,
              "text/plain": dragGhost.payload.text
            })
            Drag.supportedActions: Qt.CopyAction
            Drag.proposedAction: Qt.CopyAction
            Drag.hotSpot.x: dragGhost.width / 2
            Drag.hotSpot.y: dragGhost.height / 2
            Drag.onDragFinished: function(action) {
              page.lastDragAction = action
              dragGhost.x = 0
              dragGhost.y = 0
            }

            Face {
              anchors.left: parent.left
              anchors.leftMargin: 10
              anchors.right: parent.right
              anchors.rightMargin: 10
              anchors.verticalCenter: parent.verticalCenter
              text: dragGhost.payload.paths.length > 1
                ? dragGhost.payload.paths.length + " files" : cell.modelData.name
              color: page.t.text
              font.pixelSize: Math.round(11 * t.fontScale)
              font.weight: Font.DemiBold
              elide: Text.ElideRight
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
    y: flick.y + (page.maxScroll > 0 ? Math.round((flick.height - height) * flick.contentY / page.maxScroll) : 0)
    color: page.t.border
  }

  EmptyState {
    theme: page.theme
    visible: page.rows.length === 0 && !page.loading && page.error === ""
    width: parent.width
    height: page.emptyH
    icon: "shelf"
    title: "Drop files on the island"
    hint: "Dropped files wait here for an hour"
  }

  Item {
    visible: page.rows.length === 0 && !page.loading && page.error !== ""
    width: parent.width
    height: page.emptyH

    Column {
      anchors.centerIn: parent
      width: Math.min(parent.width - 32, 420)
      spacing: 6

      NotchIcon {
        theme: page.theme
        anchors.horizontalCenter: parent.horizontalCenter
        width: 24
        height: 24
        name: "shelf"
        color: page.t.muted
      }
      Face {
        anchors.horizontalCenter: parent.horizontalCenter
        text: "Shelf unavailable"
        color: page.t.text
        font.pixelSize: Math.round(13 * t.fontScale)
        font.weight: Font.DemiBold
      }
      Face {
        width: parent.width
        horizontalAlignment: Text.AlignHCenter
        text: page.error
        color: page.t.urgent
        font.pixelSize: Math.round(11 * t.fontScale)
        font.weight: Font.Medium
        wrapMode: Text.Wrap
        maximumLineCount: 2
        elide: Text.ElideRight
      }
      ActionButton {
        anchors.horizontalCenter: parent.horizontalCenter
        visible: page.canRetry
        label: "Retry"
        enabled: page.actionsEnabled
        onClicked: page.retry()
      }
    }
  }

  Item {
    visible: page.rows.length === 0 && page.loading
    width: parent.width
    height: page.emptyH

    Face {
      anchors.centerIn: parent
      text: "Loading shelf..."
      color: page.t.muted
      font.pixelSize: Math.round(11 * t.fontScale)
      font.weight: Font.Medium
    }
  }

  // Menu backdrop: closes the menu before any row under it sees the click.
  Rectangle {
    anchors.fill: parent
    visible: page.menuOpen
    color: page.t.scrim
    z: 39
  }
  MouseArea {
    anchors.fill: parent
    visible: page.menuOpen
    z: 40
    acceptedButtons: Qt.LeftButton | Qt.RightButton
    onClicked: page.menuOpen = false
  }

  ShelfContextMenu {
    id: contextMenu
    theme: page.theme
    visible: page.menuOpen
    z: 50
    preferredX: page.menuX
    preferredY: page.menuY
    availW: page.width
    availH: page.height
    selectedCount: page.selectedCount
    canOpen: page.selectedCount > 0 && page.canOpenAction
    canReveal: page.selectedCount === 1 && page.canRevealAction
    canCopy: page.selectedCount > 0 && page.canCopyAction
    canRemove: page.selectedCount > 0 && page.canRemoveAction
    actionsEnabled: page.actionsEnabled

    onOpenRequested: {
      page.menuOpen = false
      page.batchOpen(page.selectedPaths)
    }
    onRevealRequested: {
      page.menuOpen = false
      if (page.selectedPaths.length === 1) page.reveal(page.selectedPaths[0])
    }
    onCopyRequested: {
      page.menuOpen = false
      page.batchCopy(page.selectedPaths)
    }
    onRemoveRequested: {
      page.menuOpen = false
      page.batchRemove(page.selectedPaths)
    }
  }
}

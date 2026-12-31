import QtQuick 6.11

// One compact context-menu row. The row height keeps a four-item menu inside
// the smallest (single-row) shelf card.
DnButton {
  id: item

  property string label: ""
  property bool danger: false

  width: parent ? parent.width : 0
  height: 22
  radius: 6
  fillColor: "transparent"
  hoverColor: item.danger ? item.t.selected : item.t.hover
  pressColor: item.t.pressed

  Face {
    anchors.left: parent.left
    anchors.leftMargin: 10
    anchors.right: parent.right
    anchors.rightMargin: 10
    anchors.verticalCenter: parent.verticalCenter
    text: item.label
    color: item.danger ? item.t.urgent : item.t.text
    font.pixelSize: Math.round(11 * t.fontScale)
    font.weight: Font.Medium
    elide: Text.ElideRight
  }
}

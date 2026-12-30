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
  hoverColor: item.danger ? Qt.rgba(1, 0.27, 0.23, 0.22) : Qt.rgba(1, 1, 1, 0.10)
  pressColor: item.danger ? Qt.rgba(1, 0.27, 0.23, 0.32) : Qt.rgba(1, 1, 1, 0.16)

  Face {
    anchors.left: parent.left
    anchors.leftMargin: 10
    anchors.right: parent.right
    anchors.rightMargin: 10
    anchors.verticalCenter: parent.verticalCenter
    text: item.label
    color: item.danger ? "#ff7a70" : "#ffffff"
    opacity: 0.92
    font.pixelSize: 11
    font.weight: Font.Medium
    elide: Text.ElideRight
  }
}

import QtQuick 6.11

// Quiet centered empty state for the utility pages.
Item {
  id: empty
  property string icon: "messages"
  property string title: ""
  property string hint: ""

  Column {
    anchors.centerIn: parent
    spacing: 6

    NotchIcon {
      anchors.horizontalCenter: parent.horizontalCenter
      width: 30; height: 30
      name: empty.icon
      color: "white"
      opacity: 0.34
    }
    Face {
      anchors.horizontalCenter: parent.horizontalCenter
      text: empty.title
      color: "white"
      opacity: 0.9
      font.pixelSize: 13
      font.weight: Font.DemiBold
    }
    Face {
      anchors.horizontalCenter: parent.horizontalCenter
      text: empty.hint
      color: "white"
      opacity: 0.48
      font.pixelSize: 11
      font.weight: Font.Medium
    }
  }
}

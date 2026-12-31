import QtQuick 6.11

// Quiet centered empty state for the utility pages.
Item {
  id: empty
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups
  property string icon: "messages"
  property string title: ""
  property string hint: ""

  Theme { id: defaultTheme }

  Column {
    anchors.centerIn: parent
    spacing: 6

    NotchIcon {
      theme: empty.theme
      anchors.horizontalCenter: parent.horizontalCenter
      width: 30; height: 30
      name: empty.icon
      color: empty.t.text
      opacity: 0.34
    }
    Face {
      anchors.horizontalCenter: parent.horizontalCenter
      text: empty.title
      color: empty.t.text
      opacity: 0.9
      font.pixelSize: Math.round(13 * t.fontScale)
      font.weight: Font.DemiBold
    }
    Face {
      anchors.horizontalCenter: parent.horizontalCenter
      text: empty.hint
      color: empty.t.text
      opacity: 0.48
      font.pixelSize: Math.round(11 * t.fontScale)
      font.weight: Font.Medium
    }
  }
}

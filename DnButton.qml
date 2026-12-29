import QtQuick 6.11

// Minimal DynamicNotch control surface: rounded plate, instant hover tint,
// press scale, full-size pointer target, disabled state with no hover.
Item {
  id: btn
  property bool enabled: true
  property real radius: height / 2
  property color fillColor: "transparent"
  property color hoverColor: Qt.rgba(1, 1, 1, 0.10)
  property color pressColor: Qt.rgba(1, 1, 1, 0.16)
  property real disabledOpacity: 0.45
  property alias hovered: area.containsMouse
  property alias pressed: area.pressed
  default property alias content: body.data
  signal clicked()

  opacity: enabled ? 1 : disabledOpacity

  Rectangle {
    id: plate
    anchors.fill: parent
    radius: btn.radius
    color: area.pressed ? btn.pressColor : (area.containsMouse && btn.enabled ? btn.hoverColor : btn.fillColor)
    Behavior on color { ColorAnimation { duration: 80 } }
  }
  Item {
    id: body
    anchors.fill: parent
    scale: area.pressed && btn.enabled ? 0.94 : 1
    Behavior on scale { NumberAnimation { duration: 90 } }
  }
  MouseArea {
    id: area
    anchors.fill: parent
    hoverEnabled: true
    enabled: btn.enabled
    cursorShape: Qt.PointingHandCursor
    onClicked: btn.clicked()
  }
}

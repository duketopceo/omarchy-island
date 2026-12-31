import QtQuick 6.11

// Minimal DynamicNotch control surface: rounded plate, instant hover tint,
// press scale, full-size pointer target, disabled state with no hover.
Item {
  id: btn
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups
  property bool enabled: true
  property real radius: height / 2
  property color fillColor: "transparent"
  property color hoverColor: btn.t.hover
  property color pressColor: btn.t.pressed
  property real disabledOpacity: 0.45
  property alias hovered: area.containsMouse
  property alias pressed: area.pressed
  default property alias content: body.data
  signal clicked()

  opacity: enabled ? 1 : disabledOpacity
  Theme { id: defaultTheme }

  Rectangle {
    id: focusRing
    anchors.fill: parent
    anchors.margins: -2
    radius: btn.radius + 2
    color: "transparent"
    border.width: 2
    border.color: btn.t.focus
    visible: btn.enabled && area.activeFocus
    z: 10
  }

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
    focus: false
    activeFocusOnTab: true
    onPressed: if (btn.enabled) area.forceActiveFocus()
    cursorShape: Qt.PointingHandCursor
    onClicked: btn.clicked()
  }
}

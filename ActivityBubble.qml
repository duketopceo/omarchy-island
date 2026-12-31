import QtQuick 6.11
import qs.Commons as Commons

// Detached secondary activity bubble (R1). It renders only the normalized
// minimal-view descriptor from Activity.js and never overlaps the notch body.
// Activation is a real pointer target with its own disjoint mask region.
Item {
  id: bubble

  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups
  property var activity: null
  Theme { id: defaultTheme }
  signal activated()

  readonly property var minimal: bubble.activity
    ? (bubble.activity.minimal || ({
        text: String(bubble.activity.text || ""),
        glyph: String(bubble.activity.glyph || "")
      }))
    : ({ text: "", glyph: "" })
  readonly property string glyphText: String(bubble.minimal.glyph || "")
  readonly property string labelText: String(bubble.minimal.text || "")
  property bool hovered: false

  Rectangle {
    id: plate
    anchors.fill: parent
    radius: height / 2
    color: bubble.t.surface
    border.width: 1
    border.color: bubble.hovered ? bubble.t.border : bubble.t.divider

    Row {
      id: row
      anchors.centerIn: parent
      spacing: 5
      width: Math.min(implicitWidth, Math.max(0, bubble.width - 16))

      Face {
        visible: bubble.glyphText !== ""
        icon: true
        anchors.verticalCenter: parent.verticalCenter
        text: bubble.glyphText
        color: bubble.t.text
        font.pixelSize: Math.round(13 * t.fontScale)
        font.weight: Font.Medium
      }
      Face {
        visible: bubble.labelText !== ""
        anchors.verticalCenter: parent.verticalCenter
        width: Math.min(implicitWidth, Math.max(0, bubble.width - 16 - (bubble.glyphText !== "" ? 18 : 0)))
        text: bubble.labelText
        color: bubble.t.text
        font.pixelSize: Math.round(12 * t.fontScale)
        font.weight: Font.Medium
        elide: Text.ElideRight
        maximumLineCount: 1
      }
    }
  }

  HoverHandler {
    id: hover
    enabled: bubble.visible
    cursorShape: Qt.PointingHandCursor
    onHoveredChanged: bubble.hovered = hover.hovered
  }

  TapHandler {
    id: tap
    enabled: bubble.visible
    acceptedButtons: Qt.LeftButton
    gesturePolicy: TapHandler.ReleaseWithinBounds
    onTapped: bubble.activated()
  }
}

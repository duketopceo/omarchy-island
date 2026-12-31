import QtQuick 6.11

// DynamicNotch charging row: title left, percentage and a live battery gauge
// right. Red at 20% or below, green otherwise.
Item {
  id: row
  property var theme: null
  readonly property var t: theme ? theme.notifications : defaultTheme.notifications
  property string title: "Charging"
  property real level: 0
  property string percentText: ""
  readonly property real clamped: Math.max(0, Math.min(1, Number(row.level) || 0))
  readonly property color tint: row.clamped <= 0.2 ? row.t.urgent : row.t.positive
  Theme { id: defaultTheme }
  readonly property string pct: row.percentText !== "" ? row.percentText : Math.round(row.clamped * 100) + "%"

  Face {
    x: 16
    anchors.verticalCenter: parent.verticalCenter
    text: row.title
    color: row.t.text
    font.pixelSize: Math.round(14 * t.fontScale)
    font.weight: Font.Medium
  }

  Face {
    id: pctText
    anchors.right: battery.left
    anchors.rightMargin: 8
    anchors.verticalCenter: parent.verticalCenter
    text: row.pct
    color: row.tint
    font.pixelSize: Math.round(14 * t.fontScale)
    font.weight: Font.DemiBold
    font.features: ({ "tnum": 1 })
  }

  Rectangle {
    id: battery
    x: row.width - 16 - width
    anchors.verticalCenter: parent.verticalCenter
    width: 28; height: 16
    radius: 6
    color: "transparent"
    border.width: 1.2
    border.color: Qt.rgba(row.tint.r, row.tint.g, row.tint.b, 0.45)

    Rectangle {
      x: 2
      y: 2
      height: parent.height - 4
      width: Math.max(1, (parent.width - 4) * row.clamped)
      radius: 4
      color: row.tint
    }
  }
  Rectangle {
    x: battery.x + battery.width + 2
    y: row.height / 2 - 3
    width: 2; height: 6; radius: 1
    color: Qt.rgba(row.tint.r, row.tint.g, row.tint.b, row.clamped >= 1 ? 1 : 0.45)
  }
}

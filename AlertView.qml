import QtQuick 6.11

// DynamicNotch compact transient alerts: one row in the black closed body.
// Charging uses the percentage + battery row; other alerts put title left and
// their real detail right.
Item {
  id: view
  property var alert: null
  readonly property bool charging: view.alert !== null && (view.alert.kind === "charging" || view.alert.kind === "battery")
  readonly property real level: view.charging ? Math.max(0, Math.min(1, Number(view.alert.level) || 0)) : 0
  readonly property string percent: view.alert ? Math.round(view.level * 100) + "%" : ""
  readonly property color tint: view.level <= 0.2 ? "#ff453a" : "#34c759"

  ChargingStatus {
    visible: view.charging
    anchors.fill: parent
    title: view.alert ? String(view.alert.title || "Charging") : "Charging"
    level: view.level
    percentText: view.percent
  }

  Item {
    visible: !view.charging
    anchors.fill: parent
    NotchIcon {
      id: glyph
      x: 16
      anchors.verticalCenter: parent.verticalCenter
      width: 17; height: 17
      name: view.alert && view.alert.kind === "bluetooth" ? "headphones" : (view.alert && view.alert.kind === "shelf" ? "shelf" : "messages")
      color: Qt.rgba(1, 1, 1, 0.86)
    }
    Face {
      anchors.left: glyph.right
      anchors.leftMargin: 8
      anchors.right: detail.left
      anchors.rightMargin: 12
      anchors.verticalCenter: parent.verticalCenter
      text: view.alert ? String(view.alert.title || "") : ""
      color: "white"
      font.pixelSize: 14
      font.weight: Font.Medium
      elide: Text.ElideRight
    }
    Face {
      id: detail
      anchors.right: parent.right
      anchors.rightMargin: 16
      anchors.verticalCenter: parent.verticalCenter
      width: Math.min(implicitWidth, parent.width * 0.46)
      text: view.alert ? String(view.alert.detail || "") : ""
      color: Qt.rgba(1, 1, 1, 0.55)
      font.pixelSize: 14
      font.weight: Font.Medium
      elide: Text.ElideRight
      horizontalAlignment: Text.AlignRight
    }
  }
}

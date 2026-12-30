import QtQuick 6.11

// DynamicNotch compact transient alerts: one row in the black closed body.
// Charging uses the percentage + battery row; other alerts put title left and
// their real detail right.
Item {
  id: view
  objectName: "alertView"
  property var alert: null
  readonly property bool charging: view.alert !== null && (view.alert.kind === "charging" || view.alert.kind === "battery")
  readonly property real level: view.charging ? Math.max(0, Math.min(1, Number(view.alert.level) || 0)) : 0
  readonly property string percent: view.alert ? Math.round(view.level * 100) + "%" : ""
  readonly property color tint: view.level <= 0.2 ? "#ff453a" : "#34c759"
  readonly property var actions: view.alert && Array.isArray(view.alert.actions) ? view.alert.actions : []
  readonly property var joinAction: view._action("join")
  readonly property var dismissAction: view._action("dismiss")
  readonly property bool calendarAlert: view.alert !== null && view.alert.kind === "calendar"
  readonly property bool canJoin: view.calendarAlert && view.joinAction !== null &&
    typeof view.joinAction.url === "string" && view.joinAction.url !== ""
  readonly property bool canDismiss: view.calendarAlert && view.dismissAction !== null &&
    typeof view.dismissAction.key === "string" && view.dismissAction.key !== ""
  readonly property bool hasActions: view.canJoin || view.canDismiss
  signal joinRequested(string url)
  signal dismissRequested(string key)

  function _action(name) {
    for (var i = 0; i < view.actions.length; i++) {
      var a = view.actions[i]
      if (a && a.action === name) return a
    }
    return null
  }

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
      name: view.alert && view.alert.kind === "bluetooth" ? "headphones" : (view.alert && view.alert.kind === "shelf" ? "shelf" : (view.alert && view.alert.kind === "calendar" ? "calendar" : "messages"))
      color: Qt.rgba(1, 1, 1, 0.86)
    }
    Face {
      anchors.left: glyph.right
      anchors.leftMargin: 8
      anchors.right: view.hasActions ? actionsRow.left : detail.left
      anchors.rightMargin: view.hasActions ? 6 : 12
      anchors.verticalCenter: parent.verticalCenter
      text: view.alert ? String(view.alert.title || "") : ""
      color: "white"
      font.pixelSize: 14
      font.weight: Font.Medium
      elide: Text.ElideRight
    }
    Face {
      id: detail
      visible: !view.hasActions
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
    Row {
      id: actionsRow
      visible: view.hasActions
      anchors.right: parent.right
      anchors.rightMargin: 8
      anchors.verticalCenter: parent.verticalCenter
      spacing: 4
      DnButton {
        objectName: "alertJoinButton"
        visible: view.canJoin
        width: joinLabel.implicitWidth + 12
        height: 20
        radius: 6
        fillColor: Qt.rgba(1, 1, 1, 0.12)
        hoverColor: Qt.rgba(1, 1, 1, 0.2)
        pressColor: Qt.rgba(1, 1, 1, 0.28)
        onClicked: if (view.canJoin) view.joinRequested(String(view.joinAction.url))
        Face {
          id: joinLabel
          anchors.centerIn: parent
          text: "Join"
          color: "white"
          font.pixelSize: 10
          font.weight: Font.DemiBold
          textFormat: Text.PlainText
        }
      }
      DnButton {
        objectName: "alertDismissButton"
        visible: view.canDismiss
        width: dismissLabel.implicitWidth + 12
        height: 20
        radius: 6
        fillColor: Qt.rgba(1, 1, 1, 0.08)
        hoverColor: Qt.rgba(1, 1, 1, 0.16)
        pressColor: Qt.rgba(1, 1, 1, 0.24)
        onClicked: if (view.canDismiss) view.dismissRequested(String(view.dismissAction.key))
        Face {
          id: dismissLabel
          anchors.centerIn: parent
          text: "Dismiss"
          color: "white"
          font.pixelSize: 10
          font.weight: Font.DemiBold
          textFormat: Text.PlainText
        }
      }
    }
  }
}

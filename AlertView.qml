import QtQuick 6.11

// DynamicNotch compact transient alerts: one row in the black closed body.
// Charging uses the percentage + battery row; other alerts put title left and
// their real detail right.
Item {
  id: view
  objectName: "alertView"
  property var theme: null
  readonly property var t: theme ? theme.notifications : defaultTheme.notifications
  property var alert: null
  Theme { id: defaultTheme }
  readonly property bool charging: view.alert !== null && (view.alert.kind === "charging" || view.alert.kind === "battery")
  readonly property real level: view.charging ? Math.max(0, Math.min(1, Number(view.alert.level) || 0)) : 0
  readonly property string percent: view.alert ? Math.round(view.level * 100) + "%" : ""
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
    theme: view.theme
  }

  Item {
    visible: !view.charging
    anchors.fill: parent
    NotchIcon {
      theme: view.theme
      id: glyph
      x: 16
      anchors.verticalCenter: parent.verticalCenter
      width: 17; height: 17
      name: view.alert && view.alert.kind === "bluetooth" ? "headphones" : (view.alert && view.alert.kind === "shelf" ? "shelf" : (view.alert && view.alert.kind === "calendar" ? "calendar" : "messages"))
      color: view.t.text
    }
    Face {
      anchors.left: glyph.right
      anchors.leftMargin: 8
      anchors.right: view.hasActions ? actionsRow.left : detail.left
      anchors.rightMargin: view.hasActions ? 6 : 12
      anchors.verticalCenter: parent.verticalCenter
      text: view.alert ? String(view.alert.title || "") : ""
      color: view.t.text
      font.pixelSize: Math.round(14 * t.fontScale)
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
      color: view.t.muted
      font.pixelSize: Math.round(14 * t.fontScale)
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
        theme: view.theme
        fillColor: view.t.selected
        hoverColor: view.t.hover
        pressColor: view.t.pressed
        onClicked: if (view.canJoin) view.joinRequested(String(view.joinAction.url))
        Face {
          id: joinLabel
          anchors.centerIn: parent
          text: "Join"
          color: view.t.text
          font.pixelSize: Math.round(10 * t.fontScale)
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
        theme: view.theme
        fillColor: view.t.hover
        hoverColor: view.t.selected
        pressColor: view.t.pressed
        onClicked: if (view.canDismiss) view.dismissRequested(String(view.dismissAction.key))
        Face {
          id: dismissLabel
          anchors.centerIn: parent
          text: "Dismiss"
          color: view.t.text
          font.pixelSize: Math.round(10 * t.fontScale)
          font.weight: Font.DemiBold
          textFormat: Text.PlainText
        }
      }
    }
  }
}

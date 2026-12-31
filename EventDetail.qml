import QtQuick 6.11
import "Calendar.js" as Calendar

// One event's full record: title, date, when, location, description and the
// actions Calendar.js derives from a validated URL descriptor. Join and
// dismiss are requests only; the parent routes them to CalendarSource/alert.
Item {
  id: page
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property var event: null
  readonly property var detail: Calendar.eventDetail(page.event)
  readonly property var joinArgv: Calendar.joinArgv(page.detail)
  readonly property bool canJoin: page.detail.url !== "" && page.joinArgv !== null
  readonly property bool canDismiss: page.detail.key !== ""
  readonly property bool hasEvent: page.detail.key !== ""
  readonly property string dateLabel: page._dateLabel()

  signal closeRequested()
  signal joinRequested(string url)
  signal dismissRequested(string key)

  Theme { id: defaultTheme }

  function _dateLabel() {
    var d = page.detail
    if (!d || typeof d.start !== "number" || !isFinite(d.start)) return ""
    var s = new Date(d.start)
    var out = Calendar.monthShort(d.start) + " " + s.getDate() + ", " + Calendar.year(d.start)
    if (typeof d.end === "number" && isFinite(d.end) && d.end > d.start) {
      var lastMs = d.allDay ? Calendar.startOfDay(d.end - 1) : d.end - 1
      var endDay = Calendar.startOfDay(lastMs)
      var startDay = Calendar.startOfDay(d.start)
      if (endDay > startDay) {
        out += " – " + Calendar.monthShort(endDay) + " " + new Date(endDay).getDate()
        if (new Date(endDay).getFullYear() !== s.getFullYear()) out += ", " + Calendar.year(endDay)
      }
    }
    return out
  }

  Flickable {
    id: flick
    anchors.fill: parent
    visible: page.hasEvent
    contentWidth: width
    contentHeight: body.height
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    interactive: contentHeight > height

    WheelHandler {
      acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
      onWheel: function(event) {
        var maxY = Math.max(0, flick.contentHeight - flick.height)
        flick.contentY = Math.max(0, Math.min(maxY, flick.contentY - event.angleDelta.y / 2))
      }
    }

    Column {
      id: body
      width: flick.width
      spacing: 10

      // Back to the list this event was opened from.
      DnButton {
        theme: page.theme
        id: backButton
        width: 54
        height: 24
        radius: 8
        fillColor: page.t.hover
        hoverColor: page.t.selected
        pressColor: page.t.pressed
        onClicked: page.closeRequested()
        Row {
          anchors.centerIn: parent
          spacing: 3
          Face {
            anchors.verticalCenter: parent.verticalCenter
            text: "‹"
            color: page.t.text
            font.pixelSize: Math.round(14 * t.fontScale)
          }
          Face {
            anchors.verticalCenter: parent.verticalCenter
            text: "Back"
            color: page.t.text
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.DemiBold
          }
        }
      }

      Face {
        width: body.width
        text: page.detail.title
        color: page.t.text
        font.pixelSize: Math.round(17 * t.fontScale)
        font.weight: Font.DemiBold
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
        maximumLineCount: 3
        elide: Text.ElideRight
      }

      Column {
        width: body.width
        spacing: 2
        Face {
          visible: page.dateLabel !== ""
          width: parent.width
          text: page.dateLabel
          color: page.t.muted
          font.pixelSize: Math.round(11 * t.fontScale)
          textFormat: Text.PlainText
          elide: Text.ElideRight
        }
        Face {
          visible: page.detail.when !== ""
          width: parent.width
          text: page.detail.when
          color: page.t.text
          font.pixelSize: Math.round(12 * t.fontScale)
          font.weight: Font.Medium
          textFormat: Text.PlainText
          wrapMode: Text.Wrap
        }
      }

      Row {
        visible: page.canJoin || page.canDismiss
        width: body.width
        height: 28
        spacing: 8

        DnButton {
        theme: page.theme
          visible: page.canJoin
          width: 100
          height: 28
          radius: 14
          fillColor: page.t.accent
          hoverColor: page.t.accentHover
          pressColor: page.t.accentPressed
          onClicked: {
            if (page.joinArgv !== null) page.joinRequested(page.detail.url)
          }
          Face {
            anchors.centerIn: parent
            text: "Join meeting"
            color: page.t.accentText
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.DemiBold
          }
        }

        DnButton {
        theme: page.theme
          visible: page.canDismiss
          width: 102
          height: 28
          radius: 14
          fillColor: page.t.hover
          hoverColor: page.t.selected
          pressColor: page.t.pressed
          onClicked: page.dismissRequested(page.detail.key)
          Face {
            anchors.centerIn: parent
            text: "Dismiss alert"
            color: page.t.text
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.DemiBold
          }
        }
      }
      Column {
        visible: page.detail.location !== ""
        width: body.width
        spacing: 2
        Face {
          text: "LOCATION"
          color: page.t.muted
          font.pixelSize: Math.round(9 * t.fontScale)
          font.weight: Font.DemiBold
          font.letterSpacing: 0.6
          textFormat: Text.PlainText
        }
        Face {
          width: parent.width
          text: page.detail.location
          color: page.t.text
          font.pixelSize: Math.round(12 * t.fontScale)
          textFormat: Text.PlainText
          wrapMode: Text.Wrap
        }
      }

      Column {
        visible: page.detail.description !== ""
        width: body.width
        spacing: 2
        Face {
          text: "DESCRIPTION"
          color: page.t.muted
          font.pixelSize: Math.round(9 * t.fontScale)
          font.weight: Font.DemiBold
          font.letterSpacing: 0.6
          textFormat: Text.PlainText
        }
        Face {
          width: parent.width
          text: page.detail.description
          color: page.t.muted
          font.pixelSize: Math.round(12 * t.fontScale)
          lineHeight: 1.15
          textFormat: Text.PlainText
          wrapMode: Text.Wrap
        }
      }

    }
  }

  // No event selected: honest empty state, no placeholder controls.
  Column {
    anchors.centerIn: parent
    visible: !page.hasEvent
    spacing: 6
    Face {
      anchors.horizontalCenter: parent.horizontalCenter
      text: "No event selected"
      color: page.t.muted
      font.pixelSize: Math.round(12 * t.fontScale)
      textFormat: Text.PlainText
    }
    DnButton {
        theme: page.theme
      anchors.horizontalCenter: parent.horizontalCenter
      width: 54
      height: 24
      radius: 8
      fillColor: page.t.hover
      hoverColor: page.t.selected
      pressColor: page.t.pressed
      onClicked: page.closeRequested()
      Face {
        anchors.centerIn: parent
        text: "Back"
        color: page.t.text
        font.pixelSize: Math.round(11 * t.fontScale)
        font.weight: Font.DemiBold
      }
    }
  }
}

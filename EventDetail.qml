import QtQuick 6.11
import "Calendar.js" as Calendar

// One event's full record: title, date, when, location, description and the
// actions Calendar.js derives from a validated URL descriptor. Join and
// dismiss are requests only; the parent routes them to CalendarSource/alert.
Item {
  id: page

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
        id: backButton
        width: 54
        height: 24
        radius: 8
        fillColor: Qt.rgba(1, 1, 1, 0.07)
        hoverColor: Qt.rgba(1, 1, 1, 0.13)
        pressColor: Qt.rgba(1, 1, 1, 0.18)
        onClicked: page.closeRequested()
        Row {
          anchors.centerIn: parent
          spacing: 3
          Face {
            anchors.verticalCenter: parent.verticalCenter
            text: "‹"
            color: "white"
            font.pixelSize: 14
          }
          Face {
            anchors.verticalCenter: parent.verticalCenter
            text: "Back"
            color: "white"
            font.pixelSize: 11
            font.weight: Font.DemiBold
          }
        }
      }

      Face {
        width: body.width
        text: page.detail.title
        color: "white"
        font.pixelSize: 17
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
          color: "white"
          opacity: 0.62
          font.pixelSize: 11
          textFormat: Text.PlainText
          elide: Text.ElideRight
        }
        Face {
          visible: page.detail.when !== ""
          width: parent.width
          text: page.detail.when
          color: "white"
          opacity: 0.88
          font.pixelSize: 12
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
          visible: page.canJoin
          width: 100
          height: 28
          radius: 14
          fillColor: "white"
          hoverColor: "#e6e6e6"
          pressColor: "#cccccc"
          onClicked: {
            if (page.joinArgv !== null) page.joinRequested(page.detail.url)
          }
          Face {
            anchors.centerIn: parent
            text: "Join meeting"
            color: "black"
            font.pixelSize: 11
            font.weight: Font.DemiBold
          }
        }

        DnButton {
          visible: page.canDismiss
          width: 102
          height: 28
          radius: 14
          fillColor: Qt.rgba(1, 1, 1, 0.08)
          hoverColor: Qt.rgba(1, 1, 1, 0.14)
          pressColor: Qt.rgba(1, 1, 1, 0.2)
          onClicked: page.dismissRequested(page.detail.key)
          Face {
            anchors.centerIn: parent
            text: "Dismiss alert"
            color: "white"
            font.pixelSize: 11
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
          color: "white"
          opacity: 0.4
          font.pixelSize: 9
          font.weight: Font.DemiBold
          font.letterSpacing: 0.6
          textFormat: Text.PlainText
        }
        Face {
          width: parent.width
          text: page.detail.location
          color: "white"
          opacity: 0.86
          font.pixelSize: 12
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
          color: "white"
          opacity: 0.4
          font.pixelSize: 9
          font.weight: Font.DemiBold
          font.letterSpacing: 0.6
          textFormat: Text.PlainText
        }
        Face {
          width: parent.width
          text: page.detail.description
          color: "white"
          opacity: 0.78
          font.pixelSize: 12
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
      color: "white"
      opacity: 0.5
      font.pixelSize: 12
      textFormat: Text.PlainText
    }
    DnButton {
      anchors.horizontalCenter: parent.horizontalCenter
      width: 54
      height: 24
      radius: 8
      fillColor: Qt.rgba(1, 1, 1, 0.07)
      hoverColor: Qt.rgba(1, 1, 1, 0.13)
      pressColor: Qt.rgba(1, 1, 1, 0.18)
      onClicked: page.closeRequested()
      Face {
        anchors.centerIn: parent
        text: "Back"
        color: "white"
        font.pixelSize: 11
        font.weight: Font.DemiBold
      }
    }
  }
}

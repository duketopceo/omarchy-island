import QtQuick 6.11
import "Calendar.js" as Calendar

// Home's calendar column: one week strip, the selected day's events, and an
// event detail view opened from a row. weekStart comes from settings; all-day
// hiding is strictly a Home display preference. Week navigation is delegated
// to CalendarSource when one is attached so the activity follows the browse
// state until the parent resets it.
Item {
  id: page
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property var source: null
  property var island: null
  property var events: null
  property var now: null
  property int weekStart: -1
  property bool hideAllDay: false
  property color tint: page.t.accent

  // Internal navigation fallback when mounted with only fixture events.
  property int offset: 0
  property real selectedDay: -1
  property var detailEvent: null
  property string lastJoin: ""
  property string lastRoute: ""

  signal weekRequested(int offset)
  signal eventSelected(var event)
  signal calendarRequested()
  signal joinRequested(string url)
  signal dismissRequested(string key)

  Theme { id: defaultTheme }

  readonly property var calSource: page.source ? page.source : (page.island && page.island.calendarSource ? page.island.calendarSource : null)
  readonly property var feed: Array.isArray(page.events) ? page.events : (page.calSource && Array.isArray(page.calSource.events) ? page.calSource.events : [])
  readonly property int ws: page.weekStart === 0 || page.weekStart === 1 ? page.weekStart : (page.calSource && Number(page.calSource.weekStart) === 0 ? 0 : 1)
  readonly property int activeOffset: page.calSource && typeof page.calSource.weekOffset === "number" ? page.calSource.weekOffset : page.offset

  function _ms(v) {
    if (typeof v === "number" && isFinite(v)) return v
    if (v && typeof v.getTime === "function") return v.getTime()
    return Date.now()
  }

  readonly property real clockMs: page.now === null || page.now === undefined
    ? (page.calSource && typeof page.calSource.now === "number" ? page.calSource.now : Date.now())
    : page._ms(page.now)
  readonly property real todayStart: Calendar.startOfDay(page.clockMs)
  readonly property real anchor: Calendar.addDays(page.todayStart, page.activeOffset * 7)
  readonly property var weekDays: Calendar.week(page.anchor, page.ws)

  readonly property real dayStart: {
    if (page.selectedDay >= 0) {
      for (var i = 0; i < page.weekDays.length; i++) {
        if (page.weekDays[i].start === page.selectedDay) return page.selectedDay
      }
    }
    for (var j = 0; j < page.weekDays.length; j++) {
      if (page.weekDays[j].start === page.todayStart) return page.todayStart
    }
    return page.weekDays.length > 0 ? page.weekDays[0].start : page.todayStart
  }

  // hideAllDay filters here only; the full page always shows all-day rows.
  readonly property var dayEvents: Calendar.eventsForDay(page.feed, page.dayStart, page.hideAllDay === true)
  readonly property bool hiddenAllDayOnly: {
    if (!page.hideAllDay || page.dayEvents.length > 0) return false
    var all = Calendar.eventsForDay(page.feed, page.dayStart, false)
    for (var i = 0; i < all.length; i++) if (all[i].allDay === true) return true
    return false
  }

  onActiveOffsetChanged: page.selectedDay = -1
  onWsChanged: page.selectedDay = -1

  function selectDay(ms) {
    page.selectedDay = ms
    return page.dayStart
  }

  function _offsetNow() {
    return page.calSource && typeof page.calSource.weekOffset === "number" ? page.calSource.weekOffset : page.offset
  }

  function goWeek(delta) {
    var d = Math.round(Number(delta) || 0)
    if (d === 0) return page._offsetNow()
    page.selectedDay = -1
    if (page.calSource && typeof page.calSource.goWeek === "function") page.calSource.goWeek(d)
    else page.offset = page.offset + d
    var next = page._offsetNow()
    page.weekRequested(next)
    return next
  }

  function goToday() {
    page.selectedDay = -1
    if (page.calSource && typeof page.calSource.goToday === "function") page.calSource.goToday()
    else page.offset = 0
    var next = page._offsetNow()
    page.weekRequested(next)
    return next
  }

  function openEvent(e) {
    var d = Calendar.eventDetail(e)
    if (!d || d.key === "") return false
    page.detailEvent = e
    page.eventSelected(e)
    return true
  }

  function closeDetail() {
    page.detailEvent = null
  }

  function routeJoin(url) {
    if (page.calSource && typeof page.calSource.join === "function") {
      page.lastJoin = page.calSource.join(url)
      page.lastRoute = "source"
      return page.lastJoin
    }
    if (Calendar.joinUrl(url) === "") return "invalid"
    page.joinRequested(url)
    page.lastRoute = "signal"
    return "requested"
  }

  function routeDismiss(key) {
    if (page.calSource && typeof page.calSource.dismiss === "function") {
      page.lastRoute = "source"
      return page.calSource.dismiss(key)
    }
    var k = typeof key === "string" ? key.trim() : ""
    if (k === "" || k.length > 200 || /[\u0000-\u001f\u007f]/.test(k)) return "invalid"
    page.dismissRequested(k)
    page.lastRoute = "signal"
    return "requested"
  }

  Item {
    id: main
    anchors.fill: parent
    visible: page.detailEvent === null

    Item {
      id: header
      width: parent.width
      height: 40

      Item {
        x: 0
        y: 0
        width: 64
        height: 40

        Row {
          x: 0
          y: 0
          height: 18
          spacing: 0

          DnButton {
            theme: page.theme
            width: 15
            height: 18
            radius: 6
            fillColor: "transparent"
            onClicked: page.goWeek(-1)
            Face {
              anchors.centerIn: parent
              text: "‹"
              color: page.t.muted
              font.pixelSize: Math.round(14 * t.fontScale)
            }
          }

          Face {
            width: 34
            height: 18
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            text: Calendar.monthShort(page.dayStart)
            color: page.t.text
            font.pixelSize: Math.round(14 * t.fontScale)
            font.weight: Font.DemiBold
            textFormat: Text.PlainText
          }

          DnButton {
            theme: page.theme
            width: 15
            height: 18
            radius: 6
            fillColor: "transparent"
            onClicked: page.goWeek(1)
            Face {
              anchors.centerIn: parent
              text: "›"
              color: page.t.muted
              font.pixelSize: Math.round(14 * t.fontScale)
            }
          }
        }

        Face {
          x: 0
          y: 19
          width: 36
          text: Calendar.year(page.dayStart)
          color: page.t.muted
          font.pixelSize: Math.round(11 * t.fontScale)
          textFormat: Text.PlainText
        }

        DnButton {
            theme: page.theme
          id: openCalendarButton
          x: 48
          y: 21
          width: 16
          height: 16
          radius: 6
          fillColor: "transparent"
          hoverColor: page.t.selected
          onClicked: page.calendarRequested()
          NotchIcon {
            theme: page.theme
            anchors.centerIn: parent
            width: 12
            height: 12
            name: "calendar"
            color: page.t.text
            opacity: openCalendarButton.hovered ? 0.9 : 0.52
          }
        }
      }

      Row {
        id: weekRow
        x: 64
        y: 0
        width: Math.max(7, page.width - 64)
        height: 40
        spacing: 0

        Repeater {
          model: page.weekDays

          DnButton {
            theme: page.theme
            id: dayCell
            required property var modelData
            readonly property bool isSelected: page.dayStart === dayCell.modelData.start
            width: weekRow.width / 7
            height: 40
            radius: 9
            fillColor: "transparent"
            hoverColor: page.t.hover
            pressColor: page.t.pressed
            onClicked: page.selectDay(dayCell.modelData.start)

            Column {
              anchors.centerIn: parent
              spacing: 1
              Face {
                anchors.horizontalCenter: parent.horizontalCenter
                text: dayCell.modelData.weekday
                color: page.t.text
                font.pixelSize: Math.round(9 * t.fontScale)
                font.weight: Font.Medium
                textFormat: Text.PlainText
              }
              Rectangle {
                anchors.horizontalCenter: parent.horizontalCenter
                width: 21
                height: 21
                radius: 10.5
                color: dayCell.isSelected ? page.t.accent : "transparent"
                Face {
                  anchors.centerIn: parent
                  text: String(dayCell.modelData.day)
                  color: dayCell.isSelected ? page.t.accentText : (dayCell.modelData.today ? page.t.accent : page.t.text)
                  font.pixelSize: Math.round(11 * t.fontScale)
                  font.weight: dayCell.isSelected ? Font.DemiBold : Font.Medium
                  textFormat: Text.PlainText
                }
              }
            }
          }
        }
      }
    }

    Rectangle {
      x: 0
      y: 44
      width: parent.width
      height: 1
      color: page.t.divider
    }

    Flickable {
      id: eventsFlick
      x: 0
      y: 48
      width: page.width
      height: Math.max(0, page.height - 48)
      visible: page.dayEvents.length > 0
      contentWidth: width
      contentHeight: eventsColumn.height
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      interactive: contentHeight > height

      WheelHandler {
        acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
        onWheel: function(event) {
          var maxY = Math.max(0, eventsFlick.contentHeight - eventsFlick.height)
          eventsFlick.contentY = Math.max(0, Math.min(maxY, eventsFlick.contentY - event.angleDelta.y / 2))
        }
      }

      Column {
        id: eventsColumn
        width: eventsFlick.width
        spacing: 0

        Repeater {
          model: page.dayEvents

          DnButton {
            theme: page.theme
            id: eventRow
            required property var modelData
            width: eventsColumn.width
            height: 32
            radius: 8
            fillColor: "transparent"
            hoverColor: page.t.hover
            pressColor: page.t.pressed
            onClicked: page.openEvent(eventRow.modelData)

            Rectangle {
              x: 2
              y: 4
              width: 3
              height: eventRow.height - 8
              radius: 1.5
              color: page.tint
              opacity: eventRow.modelData.allDay === true ? 0.6 : 1
            }

            Column {
              x: 10
              width: eventRow.width - 12
              anchors.verticalCenter: parent.verticalCenter
              spacing: 0

              Face {
                width: parent.width
                text: Calendar.eventTitle(eventRow.modelData.title)
                color: page.t.text
                font.pixelSize: Math.round(12 * t.fontScale)
                font.weight: Font.DemiBold
                textFormat: Text.PlainText
                elide: Text.ElideRight
                maximumLineCount: 1
              }
              Face {
                width: parent.width
                text: Calendar.eventWhen(eventRow.modelData)
                color: page.t.muted
                font.pixelSize: Math.round(10 * t.fontScale)
                textFormat: Text.PlainText
                elide: Text.ElideRight
                maximumLineCount: 1
              }
            }
          }
        }
      }
    }

    Column {
      visible: page.dayEvents.length === 0
      x: 0
      y: 56
      width: page.width
      spacing: 5

      NotchIcon {
        theme: page.theme
        anchors.horizontalCenter: parent.horizontalCenter
        width: 20
        height: 20
        name: "calendar"
        color: page.t.muted
      }
      Face {
        anchors.horizontalCenter: parent.horizontalCenter
        text: page.hiddenAllDayOnly ? "No timed events" : (page.dayStart === page.todayStart ? "No events today" : "No events")
        color: page.t.text
        font.pixelSize: Math.round(12 * t.fontScale)
        font.weight: Font.DemiBold
        textFormat: Text.PlainText
      }
      Face {
        anchors.horizontalCenter: parent.horizontalCenter
        text: page.hiddenAllDayOnly ? "All-day events are hidden" : "Enjoy your free time!"
        color: page.t.muted
        font.pixelSize: Math.round(10 * t.fontScale)
        font.weight: Font.Medium
        textFormat: Text.PlainText
      }
    }
  }

  EventDetail {
    id: detail
    theme: page.theme
    anchors.fill: parent
    visible: page.detailEvent !== null
    event: page.detailEvent
    onCloseRequested: page.closeDetail()
    onJoinRequested: function(url) { page.routeJoin(url) }
    onDismissRequested: function(key) { page.routeDismiss(key) }
  }
}

import QtQuick 6.11
import "Calendar.js" as Calendar

// Full calendar subpage: an explicit four-week grid, the selected day's events,
// and the event detail view. Not a chip. All-day events always show here;
// hideAllDay is a Home-only display preference. Join and dismiss route to the
// attached CalendarSource (or out as signals when mounted standalone).
Item {
  id: page
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property var island: null
  property var source: null
  property var events: null
  property var now: null
  property int weekStart: -1
  property var focusEvent: null
  property int offset: 0
  property real selectedDay: -1
  property var detailEvent: null
  property string lastJoin: ""
  property string lastRoute: ""

  signal backRequested()
  signal joinRequested(string url)
  signal dismissRequested(string key)
  signal weekRequested(int offset)
  signal eventSelected(var event)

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
  readonly property var weeks: Calendar.weeks(page.anchor, page.ws, 4)
  readonly property var firstDay: page.weeks.length > 0 && page.weeks[0].length > 0 ? page.weeks[0][0] : null
  readonly property var lastDay: page.weeks.length > 0 && page.weeks[page.weeks.length - 1].length > 0 ? page.weeks[page.weeks.length - 1][6] : null
  readonly property string rangeLabel: page._monthRangeLabel()
  readonly property real gridW: Math.min(280, Math.max(238, (page.width - 16) * 0.46))

  function _monthRangeLabel() {
    if (!page.firstDay || !page.lastDay) return ""
    var a = Calendar.monthLabel(page.firstDay.start)
    var b = Calendar.monthLabel(page.lastDay.start)
    return a === b ? a : a + " – " + b
  }

  function _inWeeks(ms) {
    for (var i = 0; i < page.weeks.length; i++) {
      for (var j = 0; j < page.weeks[i].length; j++) {
        if (page.weeks[i][j].start === ms) return true
      }
    }
    return false
  }

  function _weekdayName(ms) {
    return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(ms).getDay()]
  }

  readonly property real selected: {
    if (page.selectedDay >= 0 && page._inWeeks(page.selectedDay)) return page.selectedDay
    if (page._inWeeks(page.todayStart)) return page.todayStart
    return page.firstDay ? page.firstDay.start : page.todayStart
  }
  readonly property var dayEvents: Calendar.eventsForDay(page.feed, page.selected, false)
  readonly property string selectedLabel: {
    var d = new Date(page.selected)
    return page._weekdayName(page.selected) + ", " + Calendar.monthShort(page.selected) + " " + d.getDate()
  }

  readonly property string errorText: page.calSource && page.calSource.error ? String(page.calSource.error) : ""
  readonly property bool sourceOff: page.calSource !== null && page.calSource.enabled !== true
  readonly property bool loading: page.calSource !== null && !page.sourceOff && page.errorText === ""
    && (page.calSource.loading === true || page.calSource.loaded !== true)
  readonly property string sourceName: page.calSource ? String(page.calSource.source || "") : ""

  onActiveOffsetChanged: page.selectedDay = -1
  onWsChanged: page.selectedDay = -1
  onFocusEventChanged: if (page.focusEvent) page.openEvent(page.focusEvent)
  onVisibleChanged: if (!page.visible) page.detailEvent = null
  Component.onCompleted: if (page.focusEvent) page.openEvent(page.focusEvent)

  function selectDay(ms) {
    page.selectedDay = ms
    page.detailEvent = null
    return page.selected
  }

  function _offsetNow() {
    return page.calSource && typeof page.calSource.weekOffset === "number" ? page.calSource.weekOffset : page.offset
  }

  function goWeek(delta) {
    var d = Math.round(Number(delta) || 0)
    if (d === 0) return page._offsetNow()
    page.selectedDay = -1
    page.detailEvent = null
    if (page.calSource && typeof page.calSource.goWeek === "function") page.calSource.goWeek(d)
    else page.offset = page.offset + d
    var next = page._offsetNow()
    page.weekRequested(next)
    return next
  }

  function goToday() {
    page.selectedDay = -1
    page.detailEvent = null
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

  // One back action closes detail first, then leaves the page.
  function back() {
    if (page.detailEvent !== null) {
      page.closeDetail()
      return "detail"
    }
    page.backRequested()
    return "page"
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

  // Card page geometry hooks.
  function count() { return 0 }
  function heightFor() { return 344 }

  Item {
    id: main
    anchors.fill: parent
    visible: page.detailEvent === null

    Row {
      id: topBar
      width: parent.width
      height: 28
      spacing: 8

      DnButton {
        theme: page.theme
        width: 54
        height: 24
        radius: 8
        fillColor: page.t.hover
        hoverColor: page.t.selected
        pressColor: page.t.pressed
        onClicked: page.back()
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

      Item {
        width: topBar.width - 54 - (todayButton.visible ? todayButton.width + 8 : 0) - 16
        height: 28

        Row {
          anchors.centerIn: parent
          spacing: 6
          height: 28

          DnButton {
        theme: page.theme
            width: 24
            height: 24
            radius: 8
            fillColor: page.t.hover
            hoverColor: page.t.selected
            onClicked: page.goWeek(-1)
            NotchIcon {
              theme: page.theme
              anchors.centerIn: parent
              width: 11
              height: 11
              name: "prev"
              color: page.t.text
              opacity: 0.85
            }
          }

          Face {
            anchors.verticalCenter: parent.verticalCenter
            text: page.rangeLabel
            color: page.t.text
            font.pixelSize: Math.round(12 * t.fontScale)
            font.weight: Font.DemiBold
            textFormat: Text.PlainText
          }

          DnButton {
        theme: page.theme
            width: 24
            height: 24
            radius: 8
            fillColor: page.t.hover
            hoverColor: page.t.selected
            onClicked: page.goWeek(1)
            NotchIcon {
              theme: page.theme
              anchors.centerIn: parent
              width: 11
              height: 11
              name: "next"
              color: page.t.text
              opacity: 0.85
            }
          }
        }
      }

      DnButton {
        theme: page.theme
        id: todayButton
        visible: page.activeOffset !== 0
        width: 52
        height: 24
        radius: 12
        fillColor: page.t.hover
        hoverColor: page.t.selected
        onClicked: page.goToday()
        Face {
          anchors.centerIn: parent
          text: "Today"
          color: page.t.text
          font.pixelSize: Math.round(10 * t.fontScale)
          font.weight: Font.DemiBold
        }
      }
    }

    Item {
      id: contentArea
      x: 0
      y: 36
      width: page.width
      height: Math.max(0, page.height - 36)

      Item {
        id: gridPane
        x: 0
        y: 0
        width: page.gridW
        height: contentArea.height

        Row {
          id: weekdayRow
          width: page.gridW
          height: 18
          spacing: 0

          Repeater {
            model: page.weeks.length > 0 ? page.weeks[0] : []
            Face {
              required property var modelData
              width: page.gridW / 7
              height: 18
              horizontalAlignment: Text.AlignHCenter
              verticalAlignment: Text.AlignVCenter
              text: modelData.weekday
              color: page.t.muted
              font.pixelSize: Math.round(9 * t.fontScale)
              font.weight: Font.DemiBold
              textFormat: Text.PlainText
            }
          }
        }

        Column {
          y: 20
          width: page.gridW
          spacing: 2

          Repeater {
            model: page.weeks

            Row {
              id: weekRow
              required property var modelData
              width: page.gridW
              height: 44
              spacing: 0

              Repeater {
                model: weekRow.modelData

                DnButton {
        theme: page.theme
                  id: dayCell
                  required property var modelData
                  readonly property bool isSelected: page.selected === dayCell.modelData.start
                  readonly property var dayList: Calendar.eventsForDay(page.feed, dayCell.modelData.start, false)
                  readonly property bool firstOfMonth: new Date(dayCell.modelData.start).getDate() === 1
                  width: page.gridW / 7
                  height: 44
                  radius: 10
                  fillColor: dayCell.isSelected ? page.t.selected : "transparent"
                  hoverColor: page.t.hover
                  pressColor: page.t.selected
                  onClicked: page.selectDay(dayCell.modelData.start)

                  Rectangle {
                    anchors.horizontalCenter: parent.horizontalCenter
                    y: 2
                    width: 22
                    height: 22
                    radius: 11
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

                  Row {
                    anchors.horizontalCenter: parent.horizontalCenter
                    y: 27
                    height: 3
                    spacing: 2
                    visible: dayCell.dayList.length > 0

                    Repeater {
                      model: Math.min(3, dayCell.dayList.length)
                      Rectangle {
                        width: 3
                        height: 3
                        radius: 1.5
                        color: page.t.accent
                        opacity: 0.9
                      }
                    }
                  }

                  Face {
                    visible: dayCell.firstOfMonth
                    anchors.horizontalCenter: parent.horizontalCenter
                    y: 33
                    text: Calendar.monthShort(dayCell.modelData.start)
                    color: page.t.muted
                    font.pixelSize: Math.round(7 * t.fontScale)
                    font.weight: Font.Medium
                    textFormat: Text.PlainText
                  }
                }
              }
            }
          }
        }
      }

      Item {
        id: dayPane
        x: page.gridW + 16
        y: 0
        width: Math.max(0, contentArea.width - page.gridW - 16)
        height: contentArea.height

        Item {
          id: dayHeader
          width: parent.width
          height: 22

          Face {
            anchors.verticalCenter: parent.verticalCenter
            text: page.selectedLabel
            color: page.t.text
            font.pixelSize: Math.round(12 * t.fontScale)
            font.weight: Font.DemiBold
            textFormat: Text.PlainText
          }
          Face {
            visible: page.dayEvents.length > 0 && page.errorText === "" && !page.loading && !page.sourceOff
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            text: page.dayEvents.length === 1 ? "1 event" : page.dayEvents.length + " events"
            color: page.t.muted
            font.pixelSize: Math.round(10 * t.fontScale)
            textFormat: Text.PlainText
          }
        }

        Flickable {
          id: dayFlick
          x: 0
          y: 28
          width: parent.width
          height: Math.max(0, parent.height - 28)
          visible: page.dayEvents.length > 0 && page.errorText === "" && !page.loading && !page.sourceOff
          contentWidth: width
          contentHeight: dayList.height
          clip: true
          boundsBehavior: Flickable.StopAtBounds
          interactive: contentHeight > height

          WheelHandler {
            acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
            onWheel: function(event) {
              var maxY = Math.max(0, dayFlick.contentHeight - dayFlick.height)
              dayFlick.contentY = Math.max(0, Math.min(maxY, dayFlick.contentY - event.angleDelta.y / 2))
            }
          }

          Column {
            id: dayList
            width: dayFlick.width
            spacing: 4

            Repeater {
              model: page.dayEvents

              DnButton {
        theme: page.theme
                id: eventRow
                required property var modelData
                width: dayList.width
                height: 40
                radius: 10
                fillColor: page.t.hover
                hoverColor: page.t.selected
                pressColor: page.t.pressed
                onClicked: page.openEvent(eventRow.modelData)

                Rectangle {
                  x: 8
                  y: 8
                  width: 3
                  height: eventRow.height - 16
                  radius: 1.5
                  color: page.t.accent
                  opacity: eventRow.modelData.allDay === true ? 0.6 : 1
                }

                Column {
                  x: 18
                  width: eventRow.width - 26
                  anchors.verticalCenter: parent.verticalCenter
                  spacing: 1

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
          visible: page.errorText !== ""
          x: 0
          y: 30
          width: parent.width
          spacing: 4

          Face {
            text: "CALENDAR ERROR"
            color: page.t.urgent
            font.pixelSize: Math.round(9 * t.fontScale)
            font.weight: Font.DemiBold
            font.letterSpacing: 0.6
            textFormat: Text.PlainText
          }
          Face {
            width: parent.width
            text: page.errorText
            color: page.t.urgent
            opacity: 0.92
            font.pixelSize: Math.round(12 * t.fontScale)
            textFormat: Text.PlainText
            wrapMode: Text.Wrap
          }
        }

        EmptyState {
          theme: page.theme
          anchors.fill: parent
          anchors.topMargin: 28
          visible: page.errorText === "" && page.sourceOff
          icon: "calendar"
          title: "Calendar is off"
          hint: "Turn on Calendar in Settings"
        }

        EmptyState {
          theme: page.theme
          anchors.fill: parent
          anchors.topMargin: 28
          visible: page.errorText === "" && !page.sourceOff && page.loading
          icon: "calendar"
          title: "Loading events…"
          hint: ""
        }

        EmptyState {
          theme: page.theme
          anchors.fill: parent
          anchors.topMargin: 28
          visible: page.errorText === "" && !page.sourceOff && !page.loading && page.calSource !== null && page.sourceName === "none"
          icon: "calendar"
          title: "No calendar source"
          hint: "Install khal, gcalcli, or Evolution Data Server"
        }

        EmptyState {
          theme: page.theme
          anchors.fill: parent
          anchors.topMargin: 28
          visible: page.errorText === "" && !page.sourceOff && !page.loading
            && !(page.calSource !== null && page.sourceName === "none") && page.dayEvents.length === 0
          icon: "calendar"
          title: "No events"
          hint: "Nothing scheduled for this day"
        }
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

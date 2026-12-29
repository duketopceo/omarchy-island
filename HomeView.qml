import QtQuick 6.11
import "Calendar.js" as Calendar
import "Media.js" as Media
import "Layout.js" as Layout

// Boring Notch's wide Home, rebuilt for Omarchy: header shortcuts, the real
// player (or real quick actions when idle), and a calendar column whose week
// strip and event list come from bin/island-calendar. Every control either
// calls a live Island action or is disabled; there are no decorative buttons
// and no invented lyrics or favourites.
Item {
  id: view
  property var island: null
  property var activity: null
  property color tint: "#ff9f0a"
  property real notchHeight: 32
  property int cameraWidth: 186
  property real cornerTop: 24
  property real cornerBottom: 24
  property date now: new Date()
  signal act(string id, string action, real value)
  signal openPage(string id)

  readonly property real pad: Layout.home.pad
  readonly property real headerY: view.notchHeight + 8
  readonly property real bodyY: view.notchHeight + 40
  readonly property real bodyBottom: view.height - Layout.home.bottomPad
  readonly property var columns: Layout.homeColumns(view.width)
  readonly property real calW: Layout.home.calW
  readonly property real calX: view.columns.calendarX
  readonly property real musicW: Math.max(0, view.columns.mainW)
  readonly property real actionSize: Layout.home.actionSize
  readonly property real actionH: Layout.home.actionH
  readonly property real actionGap: Layout.home.actionGap

  readonly property bool hasMedia: view.activity !== null
  readonly property bool playing: view.hasMedia && view.activity.playing === true
  readonly property bool rec: view.island ? view.island.recordingActive === true : false
  readonly property bool canRecord: view.island && view.island.tools
    ? view.island.tools["omarchy-capture-screenrecording"] === true : false
  readonly property bool messagesOk: view.island && view.island.pageAvail
    ? view.island.pageAvail.messages === true : false
  readonly property bool shelfOk: view.island && view.island.pageAvail
    ? view.island.pageAvail.shelf === true : false
  readonly property int unread: view.island && view.island.messages
    ? Math.max(0, Number(view.island.messages.unread) || 0) : 0
  readonly property bool batteryOk: view.island ? view.island.batteryKnown === true : false
  readonly property real batteryFraction: view.batteryOk
    ? Math.max(0, Math.min(1, (Number(view.island.batteryPercent) || 0) / 100)) : 0
  readonly property int batteryPercent: view.batteryOk
    ? Math.round(Math.max(0, Math.min(100, Number(view.island.batteryPercent) || 0))) : 0
  readonly property string batteryState: view.island ? String(view.island.batteryStatus || "") : ""
  readonly property color batteryFill: view.batteryState === "Charging" ? "#30d158"
    : (view.batteryPercent <= 20 ? "#ff453a" : Qt.rgba(1, 1, 1, 0.86))

  readonly property string titleText: view.hasMedia
    ? String(view.activity.card || view.activity.text || view.activity.identity || "Unknown title") : ""
  readonly property string artistText: view.hasMedia
    ? String(view.activity.artist || view.activity.subtitle || "") : ""
  readonly property string identityText: view.hasMedia
    ? (view.activity.identity && view.activity.identity !== view.artistText && view.activity.identity !== view.titleText
       ? String(view.activity.identity) : "") : ""
  readonly property real pos: view.hasMedia ? Number(view.activity.position) || 0 : 0
  readonly property real len: view.hasMedia ? Number(view.activity.length) || 0 : 0
  readonly property real progress: view.len > 0 ? Math.max(0, Math.min(1, view.pos / view.len)) : 0
  property real scrub: -1
  property bool pickerOpen: false

  readonly property real today: Calendar.startOfDay(view.now.getTime())
  property real selectedDay: Calendar.startOfDay(new Date().getTime())
  readonly property var weekDays: Calendar.week(view.now.getTime())
  readonly property var dayEvents: Calendar.eventsForDay(
    view.island && view.island.calendarEvents ? view.island.calendarEvents : [], view.selectedDay)

  onActivityChanged: if (!view.hasMedia) view.pickerOpen = false
  onVisibleChanged: {
    if (view.visible) view.selectedDay = view.today
    else view.pickerOpen = false
  }
  onPickerOpenChanged: {
    if (view.pickerOpen && view.island) view.island.refreshAudio()
  }

  function seekAt(x, trackWidth, done) {
    if (!view.hasMedia || view.activity.canSeek !== true || view.len <= 0 || trackWidth <= 0) return
    var f = Math.max(0, Math.min(1, x / trackWidth))
    if (done) {
      view.scrub = -1
      view.act("media", "seek", Media.seekTarget(f, view.len))
    } else view.scrub = f
  }
  function chooseSink(name) {
    if (view.island) view.island.setAudioSink(name)
    view.pickerOpen = false
  }
  function toggleRecord() {
    if (!view.island) return
    if (view.rec) view.island.stopRecording()
    else view.island.startRecording()
  }

  // ---- Boring-style header, below the physical notch band ----
  Item {
    id: header
    x: view.pad
    y: view.headerY
    width: view.width - view.pad * 2
    height: 28

    Row {
      x: 0
      y: 0
      spacing: view.actionGap

      DnButton {
        width: view.actionSize; height: view.actionH; radius: 8
        fillColor: Qt.rgba(1, 1, 1, 0.14)
        hoverColor: Qt.rgba(1, 1, 1, 0.19)
        pressColor: Qt.rgba(1, 1, 1, 0.24)
        onClicked: view.openPage("music")
        NotchIcon {
          anchors.centerIn: parent
          width: 17; height: 17; name: "home"; color: "white"
        }
      }
      DnButton {
        visible: view.shelfOk
        width: view.actionSize; height: view.actionH; radius: 8
        onClicked: view.openPage("shelf")
        NotchIcon {
          anchors.centerIn: parent
          width: 18; height: 18; name: "shelf"; color: "white"
          opacity: parent.hovered ? 0.95 : 0.68
        }
      }
      DnButton {
        visible: view.messagesOk
        width: view.actionSize; height: view.actionH; radius: 8
        onClicked: view.openPage("messages")
        NotchIcon {
          anchors.centerIn: parent
          width: 18; height: 18; name: "messages"; color: "white"
          opacity: parent.hovered ? 0.95 : 0.68
        }
        Rectangle {
          visible: view.unread > 0
          anchors.top: parent.top
          anchors.right: parent.right
          anchors.topMargin: -3
          anchors.rightMargin: -5
          width: Math.max(14, unreadText.implicitWidth + 7)
          height: 14; radius: 7
          color: "#ff453a"
          Face {
            id: unreadText
            anchors.centerIn: parent
            text: view.unread > 9 ? "9+" : String(view.unread)
            color: "white"
            font.pixelSize: 9
            font.weight: Font.DemiBold
          }
        }
      }
    }

    Row {
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      spacing: view.actionGap

      DnButton {
        width: view.actionSize; height: view.actionH; radius: 8
        onClicked: view.openPage("timer")
        NotchIcon {
          anchors.centerIn: parent
          width: 18; height: 18; name: "timer"; color: "white"
          opacity: parent.hovered ? 0.95 : 0.68
        }
      }
      DnButton {
        width: view.actionSize; height: view.actionH; radius: 8
        enabled: view.canRecord || view.rec
        onClicked: {
          if (view.rec) view.openPage("recording")
          else if (view.island) view.island.startRecording()
        }
        NotchIcon {
          visible: !view.rec
          anchors.centerIn: parent
          width: 17; height: 17; name: "record"; color: "#ff453a"
        }
        Rectangle {
          visible: view.rec
          anchors.centerIn: parent
          width: 11; height: 11; radius: 2.5
          color: "#ff453a"
        }
      }
      DnButton {
        width: view.actionSize; height: view.actionH; radius: 8
        onClicked: view.openPage("settings")
        NotchIcon {
          anchors.centerIn: parent
          width: 17; height: 17; name: "settings"; color: "white"
          opacity: parent.hovered ? 0.95 : 0.68
        }
      }
      Item {
        id: battery
        visible: view.batteryOk
        width: batteryPct.implicitWidth + 6 + 28
        height: view.actionH

        Face {
          id: batteryPct
          anchors.left: parent.left
          anchors.verticalCenter: parent.verticalCenter
          text: view.batteryPercent + "%"
          color: Qt.rgba(1, 1, 1, 0.82)
          font.pixelSize: 12
          font.weight: Font.Medium
          font.features: ({ "tnum": 1 })
        }
        Rectangle {
          id: batteryShell
          anchors.left: batteryPct.right
          anchors.leftMargin: 6
          anchors.verticalCenter: parent.verticalCenter
          width: 24; height: 12; radius: 3.5
          color: "transparent"
          border.width: 1.2
          border.color: view.batteryState === "Charging" ? "#30d158" : Qt.rgba(1, 1, 1, 0.55)
          Rectangle {
            x: 2
            anchors.verticalCenter: parent.verticalCenter
            width: Math.max(0, (batteryShell.width - 4) * view.batteryFraction)
            height: batteryShell.height - 4
            radius: 1.6
            visible: width > 0
            color: view.batteryFill
          }
          Rectangle {
            x: 26.5
            anchors.verticalCenter: parent.verticalCenter
            width: 2; height: 4; radius: 1
            color: batteryShell.border.color
          }
        }
      }
    }
  }

  // ---- left column: real player, or real quick actions when idle ----
  Item {
    id: musicPanel
    x: view.pad
    y: view.bodyY
    width: view.musicW
    height: Math.max(0, view.bodyBottom - view.bodyY)
    visible: !view.pickerOpen

    Item {
      id: activePlayer
      anchors.fill: parent
      visible: view.hasMedia

      ArtImage {
        id: art
        x: 0; y: Layout.home.artY
        width: Layout.home.art; height: Layout.home.art
        radius: 18
        source: view.hasMedia ? String(view.activity.art || "") : ""
        ink: Qt.rgba(1, 1, 1, 0.92)
        glyphSize: 28
        scale: view.playing ? 1 : 0.96
        opacity: view.playing ? 1 : 0.86
        Behavior on scale { NumberAnimation { duration: 180; easing.type: Easing.OutCubic } }
        Behavior on opacity { NumberAnimation { duration: 180 } }
      }

      Item {
        id: trackInfo
        x: Layout.home.art + Layout.home.artGap
        y: Layout.home.artY
        width: Math.max(0, musicPanel.width - Layout.home.art - Layout.home.artGap)
        height: Layout.home.art

        Face {
          x: 0; y: Layout.home.playerTitleY
          width: parent.width; height: Layout.home.playerTitleH
          text: view.titleText
          color: "white"
          font.pixelSize: 17
          font.weight: Font.DemiBold
          horizontalAlignment: Text.AlignHCenter
          elide: Text.ElideRight
          maximumLineCount: 1
        }
        Face {
          x: 0; y: Layout.home.playerArtistY
          width: parent.width; height: Layout.home.playerArtistH
          text: view.artistText
          visible: text !== ""
          color: view.tint
          font.pixelSize: 13
          font.weight: Font.Medium
          horizontalAlignment: Text.AlignHCenter
          elide: Text.ElideRight
          maximumLineCount: 1
        }
        Face {
          x: 0; y: Layout.home.playerIdentityY
          width: parent.width; height: Layout.home.playerIdentityH
          text: view.identityText
          visible: text !== ""
          color: "white"
          opacity: 0.46
          font.pixelSize: 11
          font.weight: Font.Normal
          horizontalAlignment: Text.AlignHCenter
          elide: Text.ElideRight
          maximumLineCount: 1
        }

        Item {
          id: progressRow
          x: 0; y: Layout.home.playerProgressY
          width: parent.width; height: 16

          Face {
            id: elapsedText
            anchors.left: parent.left
            anchors.verticalCenter: parent.verticalCenter
            width: 34
            text: Media.fmt(view.scrub >= 0 ? view.scrub * view.len : view.pos)
            color: Qt.rgba(1, 1, 1, 0.58)
            font.pixelSize: 10
            font.weight: Font.Medium
            font.features: ({ "tnum": 1 })
          }
          Face {
            id: totalText
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            width: 34
            horizontalAlignment: Text.AlignRight
            text: view.len > 0 ? Media.fmt(view.len) : "--:--"
            color: Qt.rgba(1, 1, 1, 0.58)
            font.pixelSize: 10
            font.weight: Font.Medium
            font.features: ({ "tnum": 1 })
          }
          Item {
            id: track
            anchors.left: elapsedText.right
            anchors.leftMargin: 6
            anchors.right: totalText.left
            anchors.rightMargin: 6
            anchors.verticalCenter: parent.verticalCenter
            height: 16

            Rectangle {
              anchors.verticalCenter: parent.verticalCenter
              width: parent.width
              height: trackArea.containsMouse || trackArea.pressed ? 9 : 6
              radius: height / 2
              color: Qt.rgba(1, 1, 1, 0.16)
              Behavior on height { NumberAnimation { duration: 100 } }
              Rectangle {
                width: parent.width * (view.scrub >= 0 ? view.scrub : view.progress)
                height: parent.height
                radius: parent.radius
                color: trackArea.containsMouse || trackArea.pressed
                  ? Qt.rgba(1, 1, 1, 0.92) : Qt.rgba(1, 1, 1, 0.62)
                Behavior on color { ColorAnimation { duration: 100 } }
              }
            }
            MouseArea {
              id: trackArea
              anchors.fill: parent
              hoverEnabled: true
              enabled: view.hasMedia && view.activity.canSeek === true && view.len > 0
              cursorShape: enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
              onPressed: function(mouse) { view.seekAt(mouse.x, track.width, false) }
              onPositionChanged: function(mouse) { if (pressed) view.seekAt(mouse.x, track.width, false) }
              onReleased: function(mouse) { view.seekAt(mouse.x, track.width, true) }
              onCanceled: view.scrub = -1
            }
          }
        }

        Row {
          anchors.horizontalCenter: parent.horizontalCenter
          y: Layout.home.playerControlsY
          spacing: 6

          DnButton {
            width: 32; height: 32; radius: 16
            enabled: view.hasMedia && view.activity.canGoPrevious === true
            hoverColor: Qt.rgba(1, 1, 1, 0.10)
            pressColor: Qt.rgba(1, 1, 1, 0.16)
            onClicked: view.act("media", "previous", 0)
            NotchIcon {
              anchors.centerIn: parent
              width: 20; height: 20; name: "prev"; color: "white"
            }
          }
          DnButton {
            width: 32; height: 32; radius: 16
            enabled: view.hasMedia && view.activity.canTogglePlaying === true
            hoverColor: Qt.rgba(1, 1, 1, 0.10)
            pressColor: Qt.rgba(1, 1, 1, 0.16)
            onClicked: view.act("media", "toggle", 0)
            NotchIcon {
              anchors.centerIn: parent
              width: 22; height: 22; name: view.playing ? "pause" : "play"; color: "white"
            }
          }
          DnButton {
            width: 32; height: 32; radius: 16
            enabled: view.hasMedia && view.activity.canGoNext === true
            hoverColor: Qt.rgba(1, 1, 1, 0.10)
            pressColor: Qt.rgba(1, 1, 1, 0.16)
            onClicked: view.act("media", "next", 0)
            NotchIcon {
              anchors.centerIn: parent
              width: 20; height: 20; name: "next"; color: "white"
            }
          }
        }
        DnButton {
          anchors.right: parent.right
          y: Layout.home.playerControlsY
          width: 32; height: 32; radius: 16
          enabled: view.hasMedia
          hoverColor: Qt.rgba(1, 1, 1, 0.10)
          pressColor: Qt.rgba(1, 1, 1, 0.16)
          onClicked: view.pickerOpen = true
          NotchIcon {
            anchors.centerIn: parent
            width: 20; height: 20; name: "headphones"; color: "white"
            opacity: parent.enabled ? (parent.hovered ? 1 : 0.72) : 0.35
          }
        }
      }
    }

    Item {
      id: idlePanel
      anchors.fill: parent
      visible: !view.hasMedia

      Face {
        x: 0; y: Layout.home.playerTitleY
        text: "Nothing playing"
        color: "white"
        font.pixelSize: 15
        font.weight: Font.DemiBold
      }
      Face {
        x: 0; y: Layout.home.playerArtistY
        text: "Quick actions"
        color: Qt.rgba(1, 1, 1, 0.48)
        font.pixelSize: 11
        font.weight: Font.Normal
      }

      Grid {
        id: quickGrid
        x: 0
        y: Layout.home.idleGridY
        columns: 2
        columnSpacing: Layout.home.tileGap
        rowSpacing: Layout.home.tileGap
        width: musicPanel.width
        readonly property real tileW: (musicPanel.width - Layout.home.tileGap) / 2

        DnButton {
          width: quickGrid.tileW
          height: Layout.home.tileH; radius: 12
          fillColor: Qt.rgba(1, 1, 1, 0.07)
          hoverColor: Qt.rgba(1, 1, 1, 0.14)
          pressColor: Qt.rgba(1, 1, 1, 0.20)
          onClicked: view.openPage("timer")
          Row {
            anchors.centerIn: parent
            spacing: 8
            NotchIcon { width: 18; height: 18; name: "timer"; color: "#ff9f0a"; anchors.verticalCenter: parent.verticalCenter }
            Face { text: "Timer"; color: "white"; font.pixelSize: 12; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
          }
        }
        DnButton {
          width: quickGrid.tileW
          height: Layout.home.tileH; radius: 12
          enabled: view.rec || view.canRecord
          fillColor: Qt.rgba(1, 1, 1, 0.07)
          hoverColor: Qt.rgba(1, 1, 1, 0.14)
          pressColor: Qt.rgba(1, 1, 1, 0.20)
          onClicked: view.toggleRecord()
          Row {
            anchors.centerIn: parent
            spacing: 8
            NotchIcon {
              visible: !view.rec
              width: 16; height: 16; name: "record"; color: "#ff453a"; anchors.verticalCenter: parent.verticalCenter
            }
            Rectangle {
              visible: view.rec
              width: 11; height: 11; radius: 2.5; color: "#ff453a"; anchors.verticalCenter: parent.verticalCenter
            }
            Face {
              text: view.rec ? "Stop REC" : "Record"
              color: view.rec ? "#ff453a" : "white"
              font.pixelSize: 12; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter
            }
          }
        }
        DnButton {
          width: quickGrid.tileW
          height: Layout.home.tileH; radius: 12
          enabled: view.messagesOk
          fillColor: Qt.rgba(1, 1, 1, 0.07)
          hoverColor: Qt.rgba(1, 1, 1, 0.14)
          pressColor: Qt.rgba(1, 1, 1, 0.20)
          onClicked: view.openPage("messages")
          Row {
            anchors.centerIn: parent
            spacing: 8
            NotchIcon { width: 18; height: 18; name: "messages"; color: "white"; anchors.verticalCenter: parent.verticalCenter }
            Face {
              text: view.unread > 0 ? "Messages · " + view.unread : "Messages"
              color: "white"; font.pixelSize: 12; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter
            }
          }
        }
        DnButton {
          width: quickGrid.tileW
          height: Layout.home.tileH; radius: 12
          enabled: view.shelfOk
          fillColor: Qt.rgba(1, 1, 1, 0.07)
          hoverColor: Qt.rgba(1, 1, 1, 0.14)
          pressColor: Qt.rgba(1, 1, 1, 0.20)
          onClicked: view.openPage("shelf")
          Row {
            anchors.centerIn: parent
            spacing: 8
            NotchIcon { width: 18; height: 18; name: "shelf"; color: "white"; anchors.verticalCenter: parent.verticalCenter }
            Face { text: "Shelf"; color: "white"; font.pixelSize: 12; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
          }
        }
      }
    }
  }

  // ---- right column: Boring's calendar, real events ----
  Item {
    id: calendar
    x: view.calX
    y: view.bodyY
    width: view.calW
    height: Math.max(0, view.bodyBottom - view.bodyY)
    visible: !view.pickerOpen

    Item {
      x: 0; y: 0
      width: Layout.home.calMonthW; height: Layout.home.calHeaderH
      Face {
        x: 0; y: 0
        text: Calendar.monthShort(view.selectedDay)
        color: "white"
        font.pixelSize: 18
        font.weight: Font.DemiBold
      }
      Face {
        x: 0; y: 24
        text: Calendar.year(view.selectedDay)
        color: Qt.rgba(1, 1, 1, 0.62)
        font.pixelSize: 13
        font.weight: Font.Normal
      }
    }

    Row {
      id: weekRow
      x: Layout.home.calMonthW; y: 0
      width: Layout.home.weekCellW * 7; height: Layout.home.calHeaderH
      spacing: 0
      Repeater {
        model: view.weekDays
        DnButton {
          id: dayCell
          required property var modelData
          readonly property bool selected: view.selectedDay === modelData.start
          width: Layout.home.weekCellW; height: Layout.home.calHeaderH; radius: 10
          fillColor: "transparent"
          hoverColor: Qt.rgba(1, 1, 1, 0.08)
          pressColor: Qt.rgba(1, 1, 1, 0.14)
          onClicked: view.selectedDay = modelData.start
          Column {
            anchors.centerIn: parent
            spacing: 1
            Face {
              anchors.horizontalCenter: parent.horizontalCenter
              text: dayCell.modelData.weekday
              color: dayCell.selected ? Qt.rgba(1, 1, 1, 0.9) : Qt.rgba(1, 1, 1, 0.5)
              font.pixelSize: 10
              font.weight: Font.Medium
            }
            Rectangle {
              anchors.horizontalCenter: parent.horizontalCenter
              width: 22; height: 22; radius: 11
              color: dayCell.selected ? "#0a84ff" : "transparent"
              Face {
                anchors.centerIn: parent
                text: String(dayCell.modelData.day)
                color: dayCell.selected ? "white"
                     : (dayCell.modelData.today ? "#0a84ff" : Qt.rgba(1, 1, 1, 0.86))
                font.pixelSize: 12
                font.weight: dayCell.selected ? Font.DemiBold : Font.Medium
              }
            }
          }
        }
      }
    }

    Rectangle {
      x: 0; y: Layout.home.dividerY
      width: calendar.width; height: 1
      color: Qt.rgba(1, 1, 1, 0.11)
    }

    Flickable {
      id: eventsFlick
      x: 0; y: Layout.home.eventsY
      width: calendar.width
      height: Math.max(0, calendar.height - Layout.home.eventsY)
      contentWidth: width
      contentHeight: eventsCol.height
      clip: true
      visible: view.dayEvents.length > 0
      boundsBehavior: Flickable.StopAtBounds

      Column {
        id: eventsCol
        width: eventsFlick.width
        spacing: 0
        Repeater {
          model: view.dayEvents
          Item {
            required property var modelData
            width: eventsCol.width
            height: Layout.home.eventH
            Rectangle {
              x: 0; y: 4
              width: 3; height: Layout.home.eventBarH; radius: 1.5
              color: view.tint
            }
            Column {
              x: 12; y: 0
              width: parent.width - 12
              spacing: 0
              Face {
                width: parent.width
                text: Calendar.eventTitle(modelData.title)
                color: "white"
                font.pixelSize: 13
                font.weight: Font.DemiBold
                elide: Text.ElideRight
                maximumLineCount: 1
              }
              Face {
                width: parent.width
                text: Calendar.eventWhen(modelData)
                color: Qt.rgba(1, 1, 1, 0.52)
                font.pixelSize: 11
                font.weight: Font.Normal
                elide: Text.ElideRight
                maximumLineCount: 1
              }
            }
          }
        }
      }
    }

    Column {
      visible: view.dayEvents.length === 0
      x: 0; y: 56
      width: calendar.width
      spacing: 6
      NotchIcon {
        anchors.horizontalCenter: parent.horizontalCenter
        width: 20; height: 20; name: "calendar"; color: "white"; opacity: 0.32
      }
      Face {
        anchors.horizontalCenter: parent.horizontalCenter
        text: view.selectedDay === view.today ? "No events today" : "No events"
        color: Qt.rgba(1, 1, 1, 0.55)
        font.pixelSize: 12
        font.weight: Font.Medium
      }
      Face {
        anchors.horizontalCenter: parent.horizontalCenter
        text: "Enjoy your free time!"
        color: Qt.rgba(1, 1, 1, 0.34)
        font.pixelSize: 11
        font.weight: Font.Normal
      }
    }
  }

  // ---- real PipeWire output picker, full card ----
  Rectangle {
    id: picker
    anchors.fill: parent
    visible: view.pickerOpen
    color: "black"
    topLeftRadius: view.cornerTop
    topRightRadius: view.cornerTop
    bottomLeftRadius: view.cornerBottom
    bottomRightRadius: view.cornerBottom
    z: 50

    Face {
      x: view.pad; y: view.headerY
      text: "Output"
      color: "white"
      font.pixelSize: 17
      font.weight: Font.DemiBold
    }
    DnButton {
      x: view.width - view.pad - view.actionSize
      y: view.headerY
      width: view.actionSize; height: view.actionH; radius: 8
      onClicked: view.pickerOpen = false
      NotchIcon {
        anchors.centerIn: parent
        width: 16; height: 16; name: "close"; color: Qt.rgba(1, 1, 1, 0.78)
      }
    }

    Flickable {
      id: pickList
      x: view.pad; y: view.headerY + Layout.home.pickerListY
      width: view.width - view.pad * 2
      height: Math.max(0, view.bodyBottom - view.headerY - Layout.home.pickerListY)
      contentHeight: sinkCol.height
      clip: true
      boundsBehavior: Flickable.StopAtBounds

      Column {
        id: sinkCol
        width: pickList.width
        spacing: Layout.home.pickerRowGap
        Repeater {
          model: view.island ? view.island.audioSinks : []
          DnButton {
            id: sinkRow
            required property var modelData
            width: sinkCol.width
            height: Layout.home.pickerRowH; radius: 8
            fillColor: modelData.current ? Qt.rgba(1, 1, 1, 0.07) : "transparent"
            hoverColor: Qt.rgba(1, 1, 1, 0.11)
            pressColor: Qt.rgba(1, 1, 1, 0.16)
            onClicked: view.chooseSink(modelData.name)
            Face {
              anchors.left: parent.left; anchors.leftMargin: 12
              anchors.right: checkMark.left; anchors.rightMargin: 8
              anchors.verticalCenter: parent.verticalCenter
              text: sinkRow.modelData.label
              color: sinkRow.modelData.current ? "white" : Qt.rgba(1, 1, 1, 0.78)
              font.pixelSize: 13
              font.weight: sinkRow.modelData.current ? Font.DemiBold : Font.Normal
              elide: Text.ElideRight
            }
            NotchIcon {
              id: checkMark
              visible: sinkRow.modelData.current
              anchors.right: parent.right; anchors.rightMargin: 12
              anchors.verticalCenter: parent.verticalCenter
              width: 15; height: 15; name: "check"; color: Qt.rgba(1, 1, 1, 0.86); weight: 2.1
            }
          }
        }
        Face {
          visible: !view.island || view.island.audioSinks.length === 0
          width: parent.width; height: Layout.home.pickerRowH
          verticalAlignment: Text.AlignVCenter
          text: "No audio outputs found"
          color: Qt.rgba(1, 1, 1, 0.55)
          font.pixelSize: 13
        }
      }
    }
  }
}

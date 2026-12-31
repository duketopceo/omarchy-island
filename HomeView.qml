import QtQuick 6.11
import "Layout.js" as Layout
import "Battery.js" as Battery

// Boring Notch's wide Home, rebuilt for Omarchy: header shortcuts, the real
// media controls/opt-in lyrics (or the live output control when idle), and a
// CalendarHomePanel column fed by CalendarSource. Every control either calls
// a live Island action or is disabled; there are no decorative buttons and no
// invented lyrics or favourites.
Item {
  id: view
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups
  property var island: null
  property var activity: null
  property color tint: view.t.accent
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
  readonly property real calY: view.columns.stacked
    ? view.bodyY + Layout.home.bodyH + view.columns.calendarGap : view.bodyY
  readonly property bool stacked: view.columns.stacked === true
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
  readonly property string batteryStatus: view.island ? String(view.island.batteryStatus || "") : ""
  readonly property string batteryState: Battery.state(view.batteryStatus, view.batteryPercent)
  readonly property string batteryTone: Battery.tone(view.batteryState)
  readonly property bool batteryCharging: view.batteryState === "charging"
  readonly property color batteryFill: view.batteryTone === "positive" ? view.t.positive
    : view.batteryTone === "warning" ? view.t.warning
    : view.batteryTone === "urgent" ? view.t.urgent : view.t.text
  readonly property color batteryBorderColor: view.batteryTone === "neutral"
    ? view.t.border : view.batteryFill

  readonly property var audioSinks: view.island && Array.isArray(view.island.audioSinks)
    ? view.island.audioSinks : []
  readonly property var currentSink: {
    for (var i = 0; i < view.audioSinks.length; i++) {
      if (view.audioSinks[i] && view.audioSinks[i].current === true) return view.audioSinks[i]
    }
    return null
  }
  readonly property string outputLabel: view.currentSink && view.currentSink.label
    ? String(view.currentSink.label) : "Choose output"
  readonly property string outputIconName: {
    var kind = view.currentSink ? String(view.currentSink.outputKind || "") : ""
    return kind === "headphones" || kind === "headset" ? "headphones" : "volume"
  }

  readonly property string titleText: view.hasMedia
    ? String(view.activity.card || view.activity.text || view.activity.identity || "Unknown title") : ""
  readonly property string artistText: view.hasMedia
    ? String(view.activity.artist || view.activity.subtitle || "") : ""
  readonly property string identityText: view.hasMedia
    ? (view.activity.identity && view.activity.identity !== view.artistText && view.activity.identity !== view.titleText
       ? String(view.activity.identity) : "") : ""
  readonly property var mediaSource: view.island && view.island.mediaSource ? view.island.mediaSource : null
  readonly property bool lyricsOn: view.island && view.island.settings ? view.island.settings.lyrics === true : false
  readonly property var lyricsModel: view.mediaSource ? view.mediaSource.lyricsView : null
  readonly property string lyricsState: view.lyricsModel && view.lyricsModel.state !== undefined
    ? String(view.lyricsModel.state) : "off"
  readonly property bool lyricsShown: view.hasMedia && view.lyricsOn &&
    view.lyricsState !== "off" && view.lyricsState !== "empty"
  readonly property bool remindersOk: view.island && view.island.settings
    ? view.island.settings.reminders === true : false
  readonly property int reminderCount: view.island && view.island.reminderCount !== undefined
    ? Math.max(0, Number(view.island.reminderCount) || 0) : 0
  readonly property string uiFont: {
    var p = view.parent
    while (p) {
      if (p.uiFont !== undefined) return String(p.uiFont)
      p = p.parent
    }
    return ""
  }
  property bool pickerOpen: false

  onActivityChanged: if (!view.hasMedia) view.pickerOpen = false
  onVisibleChanged: {
    if (!view.visible) {
      view.pickerOpen = false
      return
    }
    if (!view.hasMedia) view.refreshAudio()
  }
  onHasMediaChanged: if (!view.hasMedia && view.visible) view.refreshAudio()
  onPickerOpenChanged: if (view.pickerOpen) view.refreshAudio()

  function refreshAudio() {
    if (view.island && typeof view.island.refreshAudio === "function") view.island.refreshAudio()
  }
  function chooseSink(name) {
    if (view.island && typeof view.island.setAudioSink === "function") view.island.setAudioSink(name)
    view.pickerOpen = false
  }
  function toggleRecord() {
    if (!view.island) return
    if (view.rec) view.island.stopRecording()
    else view.island.startRecording()
  }

  Theme { id: defaultTheme }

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
        theme: view.theme
        visible: !view.stacked
        width: view.actionSize; height: view.actionH; radius: 8
        fillColor: view.t.selected
        hoverColor: view.t.hover
        pressColor: view.t.pressed
        onClicked: view.openPage("music")
        NotchIcon {
          theme: view.theme
          anchors.centerIn: parent
          width: 17; height: 17; name: "home"; color: view.t.text
        }
      }
      DnButton {
        theme: view.theme
        visible: view.shelfOk
        width: view.actionSize; height: view.actionH; radius: 8
        onClicked: view.openPage("shelf")
        NotchIcon {
          theme: view.theme
          anchors.centerIn: parent
          width: 18; height: 18; name: "shelf"; color: view.t.text
          opacity: parent.hovered ? 0.95 : 0.68
        }
      }
      DnButton {
        theme: view.theme
        visible: view.messagesOk
        width: view.actionSize; height: view.actionH; radius: 8
        onClicked: view.openPage("messages")
        NotchIcon {
          theme: view.theme
          anchors.centerIn: parent
          width: 18; height: 18; name: "messages"; color: view.t.text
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
          color: view.t.urgent
          Face {
            id: unreadText
            anchors.centerIn: parent
            text: view.unread > 9 ? "9+" : String(view.unread)
            color: view.t.text
            font.pixelSize: Math.round(9 * t.fontScale)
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
        theme: view.theme
        id: homeReminders
        objectName: "homeRemindersEntry"
        visible: view.remindersOk
        width: view.stacked ? view.actionSize : Math.max(view.actionSize, homeRemindersLabel.implicitWidth + 22)
        height: view.actionH; radius: 8
        onClicked: view.openPage("reminders")
        Row {
          anchors.centerIn: parent
          spacing: 5
          NotchIcon {
            theme: view.theme
            width: 14; height: 14; name: "timer"; color: view.t.text
            opacity: homeReminders.hovered ? 0.95 : 0.72
            anchors.verticalCenter: parent.verticalCenter
          }
          Face {
            id: homeRemindersLabel
            anchors.verticalCenter: parent.verticalCenter
            text: view.stacked ? "" : (view.reminderCount > 0 ? "Reminders · " + view.reminderCount : "Reminders")
            visible: !view.stacked
            color: view.t.text
            opacity: homeReminders.hovered ? 1 : 0.86
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.Medium
          }
        }
      }
      DnButton {
        theme: view.theme
        width: view.actionSize; height: view.actionH; radius: 8
        onClicked: view.openPage("timer")
        NotchIcon {
          theme: view.theme
          anchors.centerIn: parent
          width: 18; height: 18; name: "timer"; color: view.t.text
          opacity: parent.hovered ? 0.95 : 0.68
        }
      }
      DnButton {
        theme: view.theme
        width: view.actionSize; height: view.actionH; radius: 8
        enabled: view.canRecord || view.rec
        onClicked: {
          if (view.rec) view.openPage("recording")
          else if (view.island) view.island.startRecording()
        }
        NotchIcon {
          theme: view.theme
          visible: !view.rec
          anchors.centerIn: parent
          width: 17; height: 17; name: "record"; color: view.t.urgent
        }
        Rectangle {
          visible: view.rec
          anchors.centerIn: parent
          width: 11; height: 11; radius: 2.5
          color: view.t.urgent
        }
      }
      DnButton {
        theme: view.theme
        width: view.actionSize; height: view.actionH; radius: 8
        onClicked: view.openPage("settings")
        NotchIcon {
          theme: view.theme
          anchors.centerIn: parent
          width: 17; height: 17; name: "settings"; color: view.t.text
          opacity: parent.hovered ? 0.95 : 0.68
        }
      }
      Item {
        id: battery
        objectName: "homeBattery"
        visible: view.batteryOk
        width: batteryRow.implicitWidth + 3
        height: view.actionH

        MouseArea {
          objectName: "homeBatteryButton"
          anchors.fill: parent
          enabled: view.batteryOk
          acceptedButtons: Qt.LeftButton
          cursorShape: Qt.PointingHandCursor
          onClicked: view.openPage("system")
        }

        Row {
          id: batteryRow
          anchors.left: parent.left
          anchors.verticalCenter: parent.verticalCenter
          spacing: 6

          NotchIcon {
            theme: view.theme
            visible: view.batteryCharging
            width: visible ? 11 : 0
            height: 13
            anchors.verticalCenter: parent.verticalCenter
            name: "bolt"
            color: view.batteryTone === "positive" ? view.t.positive : view.batteryFill
          }
          Face {
            id: batteryPct
            anchors.verticalCenter: parent.verticalCenter
            text: view.batteryPercent + "%"
            color: view.batteryFill
            font.pixelSize: Math.round(12 * t.fontScale)
            font.weight: Font.Medium
            font.features: ({ "tnum": 1 })
          }
          Rectangle {
            id: batteryShell
            anchors.verticalCenter: parent.verticalCenter
            width: 24; height: 12; radius: 3.5
            color: view.t.hover
            border.width: 1.2
            border.color: view.batteryBorderColor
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
              color: view.batteryBorderColor
            }
          }
        }
      }
    }
  }

  // ---- left column: real player, or the live output control when idle ----
  Item {
    id: musicPanel
    objectName: "homeMusicPanel"
    x: view.pad
    y: view.bodyY
    width: view.musicW
    height: Layout.home.bodyH
    visible: !view.pickerOpen

    Item {
      id: activePlayer
      anchors.fill: parent
      visible: view.hasMedia

      ArtImage {
        theme: view.theme
        id: art
        x: 0; y: Layout.home.artY
        width: Layout.home.art; height: Layout.home.art
        radius: 18
        source: view.hasMedia ? String(view.activity.art || "") : ""
        ink: view.t.text
        glyphSize: 28
        scale: view.playing ? 1 : 0.96
        opacity: view.playing ? 1 : 0.86
        Behavior on scale { NumberAnimation { duration: 180; easing.type: Easing.OutCubic } }
        Behavior on opacity { NumberAnimation { duration: 180 } }
      }

      Item {
        id: trackInfo
        x: Layout.home.art + Layout.home.artGap
        y: view.lyricsShown ? 2 : Layout.home.artY
        width: Math.max(0, musicPanel.width - Layout.home.art - Layout.home.artGap)
        height: view.lyricsShown ? Math.max(0, musicPanel.height - 4) : Layout.home.art

        Face {
          x: 0; y: Layout.home.playerTitleY
          width: parent.width; height: Layout.home.playerTitleH
          text: view.titleText
          color: view.t.text
          font.pixelSize: Math.round(17 * t.fontScale)
          font.weight: Font.DemiBold
          horizontalAlignment: Text.AlignHCenter
          elide: Text.ElideRight
          maximumLineCount: 1
        }
        Face {
          x: 0; y: view.lyricsShown ? 20 : Layout.home.playerArtistY
          width: parent.width; height: view.lyricsShown ? 16 : Layout.home.playerArtistH
          text: view.artistText
          visible: text !== ""
          color: view.tint
          font.pixelSize: Math.round(13 * t.fontScale)
          font.weight: Font.Medium
          horizontalAlignment: Text.AlignHCenter
          elide: Text.ElideRight
          maximumLineCount: 1
        }
        Face {
          x: 0; y: Layout.home.playerIdentityY
          width: parent.width; height: Layout.home.playerIdentityH
          text: view.identityText
          visible: text !== "" && !view.lyricsShown
          color: view.t.text
          opacity: 0.46
          font.pixelSize: Math.round(11 * t.fontScale)
          font.weight: Font.Normal
          horizontalAlignment: Text.AlignHCenter
          elide: Text.ElideRight
          maximumLineCount: 1
        }

        MediaControls {


          theme: view.theme
          id: homeMediaControls
          objectName: "homeMediaControls"
          x: 20
          y: view.lyricsShown ? 38 : Layout.home.playerProgressY
          width: Math.max(0, parent.width - 48)
          activity: view.activity
          textColor: view.t.text
          mutedColor: view.t.muted
          accentColor: view.tint
          fontFamily: view.uiFont
          onShuffleRequested: view.act("media", "shuffle", 0)
          onLoopRequested: view.act("media", "loop", 0)
          onRateRequested: view.act("media", "rate", 0)
          onPreviousRequested: view.act("media", "previous", 0)
          onToggleRequested: view.act("media", "toggle", 0)
          onNextRequested: view.act("media", "next", 0)
          onSeekRequested: function(seconds) { view.act("media", "seek", seconds) }
        }

        MediaLyricsView {


          theme: view.theme
          id: homeLyrics
          objectName: "homeLyrics"
          x: homeMediaControls.x
          y: homeMediaControls.y + homeMediaControls.implicitHeight + 2
          width: homeMediaControls.width
          height: view.lyricsShown ? 44 : 0
          lyricsEnabled: view.lyricsOn
          view: view.lyricsModel
          textColor: view.t.text
          mutedColor: view.t.muted
          accentColor: view.tint
          fontFamily: view.uiFont
        }

        DnButton {
        theme: view.theme
          anchors.right: parent.right
          y: view.lyricsShown ? 38 : Layout.home.playerControlsY
          width: 32; height: 32; radius: 16
          enabled: view.hasMedia
          hoverColor: view.t.hover
          pressColor: view.t.pressed
          onClicked: view.pickerOpen = true
          NotchIcon {
            theme: view.theme
            anchors.centerIn: parent
            width: 20; height: 20; name: "headphones"; color: view.t.text
            opacity: parent.enabled ? (parent.hovered ? 1 : 0.72) : 0.35
          }
        }
      }
    }

    Item {
      id: idlePanel
      anchors.fill: parent
      visible: !view.hasMedia
      readonly property real copyX: Layout.home.art + Layout.home.artGap
      readonly property real copyW: Math.max(0, musicPanel.width - copyX)

      Rectangle {
        x: 0; y: Layout.home.artY
        width: Layout.home.art; height: Layout.home.art
        radius: 18
        color: view.t.hover
        NotchIcon {
          theme: view.theme
          anchors.centerIn: parent
          width: 30; height: 30
          name: "headphones"
          color: view.t.muted
          opacity: 0.72
        }
      }
      Face {
        x: idlePanel.copyX; y: Layout.home.artY
        width: idlePanel.copyW
        text: "Nothing playing"
        color: view.t.text
        font.pixelSize: Math.round(15 * t.fontScale)
        font.weight: Font.DemiBold
        elide: Text.ElideRight
      }
      Face {
        x: idlePanel.copyX; y: Layout.home.artY + 24
        width: idlePanel.copyW
        text: "Play something to control it here"
        color: view.t.muted
        font.pixelSize: Math.round(11 * t.fontScale)
        font.weight: Font.Normal
        elide: Text.ElideRight
      }
      DnButton {
        id: homeOutputButton
        objectName: "homeOutputButton"
        theme: view.theme
        x: idlePanel.copyX; y: Layout.home.playerControlsY
        width: idlePanel.copyW; height: Layout.home.outputH
        radius: 10
        enabled: view.island !== null
        fillColor: view.t.hover
        hoverColor: view.t.selected
        pressColor: view.t.pressed
        onClicked: view.pickerOpen = true
        NotchIcon {
          theme: view.theme
          x: 12
          anchors.verticalCenter: parent.verticalCenter
          width: 17; height: 17
          name: view.outputIconName
          color: view.t.text
          opacity: 0.78
        }
        Face {
          id: outputCaption
          x: 38
          anchors.verticalCenter: parent.verticalCenter
          text: "Output"
          color: view.t.muted
          font.pixelSize: Math.round(11 * t.fontScale)
          font.weight: Font.Medium
        }
        Face {
          anchors.left: outputCaption.right
          anchors.leftMargin: 8
          anchors.right: parent.right
          anchors.rightMargin: 12
          anchors.verticalCenter: parent.verticalCenter
          horizontalAlignment: Text.AlignRight
          text: view.outputLabel
          color: view.currentSink ? view.t.text : view.t.muted
          font.pixelSize: Math.round(12 * t.fontScale)
          font.weight: Font.Medium
          elide: Text.ElideRight
        }
      }
    }
  }

  // ---- right column: Home's calendar panel, fed by CalendarSource ----
  CalendarHomePanel {
    id: homeCalendarPanel
    objectName: "homeCalendarPanel"
    x: view.calX
    y: view.calY
    width: view.calW
    height: Layout.home.bodyH
    visible: !view.pickerOpen
    theme: view.theme
    source: view.island && view.island.calendarSource ? view.island.calendarSource : null
    island: view.island
    events: view.island && view.island.calendarEvents ? view.island.calendarEvents : []
    now: view.now
    weekStart: view.island && view.island.settings && view.island.settings.weekStart === 0 ? 0 : 1
    hideAllDay: view.island && view.island.settings ? view.island.settings.hideAllDay === true : false
    tint: view.tint
    onCalendarRequested: view.openPage("calendar")
    onJoinRequested: function(url) {
      if (view.island && view.island.calendarSource) view.island.calendarSource.join(url)
    }
    onDismissRequested: function(key) {
      if (view.island && view.island.calendarSource) view.island.calendarSource.dismiss(key)
    }
  }

  // ---- real PipeWire output picker, full card ----
  Rectangle {
    id: picker
    anchors.fill: parent
    visible: view.pickerOpen
    color: view.t.surface
    topLeftRadius: view.cornerTop
    topRightRadius: view.cornerTop
    bottomLeftRadius: view.cornerBottom
    bottomRightRadius: view.cornerBottom
    z: 50

    Face {
      x: view.pad; y: view.headerY
      text: "Output"
      color: view.t.text
      font.pixelSize: Math.round(17 * t.fontScale)
      font.weight: Font.DemiBold
    }
    DnButton {
        theme: view.theme
      x: view.width - view.pad - view.actionSize
      y: view.headerY
      width: view.actionSize; height: view.actionH; radius: 8
      onClicked: view.pickerOpen = false
      NotchIcon {
        theme: view.theme
        anchors.centerIn: parent
        width: 16; height: 16; name: "close"; color: view.t.muted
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
          model: view.audioSinks
          DnButton {
            id: sinkRow
            theme: view.theme
            required property var modelData
            width: sinkCol.width
            height: Layout.home.pickerRowH; radius: 8
            fillColor: modelData.current ? view.t.hover : "transparent"
            hoverColor: view.t.selected
            pressColor: view.t.pressed
            onClicked: view.chooseSink(modelData.name)
            Face {
              anchors.left: parent.left; anchors.leftMargin: 12
              anchors.right: checkMark.left; anchors.rightMargin: 8
              anchors.verticalCenter: parent.verticalCenter
              text: sinkRow.modelData.label
              color: sinkRow.modelData.current ? view.t.text : view.t.muted
              font.pixelSize: Math.round(13 * t.fontScale)
              font.weight: sinkRow.modelData.current ? Font.DemiBold : Font.Normal
              elide: Text.ElideRight
            }
            NotchIcon {
              theme: view.theme
              id: checkMark
              visible: sinkRow.modelData.current
              anchors.right: parent.right; anchors.rightMargin: 12
              anchors.verticalCenter: parent.verticalCenter
              width: 15; height: 15; name: "check"; color: view.t.text; weight: 2.1
            }
          }
        }
        Face {
          visible: view.audioSinks.length === 0
          width: parent.width; height: Layout.home.pickerRowH
          verticalAlignment: Text.AlignVCenter
          text: "No audio outputs found"
          color: view.t.border
          font.pixelSize: Math.round(13 * t.fontScale)
        }
      }
    }
  }
}

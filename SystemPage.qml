import QtQuick 6.11
import "Hud.js" as Hud
import "SystemStats.js" as SystemStats
import "Drives.js" as Drives
import "Vpn.js" as Vpn
import "SystemControls.js" as Controls

// Self-contained System page. Five sections (controls, stats, drives, VPN,
// camera) live on one page; the parent supplies the real Island context,
// injected DND state, and active/fullscreen wiring. Shared HUD/drives/VPN
// sources are owned by Island and gated by settings; local section sources run
// only while their section is live. No section fabricates controls or values.
Item {
  id: root
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property var island: null
  property bool active: false
  property bool fullscreen: false
  property bool dndActive: false
  property bool dndAvailable: false
  property string dndError: ""
  property int statsInterval: 2000
  property string section: "controls"
  property string previousSection: "controls"
  // Focus activity confirmation: clicking Focus opens Controls with this set;
  // DND is never turned off until the user confirms.
  property bool focusConfirm: false
  // True while MirrorPage's Back is returning to the previous System section,
  // so the hosting card does not also leave the System page.
  property bool cameraBacking: false
  // Shared sources owned by Island (global drives watcher / VPN poller / HUD).
  property var sharedHud: null
  property var sharedDrives: null
  property var sharedVpn: null

  signal dndToggleRequested()
  signal backRequested()
  signal closeRequested()

  Theme { id: defaultTheme }

  readonly property bool hasSharedHud: root.sharedHud !== null && root.sharedHud !== undefined
  readonly property bool hasSharedDrives: root.sharedDrives !== null && root.sharedDrives !== undefined
  readonly property bool hasSharedVpn: root.sharedVpn !== null && root.sharedVpn !== undefined
  // Public handles to the real section sources (state and explicit actions).
  readonly property var hud: root.hasSharedHud ? root.sharedHud : hudSource
  readonly property alias stats: statsSource
  readonly property var drives: root.hasSharedDrives ? root.sharedDrives : drivesSource
  readonly property var vpn: root.hasSharedVpn ? root.sharedVpn : vpnSource
  readonly property bool focusConfirmActive: root.focusConfirm && root.dndActive && root.dndAvailable

  implicitWidth: 304
  implicitHeight: 340

  readonly property bool live: root.active && root.visible
  readonly property var tabs: [
    { id: "controls", label: "Controls" },
    { id: "stats", label: "Stats" },
    { id: "drives", label: "Drives" },
    { id: "vpn", label: "VPN" },
    { id: "camera", label: "Camera" }
  ]

  readonly property var islandSettings: root.island && root.island.settings !== undefined ? root.island.settings : null
  readonly property string shellText: root.island && root.island.shellText !== undefined ? String(root.island.shellText) : ""
  readonly property bool hudCapable: root.islandSettings !== null && Hud.effective(root.islandSettings, root.shellText)
  readonly property var toolMap: root.island && root.island.tools !== undefined ? root.island.tools : null
  readonly property bool volumeToolOk: root.toolMap !== null && root.toolMap.wpctl === true
  readonly property bool brightnessToolOk: root.toolMap !== null && root.toolMap.brightnessctl === true
  readonly property string backlightName: {
    if (!root.island || !root.island.power || !root.island.power.backlights) return ""
    var list = root.island.power.backlights
    if (typeof list.length !== "number" || list.length === 0) return ""
    return typeof list[0] === "string" ? list[0] : ""
  }
  readonly property bool driveEnabled: root.islandSettings !== null && root.islandSettings.driveActivity === true
  readonly property bool vpnEnabled: root.islandSettings !== null && root.islandSettings.vpnActivity === true

  readonly property color plateColor: root.t.hover
  readonly property color strongFill: root.t.selected
  readonly property color hoverFill: root.t.hover
  readonly property color pressFill: root.t.pressed
  readonly property color errorColor: root.t.urgent
  readonly property color cpuColor: root.t.warning
  readonly property color memoryColor: root.t.accent

  readonly property var statsSeries: statsSource ? statsSource.series : null
  readonly property bool statsHasSeries: !!root.statsSeries && (
    (Array.isArray(root.statsSeries.cpu) && root.statsSeries.cpu.length > 0) ||
    (Array.isArray(root.statsSeries.memory) && root.statsSeries.memory.length > 0))

  // ---- Public page behavior ----

  function isValidSection(id) {
    return id === "controls" || id === "stats" || id === "drives" || id === "vpn" || id === "camera"
  }

  // Refresh a shared enabled source when its section is entered. Disabled
  // drives use a single --once snapshot driven by the global source's active
  // state; disabled VPN performs no automatic read and needs explicit Refresh.
  function syncSharedSection(id) {
    // Entry refresh happens once the page is actually live (onLiveChanged);
    // pre-live section selection must not issue duplicate helper commands.
    if (!root.live) return
    if (id === "drives" && root.driveEnabled && root.hasSharedDrives) {
      if (typeof root.drives.refresh === "function") root.drives.refresh()
    }
    if (id === "vpn" && root.vpnEnabled && root.hasSharedVpn) {
      if (typeof root.vpn.refresh === "function") root.vpn.refresh()
    }
  }

  function openSection(id) {
    if (!root.isValidSection(id)) return false
    if (id === root.section) return true
    if (id === "camera") {
      if (root.section !== "camera") root.previousSection = root.section
      root.section = "camera"
      return true
    }
    if (root.section === "camera") root.previousSection = "controls"
    root.section = id
    root.syncSharedSection(id)
    return true
  }

  function toggleDnd() {
    if (!root.dndAvailable) return false
    root.dndToggleRequested()
    return true
  }

  function requestFocusConfirm() {
    root.openSection("controls")
    root.focusConfirm = root.dndActive && root.dndAvailable
    return root.focusConfirm
  }

  function confirmFocusDisable() {
    if (!root.focusConfirmActive) return false
    root.focusConfirm = false
    return root.toggleDnd()
  }

  function cancelFocusConfirm() {
    root.focusConfirm = false
  }

  function leaveCamera() {
    var back = root.previousSection
    if (!root.isValidSection(back) || back === "camera") back = "controls"
    root.previousSection = "controls"
    root.section = back
    root.syncSharedSection(back)
    root.cameraBacking = true
    root.backRequested()
    root.cameraBacking = false
  }

  function requestBack() {
    if (root.section === "camera") root.leaveCamera()
    else root.backRequested()
  }

  function requestClose() {
    root.closeRequested()
  }

  function count() { return 1 }
  function heightFor(rows) { return 340 }

  // ---- Drive row helpers (display only; mutations go through DrivesSource) ----

  function driveDetail(drive) {
    if (!drive) return ""
    var parts = []
    if (typeof drive.size === "number" && drive.size > 0) {
      var size = SystemStats.formatBytes(drive.size)
      if (size !== "") parts.push(size)
    }
    if (typeof drive.fstype === "string" && drive.fstype !== "") parts.push(drive.fstype)
    if (typeof drive.transport === "string" && drive.transport !== "") parts.push(drive.transport)
    if (drive.readOnly === true) parts.push("Read-only")
    if (drive.swap === true) parts.push("Swap")
    parts.push(drive.mounted === true ? "Mounted" : "Not mounted")
    return parts.join(" \u00b7 ")
  }

  function targetMountPath(target) {
    if (!target) return ""
    if (typeof target.mountPath === "string" && target.mountPath.charAt(0) === "/") return target.mountPath
    if (Array.isArray(target.mountpoints)) {
      for (var i = 0; i < target.mountpoints.length; i++) {
        var p = target.mountpoints[i]
        if (typeof p === "string" && p.charAt(0) === "/") return p
      }
    }
    return ""
  }

  function driveMounts(drive) {
    if (!drive) return ""
    var out = []
    var seen = {}
    function add(path) {
      if (typeof path !== "string" || path.charAt(0) !== "/" || seen[path]) return
      seen[path] = true
      out.push(path)
    }
    if (Array.isArray(drive.targets)) {
      for (var i = 0; i < drive.targets.length; i++) {
        var t = drive.targets[i]
        if (!t || t.mounted !== true) continue
        var p = root.targetMountPath(t)
        if (p !== "") add(p)
      }
    }
    if (Array.isArray(drive.mountpoints)) {
      for (var j = 0; j < drive.mountpoints.length; j++) add(drive.mountpoints[j])
    }
    if (out.length === 0) add(root.targetMountPath(drive))
    return out.join("  ")
  }

  function mountAvailable(drive) {
    if (!drive || !Array.isArray(drive.targets)) return false
    for (var i = 0; i < drive.targets.length; i++) {
      var t = drive.targets[i]
      if (!t || t.swap === true || !Drives.isDevicePath(t.path)) continue
      if (t.mounted !== true) return true
    }
    return false
  }

  function unmountAvailable(drive) {
    if (!drive || !Array.isArray(drive.targets)) return false
    for (var i = 0; i < drive.targets.length; i++) {
      var t = drive.targets[i]
      if (!t || t.swap === true || !Drives.isDevicePath(t.path)) continue
      if (t.mounted === true && Array.isArray(t.mountpoints) && t.mountpoints.length > 0) return true
    }
    return false
  }

  function ejectAvailable(drive) {
    if (!drive) return false
    var plan = Drives.ejectPlan(drive)
    return plan.ok === true
  }

  function openPath(drive) {
    if (!drive) return ""
    if (Array.isArray(drive.targets)) {
      for (var i = 0; i < drive.targets.length; i++) {
        var t = drive.targets[i]
        if (!t || t.mounted !== true) continue
        var p = root.targetMountPath(t)
        if (p !== "") return p
      }
    }
    return root.targetMountPath(drive)
  }

  function fileUrl(path) {
    var parts = String(path).split("/")
    for (var i = 0; i < parts.length; i++) parts[i] = encodeURIComponent(parts[i])
    return "file://" + parts.join("/")
  }

  function openDrive(drive) {
    var path = root.openPath(drive)
    if (path === "") return false
    Qt.openUrlExternally(root.fileUrl(path))
    return true
  }

  function busyLabel(action) {
    if (action === "mount") return "Mounting..."
    if (action === "unmount") return "Unmounting..."
    if (action === "eject") return "Ejecting..."
    return "Working..."
  }

  function vpnErrorText(err) {
    if (!err) return ""
    var message = typeof err.message === "string" ? err.message : ""
    if (message === "") return ""
    if (typeof err.provider === "string" && err.provider !== "") {
      var name = Vpn.NAMES[err.provider] || err.provider
      return name + ": " + message
    }
    return message
  }

  // ---- Sources (all stop when live is false) ----

  HudSource {
    id: hudSource
    effective: !root.hasSharedHud && root.live && root.section === "controls" && root.hudCapable
    backlight: root.backlightName
    volumeWritable: root.volumeToolOk
    brightnessWritable: root.brightnessToolOk && root.backlightName !== ""
  }

  SystemStatsSource {
    id: statsSource
    active: root.live && root.section === "stats"
    interval: root.statsInterval
  }

  DrivesSource {
    id: drivesSource
    enabled: root.driveEnabled
    active: !root.hasSharedDrives && root.live && root.section === "drives"
  }

  VpnSource {
    id: vpnSource
    enabled: root.vpnEnabled
    active: !root.hasSharedVpn && root.live && root.section === "vpn"
  }

  onLiveChanged: {
    if (!root.live) {
      root.focusConfirm = false
      if (root.section === "camera") {
        root.section = "controls"
        root.previousSection = "controls"
      }
    } else {
      root.syncSharedSection(root.section)
    }
  }
  onDndActiveChanged: if (!root.dndActive) root.focusConfirm = false

  // ---- Layout ----

  Item {
    id: normalArea
    anchors.fill: parent
    visible: root.section !== "camera"

    Item {
      id: tabsArea
      x: 0
      y: 0
      width: parent.width
      height: 28

      Row {
        id: tabRow
        anchors.fill: parent
        spacing: 4

        Repeater {
          model: root.tabs
          DnButton {
            theme: root.theme
            width: Math.max(44, (tabRow.width - 4 * (root.tabs.length - 1)) / Math.max(1, root.tabs.length))
            height: 28
            radius: 14
            enabled: true
            fillColor: root.section === modelData.id ? root.strongFill : root.t.hover
            hoverColor: root.hoverFill
            pressColor: root.pressFill
            onClicked: root.openSection(modelData.id)

            Face {
              anchors.centerIn: parent
              width: parent.width - 8
              horizontalAlignment: Text.AlignHCenter
              elide: Text.ElideRight
              text: modelData.label
              color: root.section === modelData.id ? root.t.text : root.t.muted
              font.pixelSize: Math.round(11 * t.fontScale)
              font.weight: Font.DemiBold
            }
          }
        }
      }
    }

    Flickable {
      id: flick
      x: 0
      y: 36
      width: parent.width
      height: Math.max(0, parent.height - 36)
      clip: true
      interactive: true
      boundsBehavior: Flickable.StopAtBounds
      contentWidth: width
      contentHeight: sectionColumn.implicitHeight

      Column {
        id: sectionColumn
        width: flick.width
        spacing: 8

        // ================= Controls =================
        Column {
          id: controlsSection
          width: parent.width
          spacing: 8
          visible: root.section === "controls"

          Rectangle {
            width: parent.width
            height: 56
            radius: 12
            color: root.plateColor

            Item {
              anchors.fill: parent
              anchors.leftMargin: 12
              anchors.rightMargin: 12

              Column {
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width - (root.focusConfirmActive ? focusConfirmRow.width : dndButton.width) - 12
                spacing: 2

                Face {
                  text: "Do Not Disturb"
                  color: root.t.text
                  font.pixelSize: Math.round(13 * t.fontScale)
                  font.weight: Font.DemiBold
                }
                Face {
                  width: parent.width
                  elide: Text.ElideRight
                  text: !root.dndAvailable ? "Unavailable on this desktop"
                    : (root.focusConfirmActive ? "Turn off Focus?"
                      : (root.dndActive ? "Focus is on" : "Focus is off"))
                  color: root.t.muted
                  font.pixelSize: Math.round(11 * t.fontScale)
                  font.weight: Font.Medium
                }
                Face {
                  visible: root.dndError !== ""
                  width: parent.width
                  elide: Text.ElideRight
                  text: root.dndError
                  color: root.errorColor
                  font.pixelSize: Math.round(10 * t.fontScale)
                  font.weight: Font.Medium
                }
              }

              DnButton {
                id: dndButton
                theme: root.theme
                visible: root.dndAvailable && !root.focusConfirmActive
                enabled: root.dndAvailable
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                width: 64
                height: 28
                radius: 14
                fillColor: root.dndActive ? root.strongFill : root.t.hover
                hoverColor: root.hoverFill
                pressColor: root.pressFill
                onClicked: root.toggleDnd()

                Face {
                  anchors.centerIn: parent
                  text: root.dndActive ? "On" : "Off"
                  color: root.t.text
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.DemiBold
                }
              }

              Row {
                id: focusConfirmRow
                visible: root.focusConfirmActive
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                spacing: 6

                DnButton {
                  id: focusKeepButton
                  theme: root.theme
                  width: 48
                  height: 24
                  radius: 12
                  fillColor: root.t.hover
                  hoverColor: root.hoverFill
                  pressColor: root.pressFill
                  onClicked: root.cancelFocusConfirm()

                  Face {
                    anchors.centerIn: parent
                    text: "Keep"
                    color: root.t.text
                    font.pixelSize: Math.round(10 * t.fontScale)
                    font.weight: Font.DemiBold
                  }
                }

                DnButton {
                  id: focusOffButton
                  theme: root.theme
                  width: 60
                  height: 24
                  radius: 12
                  fillColor: root.strongFill
                  hoverColor: root.hoverFill
                  pressColor: root.pressFill
                  onClicked: root.confirmFocusDisable()

                  Face {
                    anchors.centerIn: parent
                    text: "Turn off"
                    color: root.t.text
                    font.pixelSize: Math.round(10 * t.fontScale)
                    font.weight: Font.DemiBold
                  }
                }
              }

              Face {
                visible: !root.dndAvailable
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                text: "Unavailable"
                color: root.t.muted
                font.pixelSize: Math.round(11 * t.fontScale)
                font.weight: Font.Medium
              }
            }
          }

          Rectangle {
            width: parent.width
            height: hudBody.implicitHeight + 24
            radius: 12
            color: root.plateColor

            Column {
              id: hudBody
              x: 12
              y: 12
              width: parent.width - 24
              spacing: 8

              Face {
                text: "Sound & Display"
                color: root.t.text
                font.pixelSize: Math.round(13 * t.fontScale)
                font.weight: Font.DemiBold
              }

              Face {
                visible: !root.hudCapable
                width: parent.width
                wrapMode: Text.WordWrap
                text: "HUD controls unavailable. Enable the HUD and disable the Omarchy OSD to adjust volume and brightness here."
                color: root.t.muted
                font.pixelSize: Math.round(11 * t.fontScale)
                font.weight: Font.Medium
              }

              // ---- Volume ----
              Item {
                visible: root.hudCapable && root.hud.volumeAvailable
                width: parent.width
                height: 24

                Face {
                  anchors.left: parent.left
                  anchors.verticalCenter: parent.verticalCenter
                  text: "Volume"
                  color: root.t.text
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.Medium
                }
                DnButton {
                  id: muteButton
                  theme: root.theme
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  width: 58
                  height: 24
                  radius: 12
                  enabled: root.hud.volumeAvailable
                  fillColor: root.t.hover
                  hoverColor: root.hoverFill
                  pressColor: root.pressFill
                  onClicked: root.hud.toggleMute()

                  Face {
                    anchors.centerIn: parent
                    text: root.hud.volumeMuted ? "Unmute" : "Mute"
                    color: root.t.text
                    font.pixelSize: Math.round(10 * t.fontScale)
                    font.weight: Font.DemiBold
                  }
                }
                Face {
                  anchors.right: muteButton.left
                  anchors.rightMargin: 8
                  anchors.verticalCenter: parent.verticalCenter
                  text: root.hud.volumeMuted ? "Muted" : Math.round(root.hud.volumePct) + "%"
                  color: root.hud.volumeMuted ? root.t.muted : root.t.text
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.DemiBold
                }
              }

              Row {
                visible: root.hudCapable && root.hud.volumeAvailable
                id: volumeRow
                width: parent.width
                height: 24
                spacing: 6

                DnButton {
                  id: volumeDown
                  theme: root.theme
                  width: 24
                  height: 24
                  radius: 12
                  enabled: root.hud.volumeAvailable
                  fillColor: root.t.hover
                  hoverColor: root.hoverFill
                  pressColor: root.pressFill
                  onClicked: root.hud.requestVolumeBy(-1)

                  Face {
                    anchors.centerIn: parent
                    text: "-"
                    color: root.t.text
                    font.pixelSize: Math.round(14 * t.fontScale)
                    font.weight: Font.DemiBold
                  }
                }

                LevelSlider {
                  theme: root.theme
                  width: Math.max(40, volumeRow.width - 24 - 24 - 12)
                  height: 24
                  value: root.hud.volumePct / 100
                  fillColor: root.cpuColor
                  enabled: root.hud.volumeAvailable
                  onMoved: function(value) { root.hud.requestVolume(value) }
                  onFinished: function(value) { root.hud.requestVolume(value) }
                  onStepped: function(direction) { root.hud.requestVolumeBy(direction) }
                  onCanceled: root.hud.cancelRequest("volume")
                }

                DnButton {
                  id: volumeUp
                  theme: root.theme
                  width: 24
                  height: 24
                  radius: 12
                  enabled: root.hud.volumeAvailable
                  fillColor: root.t.hover
                  hoverColor: root.hoverFill
                  pressColor: root.pressFill
                  onClicked: root.hud.requestVolumeBy(1)

                  Face {
                    anchors.centerIn: parent
                    text: "+"
                    color: root.t.text
                    font.pixelSize: Math.round(13 * t.fontScale)
                    font.weight: Font.DemiBold
                  }
                }
              }

              Face {
                visible: root.hudCapable && !root.hud.volumeAvailable
                width: parent.width
                wrapMode: Text.WordWrap
                text: !root.volumeToolOk ? "Volume control is unavailable on this system."
                  : "Audio output unavailable"
                color: root.t.muted
                font.pixelSize: Math.round(11 * t.fontScale)
                font.weight: Font.Medium
              }

              Face {
                visible: root.hudCapable && root.hud.volumeError !== ""
                width: parent.width
                wrapMode: Text.WordWrap
                text: root.hud.volumeError
                color: root.errorColor
                font.pixelSize: Math.round(11 * t.fontScale)
                font.weight: Font.Medium
              }

              // ---- Brightness (hidden whenever unavailable) ----
              Item {
                visible: root.hudCapable && root.hud.brightnessAvailable
                width: parent.width
                height: 24

                Face {
                  anchors.left: parent.left
                  anchors.verticalCenter: parent.verticalCenter
                  text: "Brightness"
                  color: root.t.text
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.Medium
                }
                Face {
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  text: Math.round(root.hud.brightnessPct) + "%"
                  color: root.t.text
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.DemiBold
                }
              }

              Row {
                visible: root.hudCapable && root.hud.brightnessAvailable
                id: brightnessRow
                width: parent.width
                height: 24
                spacing: 6

                DnButton {
                  id: brightnessDown
                  theme: root.theme
                  width: 24
                  height: 24
                  radius: 12
                  enabled: root.hud.brightnessAvailable
                  fillColor: root.t.hover
                  hoverColor: root.hoverFill
                  pressColor: root.pressFill
                  onClicked: root.hud.requestBrightnessBy(-1)

                  Face {
                    anchors.centerIn: parent
                    text: "-"
                    color: root.t.text
                    font.pixelSize: Math.round(14 * t.fontScale)
                    font.weight: Font.DemiBold
                  }
                }

                LevelSlider {
                  theme: root.theme
                  width: Math.max(40, brightnessRow.width - 24 - 24 - 12)
                  height: 24
                  value: root.hud.brightnessPct / 100
                  fillColor: root.memoryColor
                  enabled: root.hud.brightnessAvailable
                  onMoved: function(value) { root.hud.requestBrightness(value) }
                  onFinished: function(value) { root.hud.requestBrightness(value) }
                  onStepped: function(direction) { root.hud.requestBrightnessBy(direction) }
                  onCanceled: root.hud.cancelRequest("brightness")
                }

                DnButton {
                  id: brightnessUp
                  theme: root.theme
                  width: 24
                  height: 24
                  radius: 12
                  enabled: root.hud.brightnessAvailable
                  fillColor: root.t.hover
                  hoverColor: root.hoverFill
                  pressColor: root.pressFill
                  onClicked: root.hud.requestBrightnessBy(1)

                  Face {
                    anchors.centerIn: parent
                    text: "+"
                    color: root.t.text
                    font.pixelSize: Math.round(13 * t.fontScale)
                    font.weight: Font.DemiBold
                  }
                }
              }

              Face {
                visible: root.hudCapable && root.hud.brightnessError !== ""
                width: parent.width
                wrapMode: Text.WordWrap
                text: root.hud.brightnessError
                color: root.errorColor
                font.pixelSize: Math.round(11 * t.fontScale)
                font.weight: Font.Medium
              }
            }
          }
        }

        // ================= Stats =================
        Column {
          id: statsSection
          width: parent.width
          spacing: 8
          visible: root.section === "stats"

          Face {
            visible: statsSource.snapshot === null && statsSource.error === ""
            width: parent.width
            text: "Reading system stats..."
            color: root.t.muted
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.Medium
          }

          Face {
            visible: statsSource.error !== ""
            width: parent.width
            wrapMode: Text.WordWrap
            text: statsSource.error
            color: root.errorColor
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.Medium
          }

          Rectangle {
            visible: statsSource.snapshot !== null
            width: parent.width
            height: statsMain.implicitHeight + 20
            radius: 12
            color: root.plateColor

            Column {
              id: statsMain
              x: 12
              y: 10
              width: parent.width - 24
              spacing: 6

              Item {
                width: parent.width
                height: 20

                Face {
                  anchors.left: parent.left
                  anchors.verticalCenter: parent.verticalCenter
                  text: "CPU"
                  color: root.t.text
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.Medium
                }
                Face {
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  text: statsSource.cpuText
                  color: statsSource.cpuAvailable ? root.t.text : root.t.muted
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.DemiBold
                }
              }

              Item {
                width: parent.width
                height: 20

                Face {
                  anchors.left: parent.left
                  anchors.verticalCenter: parent.verticalCenter
                  text: "Memory"
                  color: root.t.text
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.Medium
                }
                Face {
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  text: statsSource.memoryText
                  color: statsSource.memoryPercentAvailable ? root.t.text : root.t.muted
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.DemiBold
                }
              }

              Face {
                visible: statsSource.memoryDetail !== ""
                width: parent.width
                text: statsSource.memoryDetail
                color: root.t.muted
                font.pixelSize: Math.round(10 * t.fontScale)
                font.weight: Font.Medium
              }
            }
          }

          Rectangle {
            visible: statsSource.snapshot !== null
            width: parent.width
            height: graphBody.implicitHeight + 20
            radius: 12
            color: root.plateColor

            Column {
              id: graphBody
              x: 12
              y: 10
              width: parent.width - 24
              spacing: 6

              Item {
                width: parent.width
                height: 16

                Rectangle {
                  anchors.left: parent.left
                  anchors.verticalCenter: parent.verticalCenter
                  width: 8
                  height: 8
                  radius: 4
                  color: root.cpuColor
                }
                Face {
                  anchors.left: parent.left
                  anchors.leftMargin: 12
                  anchors.verticalCenter: parent.verticalCenter
                  text: "CPU"
                  color: root.t.muted
                  font.pixelSize: Math.round(10 * t.fontScale)
                  font.weight: Font.Medium
                }
                Rectangle {
                  anchors.left: parent.left
                  anchors.leftMargin: 48
                  anchors.verticalCenter: parent.verticalCenter
                  width: 8
                  height: 8
                  radius: 4
                  color: root.memoryColor
                }
                Face {
                  anchors.left: parent.left
                  anchors.leftMargin: 60
                  anchors.verticalCenter: parent.verticalCenter
                  text: "Memory"
                  color: root.t.muted
                  font.pixelSize: Math.round(10 * t.fontScale)
                  font.weight: Font.Medium
                }
                Face {
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  text: "Recent samples"
                  color: root.t.muted
                  font.pixelSize: Math.round(10 * t.fontScale)
                  font.weight: Font.Medium
                }
              }

              Face {
                visible: !root.statsHasSeries
                width: parent.width
                text: "Collecting samples..."
                color: root.t.muted
                font.pixelSize: Math.round(11 * t.fontScale)
                font.weight: Font.Medium
              }

              Canvas {
                id: statsCanvas
                visible: root.statsHasSeries
                width: parent.width
                height: 60
                antialiasing: true
                property var series: statsSource.series
                property color gridColor: root.t.divider
                onSeriesChanged: requestPaint()
                onGridColorChanged: requestPaint()
                onWidthChanged: requestPaint()
                onHeightChanged: requestPaint()
                onVisibleChanged: if (visible) requestPaint()
                onPaint: {
                  var ctx = getContext("2d")
                  ctx.clearRect(0, 0, width, height)
                  if (width <= 0 || height <= 0) return
                  ctx.strokeStyle = String(statsCanvas.gridColor)
                  ctx.lineWidth = 1
                  ctx.beginPath()
                  ctx.moveTo(0, height - 1)
                  ctx.lineTo(width, height - 1)
                  ctx.moveTo(0, height / 2)
                  ctx.lineTo(width, height / 2)
                  ctx.stroke()

                  var data = statsCanvas.series || {}
                  function drawLine(list, color) {
                    if (!Array.isArray(list) || list.length === 0) return
                    var limit = typeof data.limit === "number" && data.limit > 0 ? data.limit : 60
                    var start = Math.max(0, list.length - limit)
                    var count = list.length - start
                    if (count <= 0) return
                    ctx.strokeStyle = color
                    ctx.lineWidth = 1.6
                    ctx.lineJoin = "round"
                    ctx.lineCap = "round"
                    ctx.beginPath()
                    var started = false
                    for (var i = 0; i < count; i++) {
                      var sample = list[start + i]
                      var value = sample && typeof sample.value === "number" && isFinite(sample.value) ? sample.value : null
                      if (value === null) { started = false; continue }
                      var x = count <= 1 ? width : (i / (count - 1)) * width
                      var clamped = Math.max(0, Math.min(100, value))
                      var y = height - 2 - (clamped / 100) * (height - 4)
                      if (!started) { ctx.moveTo(x, y); started = true }
                      else ctx.lineTo(x, y)
                    }
                    ctx.stroke()
                  }
                  drawLine(data.cpu, root.cpuColor)
                  drawLine(data.memory, root.memoryColor)
                }
              }
            }
          }

          Rectangle {
            visible: statsSource.batteryRows.length > 0
            width: parent.width
            height: batteryBody.implicitHeight + 20
            radius: 12
            color: root.plateColor

            Column {
              id: batteryBody
              x: 12
              y: 10
              width: parent.width - 24
              spacing: 5

              Face {
                text: "Battery"
                color: root.t.text
                font.pixelSize: Math.round(13 * t.fontScale)
                font.weight: Font.DemiBold
              }

              Repeater {
                model: statsSource.batteryRows

                Item {
                  width: batteryBody.width
                  height: 18

                  Face {
                    anchors.left: parent.left
                    anchors.verticalCenter: parent.verticalCenter
                    text: modelData.label
                    color: root.t.muted
                    font.pixelSize: Math.round(11 * t.fontScale)
                    font.weight: Font.Medium
                  }
                  Face {
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    text: modelData.text
                    color: root.t.text
                    font.pixelSize: Math.round(11 * t.fontScale)
                    font.weight: Font.DemiBold
                  }
                }
              }
            }
          }

          Rectangle {
            visible: statsSource.powerVisible
            width: parent.width
            height: powerBody.implicitHeight + 20
            radius: 12
            color: root.plateColor

            Column {
              id: powerBody
              x: 12
              y: 10
              width: parent.width - 24
              spacing: 6

              Item {
                width: parent.width
                height: 20

                Face {
                  anchors.left: parent.left
                  anchors.verticalCenter: parent.verticalCenter
                  text: "Power profile"
                  color: root.t.text
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.Medium
                }
                Face {
                  anchors.right: parent.right
                  anchors.verticalCenter: parent.verticalCenter
                  text: statsSource.powerModel.currentText !== ""
                    ? statsSource.profileLabel(statsSource.powerModel.currentText) : "Unavailable"
                  color: statsSource.powerModel.currentText !== "" ? root.t.text : root.t.muted
                  font.pixelSize: Math.round(12 * t.fontScale)
                  font.weight: Font.DemiBold
                }
              }

              Row {
                visible: statsSource.powerModel.showSwitches
                id: powerRow
                width: parent.width
                height: 26
                spacing: 4

                Repeater {
                  model: statsSource.powerModel.showSwitches ? statsSource.powerModel.profiles : []

                  DnButton {
                    theme: root.theme
                    width: Math.max(48, (powerRow.width - 4 * (Math.max(1, statsSource.powerModel.profiles.length) - 1)) /
                      Math.max(1, statsSource.powerModel.profiles.length))
                    height: 26
                    radius: 13
                    enabled: !statsSource.switching && modelData !== statsSource.powerModel.current
                    fillColor: modelData === statsSource.powerModel.current ? root.strongFill : root.t.hover
                    hoverColor: root.hoverFill
                    pressColor: root.pressFill
                    onClicked: statsSource.setPowerProfile(modelData)

                    Face {
                      anchors.centerIn: parent
                      width: parent.width - 6
                      horizontalAlignment: Text.AlignHCenter
                      elide: Text.ElideRight
                      text: statsSource.profileLabel(modelData)
                      color: root.t.text
                      font.pixelSize: Math.round(10 * t.fontScale)
                      font.weight: Font.DemiBold
                    }
                  }
                }
              }

              Face {
                visible: statsSource.powerModel.currentText !== "" && !statsSource.powerModel.showSwitches
                width: parent.width
                wrapMode: Text.WordWrap
                text: statsSource.powerModel.placeholder ? "Switching is unavailable (placeholder backend)."
                  : "Switching is unavailable."
                color: root.t.muted
                font.pixelSize: Math.round(10 * t.fontScale)
                font.weight: Font.Medium
              }

              Face {
                visible: statsSource.switching
                text: "Switching profile..."
                color: root.t.muted
                font.pixelSize: Math.round(10 * t.fontScale)
                font.weight: Font.Medium
              }

              Face {
                visible: statsSource.powerError !== ""
                width: parent.width
                wrapMode: Text.WordWrap
                text: statsSource.powerError
                color: root.errorColor
                font.pixelSize: Math.round(11 * t.fontScale)
                font.weight: Font.Medium
              }
            }
          }
        }

        // ================= Drives =================
        Column {
          id: drivesSection
          width: parent.width
          spacing: 8
          visible: root.section === "drives"

          Item {
            width: parent.width
            height: 26

            Face {
              anchors.left: parent.left
              anchors.verticalCenter: parent.verticalCenter
              text: "Drives"
              color: root.t.text
              font.pixelSize: Math.round(13 * t.fontScale)
              font.weight: Font.DemiBold
            }

            DnButton {
              theme: root.theme
              anchors.right: parent.right
              anchors.verticalCenter: parent.verticalCenter
              width: 64
              height: 24
              radius: 12
              enabled: root.drives.active && root.drives.busyPath === ""
              fillColor: root.t.hover
              hoverColor: root.hoverFill
              pressColor: root.pressFill
              onClicked: root.drives.refresh()

              Face {
                anchors.centerIn: parent
                text: "Refresh"
                color: root.t.text
                font.pixelSize: Math.round(10 * t.fontScale)
                font.weight: Font.DemiBold
              }
            }
          }

          Face {
            visible: !root.driveEnabled
            width: parent.width
            wrapMode: Text.WordWrap
            text: "Drive activity is off. Showing current devices only."
            color: root.t.muted
            font.pixelSize: Math.round(10 * t.fontScale)
            font.weight: Font.Medium
          }

          Face {
            visible: root.drives.error !== ""
            width: parent.width
            wrapMode: Text.WordWrap
            text: root.drives.error
            color: root.errorColor
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.Medium
          }

          Face {
            visible: root.drives.actionError !== ""
            width: parent.width
            wrapMode: Text.WordWrap
            text: root.drives.actionError
            color: root.errorColor
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.Medium
          }

          Face {
            visible: root.drives.actionError !== "" && root.drives.actionPath !== ""
            width: parent.width
            elide: Text.ElideRight
            text: root.drives.actionPath
            color: root.t.muted
            font.pixelSize: Math.round(10 * t.fontScale)
            font.weight: Font.Medium
          }

          Face {
            visible: !root.drives.loaded && root.drives.error === "" && root.drives.devices.length === 0
            width: parent.width
            text: "Reading drives..."
            color: root.t.muted
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.Medium
          }

          Face {
            visible: root.drives.loaded && root.drives.devices.length === 0 && root.drives.error === ""
            width: parent.width
            text: "No removable drives"
            color: root.t.muted
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.Medium
          }

          Repeater {
            model: root.drives.devices.length

            Rectangle {
              id: driveCard
              property var drive: root.drives.devices[index]
              width: drivesSection.width
              height: driveBody.implicitHeight + 20
              radius: 12
              color: root.plateColor

              Column {
                id: driveBody
                x: 12
                y: 10
                width: parent.width - 24
                spacing: 4

                Item {
                  width: parent.width
                  height: 20

                  Face {
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    elide: Text.ElideRight
                    text: Drives.title(driveCard.drive)
                    color: root.t.text
                    font.pixelSize: Math.round(12 * t.fontScale)
                    font.weight: Font.DemiBold
                  }
                }

                Face {
                  width: parent.width
                  wrapMode: Text.WordWrap
                  text: root.driveDetail(driveCard.drive)
                  color: root.t.muted
                  font.pixelSize: Math.round(10 * t.fontScale)
                  font.weight: Font.Medium
                }

                Face {
                  visible: root.driveMounts(driveCard.drive) !== ""
                  width: parent.width
                  elide: Text.ElideRight
                  text: root.driveMounts(driveCard.drive)
                  color: root.t.muted
                  font.pixelSize: Math.round(10 * t.fontScale)
                  font.weight: Font.Medium
                }

                Face {
                  visible: root.drives.busyPath === driveCard.drive.path
                  width: parent.width
                  text: root.busyLabel(root.drives.busyAction)
                  color: root.t.muted
                  font.pixelSize: Math.round(10 * t.fontScale)
                  font.weight: Font.DemiBold
                }

                Row {
                  visible: root.drives.busyPath !== driveCard.drive.path
                  width: parent.width
                  height: 24
                  spacing: 4

                  DnButton {
                    theme: root.theme
                    visible: root.openPath(driveCard.drive) !== ""
                    width: 48
                    height: 24
                    radius: 12
                    enabled: root.drives.busyPath === ""
                    fillColor: root.t.hover
                    hoverColor: root.hoverFill
                    pressColor: root.pressFill
                    onClicked: root.openDrive(driveCard.drive)

                    Face {
                      anchors.centerIn: parent
                      text: "Open"
                      color: root.t.text
                      font.pixelSize: Math.round(10 * t.fontScale)
                      font.weight: Font.DemiBold
                    }
                  }

                  DnButton {
                    theme: root.theme
                    visible: root.mountAvailable(driveCard.drive)
                    width: 58
                    height: 24
                    radius: 12
                    enabled: root.drives.busyPath === ""
                    fillColor: root.t.hover
                    hoverColor: root.hoverFill
                    pressColor: root.pressFill
                    onClicked: root.drives.mountDrive(driveCard.drive)

                    Face {
                      anchors.centerIn: parent
                      text: "Mount"
                      color: root.t.text
                      font.pixelSize: Math.round(10 * t.fontScale)
                      font.weight: Font.DemiBold
                    }
                  }

                  DnButton {
                    theme: root.theme
                    visible: root.unmountAvailable(driveCard.drive)
                    width: 68
                    height: 24
                    radius: 12
                    enabled: root.drives.busyPath === ""
                    fillColor: root.t.hover
                    hoverColor: root.hoverFill
                    pressColor: root.pressFill
                    onClicked: root.drives.unmountDrive(driveCard.drive)

                    Face {
                      anchors.centerIn: parent
                      text: "Unmount"
                      color: root.t.text
                      font.pixelSize: Math.round(10 * t.fontScale)
                      font.weight: Font.DemiBold
                    }
                  }

                  DnButton {
                    theme: root.theme
                    visible: root.ejectAvailable(driveCard.drive)
                    width: 52
                    height: 24
                    radius: 12
                    enabled: root.drives.busyPath === ""
                    fillColor: root.t.hover
                    hoverColor: root.hoverFill
                    pressColor: root.pressFill
                    onClicked: root.drives.ejectDrive(driveCard.drive)

                    Face {
                      anchors.centerIn: parent
                      text: "Eject"
                      color: root.t.text
                      font.pixelSize: Math.round(10 * t.fontScale)
                      font.weight: Font.DemiBold
                    }
                  }
                }
              }
            }
          }
        }

        // ================= VPN =================
        Column {
          id: vpnSection
          width: parent.width
          spacing: 8
          visible: root.section === "vpn"

          Item {
            width: parent.width
            height: 26

            Face {
              anchors.left: parent.left
              anchors.verticalCenter: parent.verticalCenter
              text: "VPN"
              color: root.t.text
              font.pixelSize: Math.round(13 * t.fontScale)
              font.weight: Font.DemiBold
            }

            DnButton {
              theme: root.theme
              anchors.right: parent.right
              anchors.verticalCenter: parent.verticalCenter
              width: 64
              height: 24
              radius: 12
              enabled: root.vpn.active && root.vpn.busyProvider === ""
              fillColor: root.t.hover
              hoverColor: root.hoverFill
              pressColor: root.pressFill
              onClicked: root.vpn.refresh()

              Face {
                anchors.centerIn: parent
                text: "Refresh"
                color: root.t.text
                font.pixelSize: Math.round(10 * t.fontScale)
                font.weight: Font.DemiBold
              }
            }
          }

          Face {
            visible: !root.vpnEnabled
            width: parent.width
            wrapMode: Text.WordWrap
            text: "Automatic VPN checks are off. Use Refresh to read status once."
            color: root.t.muted
            font.pixelSize: Math.round(10 * t.fontScale)
            font.weight: Font.Medium
          }

          Face {
            visible: !root.vpn.loaded && !root.vpn.hasErrors && root.vpn.providers.length === 0 && root.vpn.actionError === ""
            width: parent.width
            text: "Reading VPN status..."
            color: root.t.muted
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.Medium
          }

          Face {
            visible: root.vpn.loaded && root.vpn.providers.length === 0 && !root.vpn.hasErrors && root.vpn.actionError === ""
            width: parent.width
            wrapMode: Text.WordWrap
            text: "No configured VPN providers"
            color: root.t.muted
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.Medium
          }

          Repeater {
            model: root.vpn.errors

            Rectangle {
              width: vpnSection.width
              height: errorBody.implicitHeight + 16
              radius: 10
              color: root.t.surface

              Face {
                id: errorBody
                x: 10
                y: 8
                width: parent.width - 20
                wrapMode: Text.WordWrap
                text: root.vpnErrorText(modelData)
                color: root.errorColor
                font.pixelSize: Math.round(11 * t.fontScale)
                font.weight: Font.Medium
              }
            }
          }

          Face {
            visible: root.vpn.actionError !== ""
            width: parent.width
            wrapMode: Text.WordWrap
            text: root.vpn.actionError
            color: root.errorColor
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.Medium
          }

          Repeater {
            model: root.vpn.providers

            Rectangle {
              id: vpnCard
              property var provider: modelData
              width: vpnSection.width
              height: vpnBody.implicitHeight + 20
              radius: 12
              color: root.plateColor

              Column {
                id: vpnBody
                x: 12
                y: 10
                width: parent.width - 24
                spacing: 4

                Item {
                  width: parent.width
                  height: 24

                  Column {
                    anchors.left: parent.left
                    anchors.right: actionSlot.left
                    anchors.rightMargin: 8
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 1

                    Face {
                      width: parent.width
                      elide: Text.ElideRight
                      text: vpnCard.provider.name
                      color: root.t.text
                      font.pixelSize: Math.round(12 * t.fontScale)
                      font.weight: Font.DemiBold
                    }
                    Face {
                      width: parent.width
                      elide: Text.ElideRight
                      text: Vpn.stateLabel(vpnCard.provider.state) || vpnCard.provider.state
                      color: root.t.muted
                      font.pixelSize: Math.round(10 * t.fontScale)
                      font.weight: Font.Medium
                    }
                  }

                  Item {
                    id: actionSlot
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    width: 82
                    height: 24

                    Face {
                      visible: root.vpn.busyProvider === vpnCard.provider.id
                      anchors.centerIn: parent
                      text: (root.vpn.busyAction === "disconnect" ? "Disconnecting..." : "Connecting...")
                      color: root.t.muted
                      font.pixelSize: Math.round(10 * t.fontScale)
                      font.weight: Font.DemiBold
                    }

                    DnButton {
                      theme: root.theme
                      visible: root.vpn.busyProvider !== vpnCard.provider.id && Vpn.canConnect(vpnCard.provider)
                      anchors.fill: parent
                      enabled: root.vpn.busyProvider === ""
                      fillColor: root.t.hover
                      hoverColor: root.hoverFill
                      pressColor: root.pressFill
                      onClicked: root.vpn.connect(vpnCard.provider.id)

                      Face {
                        anchors.centerIn: parent
                        text: "Connect"
                        color: root.t.text
                        font.pixelSize: Math.round(10 * t.fontScale)
                        font.weight: Font.DemiBold
                      }
                    }

                    DnButton {
                      theme: root.theme
                      visible: root.vpn.busyProvider !== vpnCard.provider.id && Vpn.canDisconnect(vpnCard.provider)
                      anchors.fill: parent
                      enabled: root.vpn.busyProvider === ""
                      fillColor: root.t.selected
                      hoverColor: root.hoverFill
                      pressColor: root.pressFill
                      onClicked: root.vpn.disconnect(vpnCard.provider.id)

                      Face {
                        anchors.centerIn: parent
                        text: "Disconnect"
                        color: root.t.text
                        font.pixelSize: Math.round(10 * t.fontScale)
                        font.weight: Font.DemiBold
                      }
                    }
                  }
                }

                Face {
                  visible: vpnCard.provider.server !== ""
                  width: parent.width
                  elide: Text.ElideRight
                  text: vpnCard.provider.server
                  color: root.t.muted
                  font.pixelSize: Math.round(10 * t.fontScale)
                  font.weight: Font.Medium
                }
              }
            }
          }
        }
      }
    }
  }

  // Camera page is created only while the camera section is live, so no
  // capture starts at page construction or after returning to another section.
  Loader {
    id: cameraLoader
    anchors.fill: parent
    active: root.live && root.section === "camera"
    visible: active
    source: active ? "MirrorPage.qml" : ""

    onLoaded: {
      if (!item) return
      item.island = Qt.binding(function() { return root.island })
      item.active = Qt.binding(function() { return root.live && root.section === "camera" })
      item.fullscreen = Qt.binding(function() { return root.fullscreen })
      item.closeRequested.connect(root.leaveCamera)
    }
  }

  // Reusable inline slider: drag events merge into the source's desired state,
  // release commits the final value, cancel reverts through source cancel, and
  // arrow keys step one unit. It draws only the value supplied by its source.
  component LevelSlider: Item {
    id: slider
    property var theme: null
    readonly property var t: theme ? theme.popups : defaultTheme.popups
    Theme { id: defaultTheme }
    property real value: 0
    property color fillColor: slider.t.accent
    property bool enabled: true
    property real inset: 8
    signal moved(real value)
    signal finished(real value)
    signal stepped(int direction)
    signal canceled()

    implicitHeight: 24
    activeFocusOnTab: true

    Rectangle {
      anchors.fill: parent
      anchors.margins: 1
      radius: 8
      color: "transparent"
      border.width: 2
      border.color: slider.t.focus
      visible: slider.enabled && slider.activeFocus
    }

    Rectangle {
      id: track
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.leftMargin: slider.inset
      anchors.rightMargin: slider.inset
      anchors.verticalCenter: parent.verticalCenter
      height: 6
      radius: 3
      color: slider.t.track

      Rectangle {
        width: Math.max(0, Math.min(1, slider.value)) * track.width
        height: parent.height
        radius: 3
        color: slider.fillColor
      }

      Rectangle {
        width: 14
        height: 18
        radius: 7
        color: slider.t.text
        y: (track.height - height) / 2
        x: Math.max(0, Math.min(track.width - width,
          Math.max(0, Math.min(1, slider.value)) * track.width - width / 2))
      }
    }

    MouseArea {
      id: area
      anchors.fill: parent
      enabled: slider.enabled
      hoverEnabled: true
      preventStealing: true
      cursorShape: slider.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor

      function fractionAt(mx) {
        var usable = Math.max(1, width - slider.inset * 2)
        var fraction = (mx - slider.inset) / usable
        return Math.max(0, Math.min(1, fraction))
      }

      onPressed: function(mouse) {
        slider.forceActiveFocus()
        slider.moved(fractionAt(mouse.x))
      }
      onPositionChanged: function(mouse) {
        if (pressed) slider.moved(fractionAt(mouse.x))
      }
      onReleased: function(mouse) {
        if (slider.enabled) slider.finished(fractionAt(mouse.x))
      }
      onCanceled: slider.canceled()
    }

    Keys.onPressed: function(event) {
      if (!slider.enabled) return
      if (event.key === Qt.Key_Left || event.key === Qt.Key_Down) {
        slider.stepped(-1)
        event.accepted = true
      } else if (event.key === Qt.Key_Right || event.key === Qt.Key_Up) {
        slider.stepped(1)
        event.accepted = true
      } else if (event.key === Qt.Key_Escape) {
        slider.canceled()
        event.accepted = true
      }
    }
  }
}

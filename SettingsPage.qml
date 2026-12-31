import QtQuick 6.11
import qs.Commons as Commons
import "SettingsGroups.js" as SettingsGroups

// Settings in the DynamicNotch visual language: compact rows on soft plates,
// green switches, and steppers for the open/close delays. It saves each edit
// through the root's saveSettings() into the plugin's shell.json entry.
Item {
  id: page
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property var island: null
  property string lastResult: ""
  property string selectedGroup: "activities"

  readonly property int openDelay: island && island.settings ? island.settings.openDelay : 300
  readonly property int closeDelay: island && island.settings ? island.settings.closeDelay : 100
  readonly property int animationScale: island && island.settings && island.settings.animationScale !== undefined
    ? Math.round(island.settings.animationScale) : 100
  readonly property bool needsEntry: (island && !island.entryExists) || page.lastResult === "noentry"
  readonly property bool hudWaiting: island && island.settings && island.settings.hud === true && !island.hudEffective

  signal contentHeightChanged()
  signal systemRequested()

  Theme { id: defaultTheme }

  function current(key) {
    return page.island && page.island.settings ? page.island.settings[key] === true : SettingsGroups.defaultFor(key)
  }
  function valueFor(key) {
    if (page.island && page.island.settings && page.island.settings[key] !== undefined)
      return page.island.settings[key]
    return SettingsGroups.choiceDefault(key)
  }
  function commit(edit) {
    if (!page.island) return
    page.lastResult = page.island.saveSettings(edit)
  }
  function flip(key) {
    var edit = {}
    edit[key] = !page.current(key)
    page.commit(edit)
  }
  function count() { return 0 }
  function heightFor() { return settingsColumn.implicitHeight }
  onSelectedGroupChanged: page.contentHeightChanged()

  onVisibleChanged: if (page.visible) flick.contentY = 0

  component ToggleRow: DnButton {
    id: row
    property string label: ""
    property bool checked: false
    signal toggled()
    height: 36
    radius: 10
    fillColor: row.t.hover
    hoverColor: row.t.hover
    pressColor: row.t.pressed
    onClicked: row.toggled()

    Face {
      anchors.left: parent.left
      anchors.leftMargin: 12
      anchors.right: track.left
      anchors.rightMargin: 8
      anchors.verticalCenter: parent.verticalCenter
      text: row.label
      color: row.t.text
      opacity: 0.92
      font.pixelSize: Math.round(12 * t.fontScale)
      font.weight: Font.Medium
      elide: Text.ElideRight
    }

    Rectangle {
      id: track
      anchors.right: parent.right
      anchors.rightMargin: 10
      anchors.verticalCenter: parent.verticalCenter
      width: 34; height: 20; radius: 10
      color: row.checked ? row.t.positive : row.t.track
      Behavior on color { ColorAnimation { duration: 120 } }

      Rectangle {
        width: 16; height: 16; radius: 8
        y: 2
        x: row.checked ? track.width - width - 2 : 2
        color: row.checked ? row.t.accentText : row.t.text
        Behavior on x { NumberAnimation { duration: 140; easing.type: Easing.OutCubic } }
      }
    }
  }

  component ChoiceRow: Rectangle {
    id: row
    property var theme: null
    readonly property var t: theme ? theme.popups : defaultTheme.popups
    Theme { id: defaultTheme }
    property string label: ""
    property var options: []
    property var value: undefined
    signal chosen(var next)
    height: 36
    radius: 10
    color: row.t.hover

    Face {
      anchors.left: parent.left
      anchors.leftMargin: 12
      anchors.right: choiceControls.left
      anchors.rightMargin: 8
      anchors.verticalCenter: parent.verticalCenter
      text: row.label
      color: row.t.text
      opacity: 0.92
      font.pixelSize: Math.round(12 * t.fontScale)
      font.weight: Font.Medium
      elide: Text.ElideRight
    }

    Row {
      id: choiceControls
      anchors.right: parent.right
      anchors.rightMargin: 6
      anchors.verticalCenter: parent.verticalCenter
      spacing: 4

      Repeater {
        model: row.options

        DnButton {
          id: choiceButton
          theme: row.theme
          required property var modelData
          readonly property bool active: row.value === modelData.value
          width: Math.max(48, choiceLabel.implicitWidth + 16)
          height: 26
          radius: 13
          fillColor: choiceButton.active ? row.t.selected : "transparent"
          hoverColor: row.t.hover
          pressColor: row.t.pressed
          onClicked: row.chosen(modelData.value)
          Face {
            id: choiceLabel
            anchors.centerIn: parent
            text: choiceButton.modelData.label
            color: choiceButton.active ? row.t.text : row.t.muted
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: choiceButton.active ? Font.DemiBold : Font.Medium
          }
        }
      }
    }
  }

  component DelayStepper: Item {
    id: stepper
    property var theme: null
    readonly property var t: theme ? theme.popups : defaultTheme.popups
    Theme { id: defaultTheme }
    property string label: ""
    property string unit: "ms"
    property int value: 0
    property int from: 0
    property int to: 1000
    property int step: 10
    signal changed(int next)

    Face {
      anchors.left: parent.left
      anchors.leftMargin: 12
      anchors.right: controls.left
      anchors.rightMargin: 6
      anchors.verticalCenter: parent.verticalCenter
      text: stepper.label
      color: stepper.t.muted
      font.pixelSize: Math.round(12 * t.fontScale)
      font.weight: Font.Medium
      elide: Text.ElideRight
    }

    Row {
      id: controls
      anchors.right: parent.right
      anchors.rightMargin: 8
      anchors.verticalCenter: parent.verticalCenter
      spacing: 4

      DnButton {
          theme: stepper.theme
        width: 24; height: 24; radius: 7
        enabled: stepper.value > stepper.from
        fillColor: stepper.t.hover
        hoverColor: stepper.t.selected
        pressColor: stepper.t.selected
        onClicked: stepper.changed(Math.max(stepper.from, stepper.value - stepper.step))
        Face {
          anchors.centerIn: parent
          text: "\u2212"
          color: stepper.t.text
          font.pixelSize: Math.round(15 * t.fontScale)
          font.weight: Font.Medium
        }
      }

      Face {
        width: 58
        height: parent.height
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
        text: stepper.value + " " + stepper.unit
        color: stepper.t.text
        font.pixelSize: Math.round(12 * t.fontScale)
        font.weight: Font.DemiBold
        font.features: { "tnum": 1 }
      }

      DnButton {
          theme: stepper.theme
        width: 24; height: 24; radius: 7
        enabled: stepper.value < stepper.to
        fillColor: stepper.t.hover
        hoverColor: stepper.t.selected
        pressColor: stepper.t.selected
        onClicked: stepper.changed(Math.min(stepper.to, stepper.value + stepper.step))
        Face {
          anchors.centerIn: parent
          text: "+"
          color: stepper.t.text
          font.pixelSize: Math.round(14 * t.fontScale)
          font.weight: Font.Medium
        }
      }
    }
  }

  Flickable {
    id: flick
    anchors.fill: parent
    clip: true
    contentWidth: width
    contentHeight: settingsColumn.implicitHeight
    boundsBehavior: Flickable.StopAtBounds
    flickableDirection: Flickable.VerticalFlick

    WheelHandler {
      acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
      onWheel: function(event) {
        var max = Math.max(0, flick.contentHeight - flick.height)
        var delta = event.pixelDelta.y !== 0 ? event.pixelDelta.y : event.angleDelta.y / 2
        flick.contentY = Math.max(0, Math.min(max, flick.contentY - delta))
      }
    }

    Column {
      id: settingsColumn
      width: flick.width
      spacing: 14

      Row {
        id: groupTabs
        width: parent.width
        spacing: 4
        Repeater {
          model: SettingsGroups.GROUPS
          DnButton {
            theme: page.theme
            required property var modelData
            readonly property bool active: page.selectedGroup === modelData.id
            width: Math.max(56, groupLabel.implicitWidth + 16)
            height: 28
            radius: 14
            fillColor: active ? page.t.selected : "transparent"
            hoverColor: page.t.hover
            pressColor: page.t.selected
            onClicked: page.selectedGroup = modelData.id
            Face {
              id: groupLabel
              anchors.centerIn: parent
              text: modelData.title
              color: parent.active ? page.t.text : page.t.muted
              font.pixelSize: Math.round(11 * t.fontScale)
              font.weight: parent.active ? Font.DemiBold : Font.Medium
            }
          }
        }
      }

      Repeater {
        model: SettingsGroups.GROUPS

        Column {
          id: group
          required property var modelData
          readonly property string groupId: modelData.id
          readonly property string groupTitle: modelData.title
          readonly property var toggles: modelData.toggles
          readonly property var choices: modelData.choices || []
          visible: page.selectedGroup === group.groupId
          width: settingsColumn.width
          spacing: 8

          Face {
            text: group.groupTitle
            color: page.t.muted
            font.pixelSize: Math.round(11 * t.fontScale)
            font.weight: Font.DemiBold
          }

          Grid {
            id: togglesGrid
            width: parent.width
            columns: 2
            columnSpacing: 8
            rowSpacing: 8

            Repeater {
              model: group.toggles

              ToggleRow {
                theme: page.theme
                required property var modelData
                width: (togglesGrid.width - togglesGrid.columnSpacing) / 2
                label: modelData.label
                checked: page.current(modelData.key)
                onToggled: page.flip(modelData.key)
              }
            }

          }

          DnButton {
            id: systemControlsButton
            theme: page.theme
            visible: group.groupId === "system"
            width: parent.width
            height: visible ? 38 : 0
            radius: 10
            fillColor: page.t.hover
            hoverColor: page.t.hover
            pressColor: page.t.pressed
            onClicked: page.systemRequested()

            Face {
              anchors.left: parent.left
              anchors.leftMargin: 12
              anchors.verticalCenter: parent.verticalCenter
              text: "System Controls"
              color: page.t.text
              font.pixelSize: Math.round(12 * t.fontScale)
              font.weight: Font.Medium
            }
            Face {
              anchors.right: parent.right
              anchors.rightMargin: 12
              anchors.verticalCenter: parent.verticalCenter
              text: "Open"
              color: page.t.muted
              font.pixelSize: Math.round(11 * t.fontScale)
              font.weight: Font.Medium
            }
          }

          Repeater {
            model: group.choices

            ChoiceRow {
              theme: page.theme
              required property var modelData
              width: parent.width
              label: modelData.label
              options: modelData.options
              value: page.valueFor(modelData.key)
              onChosen: function(next) {
                var edit = {}
                edit[modelData.key] = next
                page.commit(edit)
              }
            }
          }

          Rectangle {
            visible: group.groupId === "appearance"
            width: parent.width
            height: visible ? 96 : 0
            radius: 10
            color: page.t.hover

            Column {
              anchors.fill: parent
              spacing: 4

              Row {
                width: parent.width
                height: 46
                spacing: 8

                DelayStepper {
                  theme: page.theme
                  width: (parent.width - parent.spacing) / 2
                  height: parent.height
                  label: "Open delay"
                  from: 0; to: 600; step: 10
                  value: page.openDelay
                  onChanged: function(next) { page.commit({ openDelay: next }) }
                }
                DelayStepper {
                  theme: page.theme
                  width: (parent.width - parent.spacing) / 2
                  height: parent.height
                  label: "Close delay"
                  from: 50; to: 1500; step: 50
                  value: page.closeDelay
                  onChanged: function(next) { page.commit({ closeDelay: next }) }
                }
              }

              Row {
                width: parent.width
                height: 46
                spacing: 8

                DelayStepper {
                  theme: page.theme
                  width: (parent.width - parent.spacing) / 2
                  height: parent.height
                  label: "Animation scale"
                  unit: "%"
                  from: 0; to: 200; step: 10
                  value: page.animationScale
                  onChanged: function(next) { page.commit({ animationScale: next }) }
                }
              }
            }
          }
        }
      }

      Face {
        visible: page.hudWaiting
        width: page.width
        wrapMode: Text.WordWrap
        maximumLineCount: 3
        text: "Volume shows here once Omarchy's OSD is off (omarchy-plugin-disable omarchy.osd)."
        color: page.t.muted
        font.pixelSize: Math.round(11 * t.fontScale)
      }

      Face {
        visible: page.needsEntry
        width: page.width
        wrapMode: Text.WordWrap
        maximumLineCount: 3
        text: "Enable the Island plugin first: there is no settings entry to save to yet."
        color: page.t.muted
        font.pixelSize: Math.round(11 * t.fontScale)
      }
    }
  }

  Rectangle {
    anchors.bottom: parent.bottom
    width: parent.width
    height: 20
    visible: !flick.atYEnd
    enabled: false
    gradient: Gradient {
      GradientStop { position: 0; color: "transparent" }
      GradientStop { position: 1; color: page.t.surface }
    }
  }
}

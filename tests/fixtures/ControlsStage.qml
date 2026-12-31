import QtQuick 6.11
import "../.." as Repo

// Offscreen controls composition for focus-ring, empty-state, and EqBars
// token checks. The wallpaper color is a fixture sentinel, not product color.
Item {
    id: root
    clip: true
    property var theme: null

    Rectangle {
        anchors.fill: parent
        color: "#3b6ea5"
    }

    Repo.DnButton {
        objectName: "testButton"
        x: 20
        y: 40
        width: 120
        height: 36
        radius: 10
        theme: root.theme
        fillColor: root.theme ? root.theme.popups.surface : "#ff00ff"
    }

    Rectangle {
        objectName: "emptyPanel"
        x: 200
        y: 30
        width: 260
        height: 140
        radius: 12
        color: root.theme ? root.theme.popups.surface : "#ff00ff"

        Repo.EmptyState {
            anchors.fill: parent
            theme: root.theme
            icon: "messages"
            title: "No messages"
            hint: "Nothing to show"
        }
    }

    Rectangle {
        objectName: "eqPanel"
        x: 200
        y: 190
        width: 90
        height: 44
        radius: 10
        color: root.theme ? root.theme.popups.surface : "#ff00ff"

        Repo.EqBars {
            objectName: "testEq"
            x: 20
            y: 12
            barWidth: 4
            barHeight: 20
            gap: 2
            playing: false
            theme: root.theme
            tint: root.theme ? root.theme.bar.accent : "#ff00ff"
        }
    }
}

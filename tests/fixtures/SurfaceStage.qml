import QtQuick 6.11
import QtQuick.Shapes 6.11
import "../.." as Repo
import "../../Shape.js" as Outline

// Offscreen composition mirror of IslandWindow's surface shape and slots.
// WindowRender derives the bridge descriptor through production Presentation.js
// and feeds bridgeW/bridgeH here instead of recomputing cutout visibility.
// Colors fall back to a sentinel if a test forgets to provide a built theme.
Item {
    id: root
    clip: true

    property var theme: null
    property string surfaceRole: "bar"
    readonly property var surfacePalette: {
        if (!root.theme)
            return null
        if (root.surfaceRole === "notifications")
            return root.theme.notifications
        if (root.surfaceRole === "popups")
            return root.theme.popups
        return root.theme.bar
    }

    property string mode: "pill"
    property int bodyW: 200
    property int bodyH: 26
    property real topR: 0
    property real bottomR: 13
    property real shoulder: 0
    property bool useDrop: false
    property real bandHeight: 26
    property real dropW: 200
    property bool hasCutout: false
    property int cameraW: 0
    property real bridgeW: 0
    property real bridgeH: 0
    property real bridgeRadius: 0
    readonly property string outline: root.useDrop
        ? Outline.svg(Outline.drop(root.bodyW, root.bodyH, root.topR, root.bottomR,
                                   root.shoulder, root.bandHeight, root.dropW).fill)
        : Outline.svg(Outline.build(root.bodyW, root.bodyH, root.topR, root.bottomR,
                                    root.shoulder).fill)

    property int pillW: 200
    property int pillH: 26
    property int pillBand: 26
    property int pillEar: 20
    property int pillText: 20
    property int pillDot: 0
    property var pillActivity: null
    property bool pillMic: false
    property bool pillCam: false

    property int alertW: 300
    property int alertH: 32
    property int alertY: 0
    property var alertModel: null

    property int cardW: 720
    property int cardH: 224
    property int cardBand: 32
    property int cardCameraW: 160
    property int cardMaxH: 420
    property int cardMaxRows: 0
    property real cardCornerTop: 24
    property real cardCornerBottom: 32
    property string cardPage: "music"
    property string cardSurface: "home"
    property var cardChips: ["music", "settings"]
    property bool cardActive: true
    property var islandRef: null
    property var mediaActivity: null

    readonly property alias pillItem: pillObject
    readonly property alias alertItem: alertObject
    readonly property alias cardLoader: cardLoader

    Rectangle {
        anchors.fill: parent
        color: "#3b6ea5"
    }

    Item {
        id: body
        x: Math.round((root.width - root.bodyW) / 2)
        y: 0
        width: root.bodyW
        height: root.bodyH
        clip: true

        Shape {
            anchors.fill: parent
            preferredRendererType: Shape.CurveRenderer
            ShapePath {
                strokeWidth: 0
                fillColor: root.surfacePalette ? root.surfacePalette.surface : "#ff00ff"
                PathSvg { path: root.outline }
            }
        }

        Shape {
            id: bridge
            visible: root.bridgeW > 0 && root.bridgeH > 0
            x: Math.round((root.bodyW - width) / 2)
            y: 0
            width: root.bridgeW
            height: root.bridgeH
            preferredRendererType: Shape.CurveRenderer
            ShapePath {
                strokeWidth: 0
                fillColor: root.theme ? root.theme.notch.surface : "#000000"
                PathSvg {
                    path: root.bridgeW > 0 && root.bridgeH > 0
                        ? Outline.svg(Outline.bridge(root.bridgeW, root.bridgeH, root.bridgeRadius).fill)
                        : ""
                }
            }
        }

        Repo.Pill {
            id: pillObject
            visible: root.mode === "pill" || root.mode === "hud"
            x: Math.round((root.bodyW - width) / 2)
            y: 0
            width: root.pillW
            height: root.pillH
            theme: root.theme
            bandHeight: root.pillBand
            earWidth: root.pillEar
            textWidth: root.pillText
            dotSlot: root.pillDot
            cameraWidth: root.cameraW
            hasCutout: root.hasCutout
            topActivity: root.pillActivity
            micInUse: root.pillMic
            cameraInUse: root.pillCam
        }

        Repo.AlertView {
            id: alertObject
            visible: root.mode === "alert"
            x: Math.round((root.bodyW - width) / 2)
            y: root.alertY
            width: root.alertW
            height: root.alertH
            theme: root.theme
            alert: root.alertModel
        }

        Loader {
            id: cardLoader
            active: root.mode === "card"
            visible: root.mode === "card"
            x: Math.round((root.bodyW - root.cardW) / 2)
            y: 0
            width: root.cardW
            height: root.cardH
            sourceComponent: Component {
                Repo.Card {
                    id: cardItem
                    width: root.cardW
                    height: root.cardH
                    theme: root.theme
                    band: root.cardBand
                    cameraWidth: root.cardCameraW
                    cornerTop: root.cardCornerTop
                    cornerBottom: root.cardCornerBottom
                    maxHeight: root.cardMaxH
                    maxRows: root.cardMaxRows
                    page: root.cardPage
                    surface: root.cardSurface
                    chips: root.cardChips
                    island: root.islandRef
                    cardActive: root.cardActive
                    mediaActivity: root.mediaActivity
                    tint: root.theme ? root.theme.popups.accent : "#ff00ff"
                }
            }
        }
    }
}

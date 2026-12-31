import QtQuick
import qs.Commons as Commons

// Live semantic token facade bound to Omarchy's Commons.Color. A window
// instantiates this once; replacing theme colors rebuilds tokens without
// touching surface or motion state.
QtObject {
    id: root

    readonly property var _source: ({
        base: {
            background: String(Commons.Color.background),
            foreground: String(Commons.Color.foreground),
            accent: String(Commons.Color.accent),
            urgent: String(Commons.Color.urgent),
            warning: String(Commons.Color.warning),
            muted: String(Commons.Color.muted)
        },
        bar: {
            background: String(Commons.Color.bar.background),
            text: String(Commons.Color.bar.text),
            accent: String(Commons.Color.accent)
        },
        notifications: {
            background: String(Commons.Color.notifications.background),
            text: String(Commons.Color.notifications.text),
            border: String(Commons.Color.notifications.border),
            countdown: String(Commons.Color.notifications.countdown),
            accent: String(Commons.Color.accent)
        },
        popups: {
            background: String(Commons.Color.popups.background),
            text: String(Commons.Color.popups.text),
            border: String(Commons.Color.popups.border),
            accent: String(Commons.Color.accent)
        },
        font: {
            baseSize: Number(Commons.Style.font.baseSize),
            family: String(Commons.Style.font.family)
        }
    })
    property Theme facade: Theme { source: root._source }
    readonly property var bar: facade.bar
    readonly property var notifications: facade.notifications
    readonly property var popups: facade.popups
    readonly property var notch: facade.notch

    function tint(colors, fallback) { return facade.tint(colors, fallback) }
}

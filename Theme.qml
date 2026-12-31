import QtQuick
import "Theme.js" as ThemeEngine

// Live semantic token facade. The owner passes raw Omarchy Commons.Color roles;
// replacing source rebuilds all palettes without touching surface state.
QtObject {
    id: root

    property var source: null

    readonly property var _built: ThemeEngine.build(source || ThemeEngine.defaultSource())
    readonly property var bar: _built.bar
    readonly property var notifications: _built.notifications
    readonly property var popups: _built.popups
    readonly property var notch: _built.notch

    function tint(colors, fallback) {
        return ThemeEngine.pickTint(colors, popups.surface,
            fallback || popups.accent, ThemeEngine.NON_TEXT_FLOOR)
    }
}

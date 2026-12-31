import QtQuick 6.11
import Quickshell.Widgets
import qs.Commons as Commons
import "Glyphs.js" as Glyphs

// Rounded album art: the picture once it has loaded, the music glyph on a
// faint plate while it loads, when there is no art, or when loading fails.
// `source` is already filtered by Media.artUrl(). Every instance asks for the
// same decoded size, so the pill's thumbnail and Home's large art share one
// cached image (and one download) in Qt's in-memory pixmap cache. 256 px keeps
// the 112 px Home art sharp at 2x scale.
ClippingRectangle {
  id: art
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups
  Theme { id: defaultTheme }

  property string source: ""
  property color ink: art.t.text
  property int glyphSize: Commons.Style.font.body

  readonly property bool ready: image.status === Image.Ready

  color: Qt.alpha(art.ink, 0.12)

  Image {
    id: image
    anchors.fill: parent
    source: art.source
    asynchronous: true
    cache: true
    fillMode: Image.PreserveAspectCrop
    sourceSize.width: 256
    sourceSize.height: 256
    opacity: art.ready ? 1 : 0
    Behavior on opacity { NumberAnimation { duration: Commons.Style.duration(160) } }
  }

  Icon {
    theme: art.theme
    visible: !art.ready
    glyph: Glyphs.GLYPHS.music
    color: art.ink
    opacity: 0.8
    size: art.glyphSize
    anchors.centerIn: parent
  }
}

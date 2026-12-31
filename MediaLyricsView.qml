import QtQuick 6.11

// Self-contained lyrics pane for the Island card. QtQuick only: no network or
// helper process here. MediaSource.qml owns the opt-in lookup and passes its
// Media.lyricsView() state through `view`.
//
// Public API:
//   property bool lyricsEnabled  opt-in preference; false renders nothing
//   property var view          Media.lyricsView() shape
//                              ({ state, lines, activeIndex, activeText,
//                                 message, error, synced })
//   readonly lyricsState, lines, activeIndex, activeText, message, error, synced,
//            staticText
//
// States: off, empty, loading, synced, static, no-match, unavailable.
// Unavailable and no-match are explicit messages, never placeholder lyrics.
// Synced view highlights the active line plus one context line; unsynced
// lyrics are shown as fixed plain text. All text uses Text.PlainText.
Item {
  id: lyrics
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups

  property bool lyricsEnabled: false
  property var view: null
  property color textColor: lyrics.t.text
  property color mutedColor: lyrics.t.muted
  property color accentColor: lyrics.t.accent
  property string fontFamily: ""

  readonly property string lyricsState: {
    if (!lyrics.lyricsEnabled) return "off"
    var v = lyrics.view
    if (!v || typeof v !== "object" || !v.state) return "off"
    return String(v.state)
  }
  readonly property var lines: lyrics.linesFrom(lyrics.view)
  readonly property int activeIndex: {
    var v = lyrics.view
    if (!v || v.activeIndex === undefined || v.activeIndex === null) return -1
    var i = Math.floor(Number(v.activeIndex))
    return isFinite(i) ? i : -1
  }
  readonly property string error: {
    var v = lyrics.view
    return v && v.error ? String(v.error) : ""
  }
  readonly property bool synced: lyrics.lyricsState === "synced"
  readonly property string activeText: {
    if (lyrics.activeIndex >= 0 && lyrics.activeIndex < lyrics.lines.length) {
      return lyrics.lineText(lyrics.lines[lyrics.activeIndex])
    }
    var v = lyrics.view
    return v && v.activeText ? String(v.activeText) : ""
  }
  readonly property string message: {
    var v = lyrics.view
    if (v && v.message) return String(v.message)
    if (lyrics.lyricsState === "loading") return "Loading lyrics"
    if (lyrics.lyricsState === "no-match") return "No lyrics found"
    if (lyrics.lyricsState === "unavailable") return "Lyrics unavailable (" + (lyrics.error || "unavailable") + ")"
    return ""
  }
  readonly property string staticText: {
    let out = []
    for (let i = 0; i < lyrics.lines.length; i++) {
      let t = lyrics.lineText(lyrics.lines[i])
      if (t !== "") out.push(t)
    }
    return out.join("\n")
  }
  readonly property string previousLineText: lyrics.activeIndex > 0 ? lyrics.lineText(lyrics.lines[lyrics.activeIndex - 1]) : ""
  readonly property string nextLineText: lyrics.activeIndex >= 0 && lyrics.activeIndex + 1 < lyrics.lines.length
    ? lyrics.lineText(lyrics.lines[lyrics.activeIndex + 1]) : ""
  readonly property string upcomingLineText: lyrics.activeIndex < 0 && lyrics.lines.length > 0
    ? lyrics.lineText(lyrics.lines[0]) : ""
  readonly property string resolvedFont: lyrics.fontFamily

  Theme { id: defaultTheme }

  implicitWidth: 304
  implicitHeight: 48
  clip: true
  visible: lyrics.lyricsEnabled && lyrics.lyricsState !== "off" && lyrics.lyricsState !== "empty"

  function lineText(line) {
    if (line === null || line === undefined) return ""
    if (typeof line === "object") return line.text !== undefined && line.text !== null ? String(line.text) : ""
    return String(line)
  }

  function linesFrom(v) {
    if (!v || !v.lines) return []
    var l = v.lines
    if (Array.isArray(l)) return l
    if (typeof l.length !== "number") return []
    var out = []
    for (var i = 0; i < l.length; i++) out.push(l[i])
    return out
  }

  // ---- synced: active line plus previous/next context ----
  Column {
    id: syncedColumn
    objectName: "syncedLyrics"
    visible: lyrics.lyricsState === "synced"
    anchors.centerIn: parent
    width: parent.width
    spacing: 1

    Text {
      objectName: "previousLyricLine"
      visible: lyrics.previousLineText !== ""
      width: syncedColumn.width
      text: lyrics.previousLineText
      textFormat: Text.PlainText
      elide: Text.ElideRight
      maximumLineCount: 1
      color: lyrics.mutedColor
      font.family: lyrics.resolvedFont
      font.pixelSize: Math.round(11 * t.fontScale)
      horizontalAlignment: Text.AlignHCenter
    }
    Text {
      objectName: "upcomingLyricLine"
      visible: lyrics.activeIndex < 0 && lyrics.upcomingLineText !== ""
      width: syncedColumn.width
      text: lyrics.upcomingLineText
      textFormat: Text.PlainText
      elide: Text.ElideRight
      maximumLineCount: 1
      color: lyrics.mutedColor
      font.family: lyrics.resolvedFont
      font.pixelSize: Math.round(12 * t.fontScale)
      horizontalAlignment: Text.AlignHCenter
    }
    Text {
      objectName: "activeLyricLine"
      visible: lyrics.activeIndex >= 0 && lyrics.activeText !== ""
      width: syncedColumn.width
      text: lyrics.activeText
      textFormat: Text.PlainText
      elide: Text.ElideRight
      maximumLineCount: 1
      color: lyrics.accentColor
      font.family: lyrics.resolvedFont
      font.pixelSize: Math.round(14 * t.fontScale)
      font.weight: Font.DemiBold
      horizontalAlignment: Text.AlignHCenter
    }
    Text {
      objectName: "nextLyricLine"
      visible: lyrics.nextLineText !== ""
      width: syncedColumn.width
      text: lyrics.nextLineText
      textFormat: Text.PlainText
      elide: Text.ElideRight
      maximumLineCount: 1
      color: lyrics.mutedColor
      font.family: lyrics.resolvedFont
      font.pixelSize: Math.round(11 * t.fontScale)
      horizontalAlignment: Text.AlignHCenter
    }
  }

  // ---- unsynced/static: fixed full view (scrollable when taller) ----
  Flickable {
    id: staticLyrics
    objectName: "staticLyrics"
    visible: lyrics.lyricsState === "static"
    anchors.fill: parent
    clip: true
    contentWidth: width
    contentHeight: staticTextItem.implicitHeight
    boundsBehavior: Flickable.StopAtBounds
    Text {
      id: staticTextItem
      objectName: "staticLyricsText"
      width: staticLyrics.width
      text: lyrics.staticText
      textFormat: Text.PlainText
      wrapMode: Text.WordWrap
      color: lyrics.textColor
      opacity: 0.88
      font.family: lyrics.resolvedFont
      font.pixelSize: Math.round(10 * t.fontScale)
      lineHeight: 1.1
      horizontalAlignment: Text.AlignHCenter
    }
  }

  // ---- explicit loading / no-match / unavailable message ----
  Text {
    id: messageText
    objectName: "lyricsMessage"
    visible: lyrics.lyricsState === "loading" || lyrics.lyricsState === "no-match" || lyrics.lyricsState === "unavailable"
    anchors.centerIn: parent
    width: parent.width
    text: lyrics.message
    textFormat: Text.PlainText
    wrapMode: Text.WordWrap
    color: lyrics.mutedColor
    font.family: lyrics.resolvedFont
    font.pixelSize: Math.round(11 * t.fontScale)
    horizontalAlignment: Text.AlignHCenter
  }
}

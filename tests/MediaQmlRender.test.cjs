'use strict'

// Headless render proof for MediaControls.qml and MediaLyricsView.qml.
// Generates a QtTest TestCase in a temp dir and runs qmltestrunner with the
// offscreen platform and software renderer. No Quickshell, no network, no live
// shell: the two components are QtQuick-only.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')

const repoRoot = path.resolve(__dirname, '..')
const qmlTestRunner = '/usr/lib/qt6/bin/qmltestrunner'
const SKIP_REASON = !fs.existsSync(qmlTestRunner) ? 'qmltestrunner is not installed' : ''

const harness = `import QtQuick
import QtTest

TestCase {
  id: testCase
  name: "MediaHeadless"
  visible: true
  when: windowShown
  width: 640
  height: 480

  readonly property string repoUrl: __REPO_URL__
  readonly property string shotsDir: __SHOTS_DIR__

  Rectangle {
    anchors.fill: parent
    color: "#101014"
    z: -1
  }

  function shot(item, name) {
    let image = grabImage(item)
    compare(image.width > 0, true, "empty grab for " + name)
    image.save(testCase.shotsDir + "/" + name)
  }

  function capablePlayer(overrides) {
    let p = {
      id: "media", active: true, priority: 65, text: "Track", glyph: "", card: "Track",
      artist: "Artist", subtitle: "Artist", identity: "Player", desktopEntry: "", art: "",
      playing: true, position: 30, length: 200,
      canControl: true, canSeek: true, canGoPrevious: true, canTogglePlaying: true, canGoNext: true,
      positionSupported: true,
      shuffle: false, canShuffle: true, shuffleSupported: true,
      loopState: "none", loopLabel: "Off", canLoop: true, loopSupported: true,
      rate: 1, rateLabel: "1×", minRate: 0.5, maxRate: 2, canRate: true,
      dbusName: "org.example.Player"
    }
    if (overrides) for (let k in overrides) p[k] = overrides[k]
    return p
  }

  function makeControls(activity, height) {
    let comp = Qt.createComponent(testCase.repoUrl + "/MediaControls.qml")
    compare(comp.status, Component.Ready)
    let item = createTemporaryObject(comp, testCase, {
      activity: activity, width: 304, height: height || 52
    })
    verify(item !== null)
    return item
  }

  function makeLyrics(view, enabled, height) {
    let comp = Qt.createComponent(testCase.repoUrl + "/MediaLyricsView.qml")
    compare(comp.status, Component.Ready)
    let item = createTemporaryObject(comp, testCase, {
      lyricsEnabled: enabled === true, view: view, width: 304, height: height || 48
    })
    verify(item !== null)
    return item
  }

  function test_capableControls() {
    let item = makeControls(capablePlayer({ shuffle: true, loopState: "playlist" }), 52)
    wait(30)
    compare(item.hasMedia, true)
    compare(item.visible, true)
    compare(item.canShuffle, true)
    compare(item.canLoop, true)
    compare(item.canRate, true)
    compare(item.canSeek, true)

    for (let name of ["shuffleButton", "previousButton", "toggleButton", "nextButton", "loopButton", "rateButton"]) {
      let b = findChild(item, name)
      verify(b !== null, "missing " + name)
      compare(b.visible, true, name + " should be visible")
      compare(b.enabled, true, name + " should be enabled")
    }
    compare(findChild(item, "loopLabel").text, "Repeat: Playlist")
    compare(findChild(item, "rateLabel").text, "1×")
    compare(findChild(item, "elapsedLabel").text, "0:30")
    compare(findChild(item, "totalLabel").text, "3:20")
    compare(findChild(item, "progressRow").visible, true)
    compare(findChild(item, "seekBar").enabled, true)
    compare(findChild(item, "favoriteButton"), null)

    shot(item, "controls-capable.png")

    item.activity = capablePlayer({ shuffle: true, loopState: "track", rate: 1.5 })
    wait(20)
    compare(findChild(item, "loopLabel").text, "Repeat: Track")
    compare(findChild(item, "rateLabel").text, "1.5×")
  }

  function test_incapableHidesControls() {
    let item = makeControls(capablePlayer({
      canShuffle: false, shuffleSupported: false,
      canLoop: false, loopSupported: false,
      canRate: false, minRate: 1, maxRate: 1, rate: 1,
      canGoPrevious: false, canGoNext: false, canTogglePlaying: false,
      canSeek: false, positionSupported: false, length: 0
    }), 32)
    wait(20)
    compare(item.visible, true)
    for (let name of ["shuffleButton", "previousButton", "toggleButton", "nextButton", "loopButton", "rateButton"]) {
      let b = findChild(item, name)
      verify(b !== null, "missing " + name)
      compare(b.visible, false, name + " should be hidden")
      compare(b.enabled, false, name + " should be disabled")
    }
    compare(findChild(item, "progressRow").visible, false)
    compare(findChild(item, "seekBar").enabled, false)
    compare(findChild(item, "favoriteButton"), null)
    shot(item, "controls-incapable.png")
  }

  function test_noMediaHidesWholeControl() {
    let item = makeControls(capablePlayer({ active: false }), 32)
    wait(10)
    compare(item.hasMedia, false)
    compare(item.visible, false)
    let empty = makeControls(null, 32)
    wait(10)
    compare(empty.hasMedia, false)
    compare(empty.visible, false)
  }

  function test_controlSignals() {
    let item = makeControls(capablePlayer(), 52)
    wait(20)
    let got = []
    item.shuffleRequested.connect(function() { got.push("shuffle") })
    item.loopRequested.connect(function() { got.push("loop") })
    item.rateRequested.connect(function() { got.push("rate") })
    item.previousRequested.connect(function() { got.push("previous") })
    item.toggleRequested.connect(function() { got.push("toggle") })
    item.nextRequested.connect(function() { got.push("next") })
    for (let pair of [
      ["shuffleButton", "shuffle"], ["loopButton", "loop"], ["rateButton", "rate"],
      ["previousButton", "previous"], ["toggleButton", "toggle"], ["nextButton", "next"]
    ]) {
      findChild(item, pair[0]).clicked()
      compare(got[got.length - 1], pair[1])
    }
    compare(got.length, 6)
  }

  function test_seekReleaseAndDisabledSeek() {
    let item = makeControls(capablePlayer(), 52)
    wait(30)
    let seekBar = findChild(item, "seekBar")
    verify(seekBar !== null)
    verify(seekBar.width > 0)
    let got = []
    item.seekRequested.connect(function(seconds) { got.push(seconds) })

    item.seekAt(seekBar.width * 0.25, seekBar.width, false)
    compare(item.scrub >= 0.24 && item.scrub <= 0.26, true)
    compare(got.length, 0)

    item.seekAt(seekBar.width * 0.5, seekBar.width, true)
    compare(got.length, 1)
    compare(got[0], 100)
    compare(item.scrub, -1)

    item.activity = capablePlayer({ canSeek: false })
    wait(10)
    compare(findChild(item, "seekBar").enabled, false)
    item.seekAt(seekBar.width * 0.5, seekBar.width, true)
    compare(got.length, 1)
  }

  function test_lyricsSyncedActiveLine() {
    let lines = [
      { timeMs: 0, text: "One" },
      { timeMs: 5000, text: "Two" },
      { timeMs: 10000, text: "Three" }
    ]
    let item = makeLyrics({
      state: "synced", synced: true, lines: lines, activeIndex: 1, activeText: "Two",
      message: "", error: ""
    }, true)
    wait(30)
    compare(item.visible, true)
    compare(item.lyricsState, "synced")
    compare(item.synced, true)
    let active = findChild(item, "activeLyricLine")
    let prev = findChild(item, "previousLyricLine")
    let next = findChild(item, "nextLyricLine")
    verify(active !== null && prev !== null && next !== null)
    compare(active.visible, true)
    compare(active.text, "Two")
    compare(active.textFormat, Text.PlainText)
    compare(prev.visible, true)
    compare(prev.text, "One")
    compare(next.visible, true)
    compare(next.text, "Three")
    compare(findChild(item, "staticLyrics").visible, false)
    compare(findChild(item, "lyricsMessage").visible, false)

    shot(item, "lyrics-synced.png")

    item.view = {
      state: "synced", synced: true, lines: lines, activeIndex: 2, activeText: "Three",
      message: "", error: ""
    }
    wait(20)
    compare(active.text, "Three")
    compare(prev.text, "Two")
    compare(next.visible, false)
  }

  function test_lyricsStaticPlainText() {
    let item = makeLyrics({
      state: "static", synced: false,
      lines: [{ timeMs: 0, text: "First line" }, { timeMs: 0, text: "<b>Second</b> &amp; plain" }],
      activeIndex: -1, activeText: "", message: "", error: ""
    }, true)
    wait(30)
    compare(item.visible, true)
    compare(item.lyricsState, "static")
    compare(item.synced, false)
    let staticBox = findChild(item, "staticLyrics")
    let staticText = findChild(item, "staticLyricsText")
    verify(staticBox !== null && staticText !== null)
    compare(staticBox.visible, true)
    compare(staticText.visible, true)
    compare(staticText.text, "First line\\n<b>Second</b> &amp; plain")
    compare(staticText.textFormat, Text.PlainText)
    compare(findChild(item, "activeLyricLine").visible, false)
    compare(findChild(item, "lyricsMessage").visible, false)
    shot(item, "lyrics-static.png")
  }

  function test_lyricsExplicitMessages() {
    let noMatch = makeLyrics({
      state: "no-match", synced: false, lines: [], activeIndex: -1, activeText: "",
      message: "No lyrics found", error: ""
    }, true)
    wait(20)
    compare(noMatch.visible, true)
    compare(findChild(noMatch, "lyricsMessage").visible, true)
    compare(findChild(noMatch, "lyricsMessage").text, "No lyrics found")
    compare(findChild(noMatch, "lyricsMessage").textFormat, Text.PlainText)
    compare(findChild(noMatch, "staticLyrics").visible, false)
    compare(findChild(noMatch, "activeLyricLine").visible, false)

    let unavailable = makeLyrics({
      state: "unavailable", synced: false, lines: [], activeIndex: -1, activeText: "",
      message: "Lyrics unavailable (timeout)", error: "timeout"
    }, true)
    unavailable.y = 80
    wait(20)
    compare(unavailable.visible, true)
    compare(findChild(unavailable, "lyricsMessage").visible, true)
    compare(findChild(unavailable, "lyricsMessage").text, "Lyrics unavailable (timeout)")
    compare(findChild(unavailable, "staticLyrics").visible, false)
    compare(findChild(unavailable, "activeLyricLine").visible, false)
    shot(unavailable, "lyrics-unavailable.png")

    let loading = makeLyrics({
      state: "loading", synced: false, lines: [], activeIndex: -1, activeText: "",
      message: "Loading lyrics", error: ""
    }, true)
    wait(20)
    compare(findChild(loading, "lyricsMessage").visible, true)
    compare(findChild(loading, "lyricsMessage").text, "Loading lyrics")
  }

  function test_lyricsDisabledAndEmpty() {
    let synced = makeLyrics({
      state: "synced", synced: true, lines: [{ timeMs: 0, text: "Hidden" }],
      activeIndex: 0, activeText: "Hidden", message: "", error: ""
    }, false)
    wait(20)
    compare(synced.lyricsState, "off")
    compare(synced.visible, false)

    let empty = makeLyrics({
      state: "empty", synced: false, lines: [], activeIndex: -1, activeText: "",
      message: "No track playing", error: ""
    }, true)
    wait(20)
    compare(empty.lyricsState, "empty")
    compare(empty.visible, false)
  }
}
`

test('headless QML render of MediaControls and MediaLyricsView', { skip: SKIP_REASON || false, timeout: 30000 }, () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-media-qml-'))
  const keepShots = process.env.ISLAND_MEDIA_SHOTS_DIR || ''
  try {
    const testFile = path.join(tmpDir, 'tst_media.qml')
    const repoUrl = pathToFileURL(repoRoot).href.replace(/\/$/, '')
    const qml = harness
      .replace('__REPO_URL__', JSON.stringify(repoUrl))
      .replace('__SHOTS_DIR__', JSON.stringify(tmpDir))
    fs.writeFileSync(testFile, qml)

    const env = Object.assign({}, process.env, {
      QT_QPA_PLATFORM: 'offscreen',
      QT_QUICK_BACKEND: 'software'
    })
    const result = spawnSync(qmlTestRunner, ['-input', testFile, '-o', '-,txt'], {
      cwd: tmpDir,
      env,
      encoding: 'utf8',
      timeout: 25000
    })
    const output = `${result.stdout || ''}\n${result.stderr || ''}`
    assert.equal(result.status, 0, `qmltestrunner failed (${result.status}):\n${output}`)
    assert.match(output, /Totals: \d+ passed, 0 failed, 0 skipped/)
    for (const name of [
      'controls-capable.png', 'controls-incapable.png',
      'lyrics-synced.png', 'lyrics-static.png', 'lyrics-unavailable.png'
    ]) {
      const shot = path.join(tmpDir, name)
      assert.ok(fs.existsSync(shot), `missing screenshot ${name}`)
      assert.ok(fs.statSync(shot).size > 100, `empty screenshot ${name}`)
      if (keepShots) {
        fs.mkdirSync(keepShots, { recursive: true })
        fs.copyFileSync(shot, path.join(keepShots, name))
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')
const Theme = require('../Theme.js')

const repoRoot = path.resolve(__dirname, '..')
const qmlTestRunner = '/usr/lib/qt6/bin/qmltestrunner'

const { dark, light, lowContrast } = require('./fixtures/themeSources.cjs')

const pairs = ['surface', 'hover', 'pressed', 'selected']

for (const [name, source] of [['dark', dark], ['light', light], ['low-contrast', lowContrast]]) {
  test(`${name} palette meets text, status, and control contrast floors`, () => {
    const out = Theme.build(source)
    for (const family of ['bar', 'notifications', 'popups', 'notch']) {
      const p = out[family]
      const surfaces = pairs.map(k => p[k])
      for (const role of ['text', 'muted', 'accent', 'urgent', 'warning', 'positive']) {
        for (const s of surfaces) {
          assert.ok(Theme.contrast(p[role], s) >= 4.5 - 0.01,
            `${family}.${role} on ${s} (${name})`)
        }
      }
      assert.ok(Theme.contrast(p.accentText, p.accent) >= 4.5 - 0.01,
        `${family}.accentText on accent (${name})`)
      for (const role of ['textDisabled', 'border', 'divider', 'focus', 'track', 'thumb']) {
        for (const s of surfaces) {
          assert.ok(Theme.contrast(p[role], s) >= 3 - 0.01,
            `${family}.${role} on ${s} (${name})`)
        }
      }
      for (const k of ['surface', 'hover', 'pressed', 'selected']) {
        assert.match(p[k], /^#[0-9a-f]{6}$/i, `${family}.${k} is opaque QML hex`)
      }
    }
  })
}

test('dark and light palettes retain source surface hue after alpha composition', () => {
  const d = Theme.build(dark).popups
  assert.equal(d.surface, '#1f1f28')
  const l = Theme.build(light).popups
  assert.equal(l.surface, '#f5f5f5')
  const bar = Theme.build(dark).bar
  assert.equal(bar.surface, '#1f1f28', 'translucent bar composites over opaque base')
})

test('urgentHSL follows the ensured urgent color on every surface palette', () => {
  for (const [name, source] of [['dark', dark], ['light', light], ['low', lowContrast]]) {
    for (const family of ['bar', 'notifications', 'popups', 'notch']) {
      const p = Theme.build(source)[family]
      const expected = Theme.rgbToHsl(p.urgent)
      assert.deepEqual(p.urgentHsl, expected, `${name}.${family}`)
      for (const k of ['h', 's', 'l']) assert.ok(Number.isFinite(p.urgentHsl[k]), `${name}.${family}.${k}`)
      assert.ok(p.urgentHsl.s >= 0 && p.urgentHsl.s <= 1)
      assert.ok(p.urgentHsl.l >= 0 && p.urgentHsl.l <= 1)
    }
  }
  assert.notEqual(Theme.build(dark).bar.urgentHsl.s, Theme.build(light).bar.urgentHsl.s)
})

test('composite handles QML #AARRGGBB and CSS rgba input', () => {
  const c = Theme.composite('#80ffffff', '#000000')
  assert.ok(Math.abs(c.r - 0.502) < 0.01)
  assert.equal(Theme.toHex(c), '#808080')
  const d = Theme.composite('rgba(255, 0, 0, 0.5)', '#000000')
  assert.ok(Math.abs(d.r - 0.5) < 0.01)
})

test('missing notification roles resolve to base roles, never popups', () => {
  const out = Theme.build({
    base: {
      background: '#102030', foreground: '#f0f0f0', accent: '#00aaff',
      urgent: '#ff4444', warning: '#ffaa00', muted: '#b0b0b0'
    },
    bar: { background: '#102030' },
    notifications: { text: '#f0f0f0' },
    popups: { background: '#204060' }
  }).notifications
  assert.equal(out.surface, '#102030')
  assert.equal(out.accent, Theme.build({
    base: {
      background: '#102030', foreground: '#f0f0f0', accent: '#00aaff',
      urgent: '#ff4444', warning: '#ffaa00', muted: '#b0b0b0'
    },
    notifications: { text: '#f0f0f0' },
    popups: { background: '#204060' }
  }).notifications.accent)
  assert.notEqual(out.surface, '#204060')
})

test('invalid colors fall back without throwing', () => {
  const out = Theme.build({
    base: { background: 'not-a-color', foreground: 42, accent: null, urgent: '#xyz', warning: '#fff', muted: '#gggggg' },
    bar: { background: '' },
    notifications: { background: 'rgb(1,2)' },
    popups: { background: '#12345' }
  })
  for (const family of ['bar', 'notifications', 'popups', 'notch']) {
    assert.match(out[family].surface, /^#[0-9a-f]{6}$/i)
    assert.match(out[family].text, /^#[0-9a-f]{6}$/i)
  }
})

test('accentText follows accent luminance', () => {
  const darkAccent = Theme.build(dark).popups
  const lightAccent = Theme.build(light).popups
  assert.ok(Theme.luminance(darkAccent.accentText) < Theme.luminance(darkAccent.accent))
  assert.ok(Theme.luminance(lightAccent.accentText) > Theme.luminance(lightAccent.accent))
  assert.ok(Theme.contrast(lightAccent.accentText, lightAccent.accent) >= 4.5 - 0.01)
})

test('artwork tint keeps passing colors and falls back safely', () => {
  const passing = Theme.pickTint([{ r: 0.9, g: 0.1, b: 0.1 }, { r: 0.1, g: 0.8, b: 0.1 }], '#000000', '#7e9cd8', 3)
  assert.notEqual(passing, '#7e9cd8')
  assert.ok(Theme.contrast(passing, '#000000') >= 3 - 0.01)
  const fallback = Theme.pickTint([{ r: 0.02, g: 0.02, b: 0.02 }], '#000000', '#000000', 3)
  assert.ok(Theme.contrast(fallback, '#000000') >= 3 - 0.01)
  const corrected = Theme.pickTint([], '#000000', '#0000ff', 3)
  assert.ok(Theme.contrast(corrected, '#000000') >= 3 - 0.01)
  assert.notEqual(corrected, '#0000ff')
})

test('QML Theme binding updates when the live source object is replaced', { skip: !fs.existsSync(qmlTestRunner) ? 'qmltestrunner is not installed' : false }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-theme-qml-'))
  const src = JSON.stringify(dark)
  const lightJson = JSON.stringify(light)
  const qml = `import QtQuick
import QtTest
TestCase {
  id: testCase
  name: "ThemeBinding"
  readonly property string repoUrl: ${JSON.stringify(pathToFileURL(repoRoot).href)}
  function test_liveSourceReplacement() {
    let comp = Qt.createComponent(testCase.repoUrl + "/Theme.qml")
    compare(comp.status, Component.Ready)
    let t = createTemporaryObject(comp, testCase, { source: ${src} })
    verify(t !== null)
    compare(t.bar.surface, "#1f1f28")
    compare(t.popups.surface, "#1f1f28")
    t.source = ${lightJson}
    compare(t.bar.surface, "#f5f5f5")
    compare(t.popups.surface, "#f5f5f5")
    compare(t.notifications.surface, "#f5f5f5")
    verify(t.notch.surface === "#000000")
  }
}
`
  const file = path.join(dir, 'tst_theme.qml')
  fs.writeFileSync(file, qml)
  const run = spawnSync(qmlTestRunner, ['-input', file, '-o', '-,txt'], {
    cwd: repoRoot,
    env: { ...process.env, QT_QPA_PLATFORM: 'offscreen', QT_QUICK_BACKEND: 'software' },
    encoding: 'utf8'
  })
  assert.equal(run.status, 0, run.stdout + run.stderr)
  assert.match(run.stdout, /Totals: \d+ passed, 0 failed/)
})

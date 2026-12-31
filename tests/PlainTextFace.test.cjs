'use strict'

// KTD8 plain-text metadata proof: Face.qml is plain Text defaulting to AutoText,
// so HTML-like drive labels, VPN strings, and filenames could switch to rich
// text. This renders Face directly and through ShelfPage/SystemPage and checks
// the literal text and plain-text layout.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

const repoRoot = path.resolve(__dirname, '..')
const COMMONS = '/usr/share/omarchy/shell/Commons'

function commandExists(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' })
  return r.status === 0 && r.stdout.trim() !== ''
}
const SKIP_REASON = !commandExists('quickshell')
  ? 'quickshell is not installed'
  : (!commandExists('sway') ? 'sway is not installed'
    : (!fs.existsSync(COMMONS) ? 'omarchy shell Commons is not installed' : ''))

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }
async function waitUntil(predicate, timeout = 6000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(25)
  }
  return predicate()
}

async function startHarness() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-plain-text-'))
  const runtime = path.join(tmp, 'runtime')
  const home = path.join(tmp, 'home')
  const config = path.join(tmp, 'config')
  const logs = path.join(tmp, 'logs')
  for (const dir of [runtime, config, logs,
    path.join(home, '.config'), path.join(home, '.local/state'), path.join(home, '.cache')]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  for (const name of fs.readdirSync(repoRoot)) {
    if (!/\.(qml|js|json)$/.test(name)) continue
    fs.copyFileSync(path.join(repoRoot, name), path.join(config, name))
  }
  fs.symlinkSync(COMMONS, path.join(config, 'Commons'), 'dir')

  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_STATE_HOME: path.join(home, '.local/state'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_RUNTIME_DIR: runtime,
    WAYLAND_DISPLAY: 'wayland-1',
    WLR_BACKENDS: 'headless',
    WLR_LIBINPUT_NO_DEVICES: '1',
    WLR_RENDERER: 'pixman'
  }
  delete env.HYPRLAND_INSTANCE_SIGNATURE
  delete env.HYPRLAND_SOCKET
  delete env.SWAYSOCK

  const swayConf = path.join(tmp, 'sway.conf')
  fs.writeFileSync(swayConf, 'output HEADLESS-1 resolution 1728x1117 pos 0 0 scale 1\nexec_always true\n')
  const sway = spawn('sway', ['-c', swayConf], {
    env, stdio: ['ignore', fs.openSync(path.join(logs, 'sway.log'), 'w'),
      fs.openSync(path.join(logs, 'sway.err'), 'w')]
  })
  const ready = await waitUntil(() => fs.existsSync(path.join(runtime, 'wayland-1')), 6000)
  if (!ready) {
    try { sway.kill('SIGKILL') } catch (_) {}
    throw new Error('headless sway did not create wayland-1')
  }

  function run(qml) {
    fs.writeFileSync(path.join(config, 'shell.qml'), qml)
    const res = runIsolatedSync('quickshell', ['-n', '-p', path.join(config, 'shell.qml')], {
      env, encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024
    })
    const clean = (String(res.stdout || '') + '\n' + String(res.stderr || '')).replace(/\x1b\[[0-9;]*m/g, '')
    const probes = {}
    for (const line of clean.split(/\r?\n/)) {
      const match = line.match(/PROBE:([^:]+):(.*)$/)
      if (!match) continue
      let value = match[2]
      try { value = JSON.parse(value) } catch (_) {}
      probes[match[1]] = value
    }
    if (res.error) throw new Error('quickshell failed: ' + res.error.message + '\n' + clean.slice(-3000))
    if (res.status !== 0 || probes.DONE !== true) {
      throw new Error('quickshell probe failed (status ' + res.status + ', signal ' + res.signal + ')\n' + clean.slice(-5000))
    }
    return probes
  }

  async function stop() {
    try { sway.kill('SIGTERM') } catch (_) {}
    const exited = await waitUntil(() => sway.exitCode !== null || sway.signalCode !== null, 2000)
    if (!exited) { try { sway.kill('SIGKILL') } catch (_) {} }
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  return { run, stop }
}

const COLLECT_FACES = `
  function collectFaces(item, out) {
    out = out || []
    if (!item || item.visible === false) return out
    if (item.opacity !== undefined && item.opacity <= 0.01) return out
    if (typeof item.text === "string" && item.text.length > 0 && typeof item.textFormat === "number") {
      out.push({ text: item.text, format: item.textFormat })
    }
    var kids = item.children
    if (kids && kids.length) {
      for (var i = 0; i < kids.length; i++) collectFaces(kids[i], out)
    }
    return out
  }
`

let h

test.before(async () => {
  if (SKIP_REASON) return
  h = await startHarness()
})

test.after(async () => {
  if (h) await h.stop()
})

test('Face has a plain-text default and no QML caller opts into rich text', () => {
  const face = fs.readFileSync(path.join(repoRoot, 'Face.qml'), 'utf8')
  assert.match(face, /textFormat:\s*Text\.PlainText/)
  const qmlFiles = fs.readdirSync(repoRoot).filter(name => name.endsWith('.qml'))
  for (const name of qmlFiles) {
    const source = fs.readFileSync(path.join(repoRoot, name), 'utf8')
    assert.doesNotMatch(source, /textFormat:\s*Text\.(?:RichText|StyledText|AutoText)/, name)
  }
})

test('HTML-like drive labels, VPN strings, and filenames render literally as plain text', { skip: SKIP_REASON || false }, () => {
  const payloads = [
    { html: '<b>USB</b> <i>STICK</i>', stripped: 'USB STICK' },
    { html: '<span style="color:red">vpn</span> failed', stripped: 'vpn failed' },
    { html: '<img src=x onerror=alert(1)>.txt', stripped: '.txt' },
    { html: '<svg onload=alert(1)>.pdf', stripped: '.pdf' }
  ]
  const faces = payloads.map((p, i) =>
    `Face { id: f${i}; text: ${JSON.stringify(p.html)}; font.pixelSize: 12; font.weight: Font.DemiBold }`)
  const refs = payloads.map((p, i) =>
    `Text { id: r${i}; text: f${i}.text; textFormat: Text.PlainText; font.pixelSize: 12; font.weight: Font.DemiBold; font.family: f${i}.font.family; color: "transparent" }`)
  const stripped = payloads.map((p, i) =>
    `Text { id: s${i}; text: ${JSON.stringify(p.stripped)}; textFormat: Text.PlainText; font.pixelSize: 12; font.weight: Font.DemiBold; font.family: f${i}.font.family; color: "transparent" }`)

  const qml = `
import QtQuick 6.11
import Quickshell

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 900; implicitHeight: 400
  ${COLLECT_FACES}

  Column {
    spacing: 10
    ${faces.join('\n    ')}
    ${refs.join('\n    ')}
    ${stripped.join('\n    ')}
  }

  Timer {
    interval: 80
    running: true
    onTriggered: {
      console.log("PROBE:faces:" + JSON.stringify([
        { text: f0.text, format: f0.textFormat, width: f0.contentWidth, refWidth: r0.contentWidth, strippedWidth: s0.contentWidth },
        { text: f1.text, format: f1.textFormat, width: f1.contentWidth, refWidth: r1.contentWidth, strippedWidth: s1.contentWidth },
        { text: f2.text, format: f2.textFormat, width: f2.contentWidth, refWidth: r2.contentWidth, strippedWidth: s2.contentWidth },
        { text: f3.text, format: f3.textFormat, width: f3.contentWidth, refWidth: r3.contentWidth, strippedWidth: s3.contentWidth }
      ]))
      console.log("PROBE:DONE:true")
      Qt.quit()
    }
  }
}
`
  const probes = h.run(qml)
  for (let i = 0; i < payloads.length; i++) {
    const got = probes.faces[i]
    assert.equal(got.text, payloads[i].html)
    assert.equal(got.format, 0, 'Text.PlainText expected for ' + payloads[i].html)
    assert.ok(Math.abs(got.width - got.refWidth) <= 1,
      'Face width ' + got.width + ' matches plain reference ' + got.refWidth + ' for ' + payloads[i].html)
    assert.ok(got.width > got.strippedWidth,
      'literal tags add width for ' + payloads[i].html + ': ' + got.width + ' > ' + got.strippedWidth)
  }
})

test('ShelfPage renders HTML-like filenames and errors literally', { skip: SKIP_REASON || false }, () => {
  const qml = `
import QtQuick 6.11
import Quickshell

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 860; implicitHeight: 500
  ${COLLECT_FACES}

  QtObject {
    id: fakeIsland
    property var shelfRows: ([{
      path: "/tmp/<b>evil</b>.pdf",
      name: "<b>evil</b>.pdf",
      dir: "/tmp/<i>dir</i>",
      size: 1234,
      exists: true
    }])
    property bool shelfBusy: false
    property bool shelfLoading: false
    property string shelfError: "<u>shelf</u> error"
  }

  ShelfPage {
    id: shelf
    x: 10; y: 10; width: 420; height: 240
    island: fakeIsland
    visible: true
  }

  Timer {
    interval: 120
    running: true
    onTriggered: {
      console.log("PROBE:faces:" + JSON.stringify(collectFaces(shelf)))
      console.log("PROBE:DONE:true")
      Qt.quit()
    }
  }
}
`
  const probes = h.run(qml)
  const faces = probes.faces
  for (const expected of ['<b>evil</b>.pdf', '/tmp/<i>dir</i>', '<u>shelf</u> error']) {
    const found = faces.find(f => f.text === expected)
    assert.ok(found, 'missing literal face text ' + expected + ' in ' + JSON.stringify(faces))
    assert.equal(found.format, 0, expected)
  }
  assert.ok(faces.every(f => f.format === 0), JSON.stringify(faces))
})

test('SystemPage renders HTML-like drive labels and VPN strings literally', { skip: SKIP_REASON || false }, () => {
  const qml = `
import QtQuick 6.11
import Quickshell

PanelWindow {
  id: win
  screen: Quickshell.screens[0] || null
  color: "#111214"
  anchors.top: true; anchors.left: true
  implicitWidth: 860; implicitHeight: 550
  ${COLLECT_FACES}
  property string stage: "setup"
  property int ticks: 0

  QtObject {
    id: fakeIsland
    property var settings: ({ hud: false, driveActivity: true, vpnActivity: true })
    property string shellText: JSON.stringify({ disabledPlugins: [] })
    property var tools: ({ wpctl: true, brightnessctl: true })
    property var power: ({ backlights: [] })
  }

  SystemPage {
    id: page
    x: 10; y: 10; width: 304; height: 340
    island: fakeIsland
    active: true
    fullscreen: false
    dndActive: false
    dndAvailable: true
  }

  Timer {
    interval: 60
    running: true
    repeat: true
    onTriggered: {
      win.ticks += 1
      if (win.stage === "setup") {
        page.sharedDrives = ({
          active: true,
          loaded: true,
          error: "<b>drive</b> error",
          actionError: "<i>drive action</i> failed",
          actionPath: "<code>/dev/sdb1</code>",
          busyPath: "",
          busyAction: "",
          devices: [{
            path: "/dev/sdb",
            name: "<b>sdb</b>",
            label: "<img src=x onerror=alert(1)>USB",
            model: "<i>Flash</i>",
            vendor: "Test",
            size: 16000000000,
            transport: "usb",
            removable: true,
            mounted: false,
            mountpoints: [],
            mountPath: "",
            swap: false,
            targets: [{
              path: "/dev/sdb1", name: "<b>part</b>", label: "", fstype: "vfat",
              uuid: "", size: 8000000000, readOnly: false, mounted: false,
              mountpoints: [], mountPath: "", swap: false
            }],
            partitions: []
          }],
          mountDrive: function(d) {},
          unmountDrive: function(d) {},
          ejectDrive: function(d) {},
          refresh: function() {}
        })
        page.sharedVpn = ({
          active: true,
          loaded: true,
          hasErrors: true,
          actionError: "<b>vpn action</b> failed",
          busyProvider: "",
          busyAction: "",
          errors: [{ provider: "tailscale", message: "<i>auth failed</i>" }],
          providers: [{
            id: "tailscale",
            name: "<b>Tailscale</b>",
            state: "connected",
            server: "<img src=x onerror=alert(1)>tailnet.ts.net"
          }],
          connect: function(id) {},
          disconnect: function(id) {},
          refresh: function() {}
        })
        page.section = "drives"
        page.active = true
        win.ticks = 0
        win.stage = "drives"
        return
      }
      if (win.stage === "drives" && win.ticks >= 5) {
        console.log("PROBE:drivesFaces:" + JSON.stringify(collectFaces(page)))
        page.section = "vpn"
        win.ticks = 0
        win.stage = "vpn"
        return
      }
      if (win.stage === "vpn" && win.ticks >= 5) {
        console.log("PROBE:vpnFaces:" + JSON.stringify(collectFaces(page)))
        console.log("PROBE:DONE:true")
        Qt.quit()
      }
    }
  }
}
`
  const probes = h.run(qml)
  const driveFaces = probes.drivesFaces
  for (const expected of ['<img src=x onerror=alert(1)>USB', '<b>drive</b> error', '<i>drive action</i> failed', '<code>/dev/sdb1</code>']) {
    const found = driveFaces.find(f => f.text === expected)
    assert.ok(found, 'missing literal drive face ' + expected + ' in ' + JSON.stringify(driveFaces))
    assert.equal(found.format, 0, expected)
  }
  const vpnFaces = probes.vpnFaces
  for (const expected of ['<b>Tailscale</b>', 'Tailscale: <i>auth failed</i>', '<img src=x onerror=alert(1)>tailnet.ts.net', '<b>vpn action</b> failed']) {
    const found = vpnFaces.find(f => f.text === expected)
    assert.ok(found, 'missing literal VPN face ' + expected + ' in ' + JSON.stringify(vpnFaces))
    assert.equal(found.format, 0, expected)
  }
})

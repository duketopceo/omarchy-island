'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const repoRoot = path.resolve(__dirname, '..')
const probe = path.join(repoRoot, 'bin', 'island-probe')

test('island-probe reports brightnessctl true, false for non-executable, and false when absent', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'island-brightness-probe-'))
  try {
    fs.mkdirSync(path.join(root, 'bin'), { recursive: true })
    const tool = path.join(root, 'bin', 'brightnessctl')
    fs.writeFileSync(tool, '#!/bin/sh\nexit 0\n')
    fs.chmodSync(tool, 0o755)

    let r = spawnSync('python3', [probe, '--root', root], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    let out = JSON.parse(r.stdout)
    assert.equal(out.tools.brightnessctl, true)

    fs.chmodSync(tool, 0o644)
    r = spawnSync('python3', [probe, '--root', root], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    out = JSON.parse(r.stdout)
    assert.equal(out.tools.brightnessctl, false)

    fs.rmSync(tool)
    r = spawnSync('python3', [probe, '--root', root], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    out = JSON.parse(r.stdout)
    assert.equal(out.tools.brightnessctl, false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('Island and System page brightness capability gates fail closed unless the probe reports true', () => {
  const island = fs.readFileSync(path.join(repoRoot, 'Island.qml'), 'utf8')
  const page = fs.readFileSync(path.join(repoRoot, 'SystemPage.qml'), 'utf8')

  assert.match(island, /readonly property bool brightnessToolOk: root\.tools\.brightnessctl === true/)
  assert.match(island, /brightnessWritable: root\.brightnessToolOk && root\.backlightName !== ""/)
  assert.doesNotMatch(island, /brightnessctl === undefined/)

  assert.match(page, /readonly property bool brightnessToolOk: root\.toolMap !== null && root\.toolMap\.brightnessctl === true/)
  assert.match(page, /brightnessWritable: root\.brightnessToolOk && root\.backlightName !== ""/)
  assert.doesNotMatch(page, /brightnessctl === undefined/)
})

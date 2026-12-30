'use strict'

// Finding #8: missing-dependency integration tests must report SKIP at the
// outer test level, not pass after calling test.skip() inside the body.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')

function source(name) {
  return fs.readFileSync(path.join(ROOT, 'tests', name), 'utf8')
}

function tapSummary(output) {
  const lines = output.split(/\r?\n/)
  const results = []
  for (const line of lines) {
    const match = line.match(/^ok \d+ - (.+?)(?: # SKIP (.*))?$/)
    if (match) results.push({ title: match[1], skipped: match[2] !== undefined, reason: match[2] || '' })
  }
  function count(label) {
    const match = output.match(new RegExp('^# ' + label + ' (\\d+)$', 'm'))
    return match ? Number(match[1]) : null
  }
  return {
    results,
    tests: count('tests'),
    pass: count('pass'),
    fail: count('fail'),
    skipped: count('skipped')
  }
}

function runTap(file, env) {
  const childEnv = { ...env }
  delete childEnv.NODE_TEST_CONTEXT
  const res = spawnSync(process.execPath, ['--test', '--test-reporter=tap', path.join(ROOT, 'tests', file)], {
    cwd: ROOT, env: childEnv, encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024
  })
  const output = String(res.stdout || '') + '\n' + String(res.stderr || '')
  assert.equal(res.error, undefined, 'child test spawn failed: ' + (res.error && res.error.message) + '\n' + output.slice(-2000))
  assert.equal(res.status, 0, 'child test failed:\n' + output.slice(-4000))
  return tapSummary(output)
}

test('owned integration tests use the outer skip option and never call test.skip inside test bodies', () => {
  const expectations = {
    'IntegrationCore.test.cjs': 2,
    'SystemIntegration.test.cjs': 3,
    'MediaQmlRender.test.cjs': 1
  }
  for (const [file, count] of Object.entries(expectations)) {
    const text = source(file)
    assert.equal(text.includes('test.skip('), false, file + ' still calls test.skip inside a test body')
    assert.doesNotMatch(text, /if\s*\(\s*SKIP_REASON\s*\)/, file + ' still branches on SKIP_REASON inside a test body')
    const optionMatches = text.match(/skip:\s*SKIP_REASON\s*\|\|\s*false/g) || []
    assert.equal(optionMatches.length, count, file + ' should pass skip: SKIP_REASON || false on ' + count + ' tests')
  }
  assert.match(source('MediaQmlRender.test.cjs'), /const SKIP_REASON = !fs\.existsSync\(qmlTestRunner\)/)
  const calendarAlert = source('CalendarAlertUi.test.cjs')
  assert.equal(calendarAlert.includes('test.skip('), false, 'CalendarAlertUi.test.cjs still calls test.skip inside a test body')
  assert.equal((calendarAlert.match(/skip:\s*SKIP\s*\|\|\s*false/g) || []).length, 2,
    'CalendarAlertUi.test.cjs should pass skip: SKIP || false on both tests')
})

test('missing quickshell/sway reports IntegrationCore integration cases as skipped, not passed', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-skip-integration-'))
  try {
    const fakeBin = path.join(tmp, 'bin')
    fs.mkdirSync(fakeBin)
    const which = path.join(fakeBin, 'which')
    fs.writeFileSync(which, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const env = { ...process.env, PATH: fakeBin + path.delimiter + process.env.PATH }
    const tap = runTap('IntegrationCore.test.cjs', env)
    assert.equal(tap.tests, 6)
    assert.equal(tap.fail, 0)
    assert.equal(tap.pass, 4)
    assert.equal(tap.skipped, 2)
    const skippedTitles = tap.results.filter(r => r.skipped).map(r => r.title)
    assert.ok(skippedTitles.some(title => title.includes('headless Home render')))
    assert.ok(skippedTitles.some(title => title.includes('isolated full Island workflow')))
    for (const r of tap.results.filter(r => r.skipped)) {
      assert.equal(r.reason, 'quickshell is not installed')
    }
    const passedTitles = tap.results.filter(r => !r.skipped).map(r => r.title)
    assert.equal(passedTitles.some(title => title.includes('headless Home render')), false)
    assert.equal(passedTitles.some(title => title.includes('isolated full Island workflow')), false)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('missing quickshell/sway reports all SystemIntegration cases as skipped, not passed', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-skip-system-'))
  try {
    const fakeBin = path.join(tmp, 'bin')
    fs.mkdirSync(fakeBin)
    const which = path.join(fakeBin, 'which')
    fs.writeFileSync(which, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const env = { ...process.env, PATH: fakeBin + path.delimiter + process.env.PATH }
    const tap = runTap('SystemIntegration.test.cjs', env)
    assert.equal(tap.tests, 3)
    assert.equal(tap.fail, 0)
    assert.equal(tap.pass, 0)
    assert.equal(tap.skipped, 3)
    for (const r of tap.results) {
      assert.equal(r.skipped, true, r.title + ' must be skipped')
      assert.equal(r.reason, 'quickshell is not installed')
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('missing qmltestrunner reports the MediaQmlRender case as skipped, not passed', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-skip-media-'))
  try {
    const preload = path.join(tmp, 'hide-qmltestrunner.cjs')
    fs.writeFileSync(preload, `
const fs = require('node:fs')
const original = fs.existsSync
fs.existsSync = function (target) {
  if (String(target) === '/usr/lib/qt6/bin/qmltestrunner') return false
  return original.apply(this, arguments)
}
`)
    const env = { ...process.env, NODE_OPTIONS: '--require=' + preload }
    const tap = runTap('MediaQmlRender.test.cjs', env)
    assert.equal(tap.tests, 1)
    assert.equal(tap.fail, 0)
    assert.equal(tap.pass, 0)
    assert.equal(tap.skipped, 1)
    assert.equal(tap.results[0].title, 'headless QML render of MediaControls and MediaLyricsView')
    assert.equal(tap.results[0].skipped, true)
    assert.equal(tap.results[0].reason, 'qmltestrunner is not installed')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

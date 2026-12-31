'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { runIsolatedSync } = require('./IsolatedProcess.cjs')

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (_) {
    return false
  }
}

async function waitDead(pid, timeout) {
  const end = Date.now() + (timeout || 2000)
  while (Date.now() < end) {
    if (!isAlive(pid)) return true
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  return !isAlive(pid)
}

function childScript(pidFile, stayAlive) {
  return [
    "const fs = require('node:fs')",
    "const { spawn } = require('node:child_process')",
    "const child = spawn('sleep', ['30'], { stdio: 'ignore' })",
    `fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid))`,
    stayAlive ? 'setInterval(() => {}, 1000)' : 'setTimeout(() => process.exit(0), 30)'
  ].join('\n')
}

test('isolated process cleans leftover grandchildren after a normal exit', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-isolated-normal-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const pidFile = path.join(tmp, 'grandchild.pid')
  const res = runIsolatedSync(process.execPath, ['-e', childScript(pidFile, false)], {
    encoding: 'utf8', timeout: 5000
  })
  assert.equal(res.status, 0, res.stderr)
  const pid = Number(fs.readFileSync(pidFile, 'utf8'))
  assert.equal(await waitDead(pid), true, `grandchild ${pid} survived normal exit`)
})

test('isolated process kills target and grandchildren on timeout', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-isolated-timeout-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const pidFile = path.join(tmp, 'grandchild.pid')
  const res = runIsolatedSync(process.execPath, ['-e', childScript(pidFile, true)], {
    encoding: 'utf8', timeout: 250
  })
  assert.equal(res.status, 124)
  assert.match(res.stderr, /timed out after 250 ms/)
  const pid = Number(fs.readFileSync(pidFile, 'utf8'))
  assert.equal(await waitDead(pid), true, `grandchild ${pid} survived timeout`)
})

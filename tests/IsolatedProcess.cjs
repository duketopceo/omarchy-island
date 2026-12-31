'use strict'

// Runs a command in its own process group and kills the whole group when the
// command exits or times out. Prevents test QML helper processes from leaking.
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')

const WORKER_FLAG = '--island-isolated-worker'

function cleanupGroup(pgid) {
  let alive = false
  try {
    process.kill(-pgid, 0)
    alive = true
  } catch (_) {}
  if (!alive) return Promise.resolve()
  try { process.kill(-pgid, 'SIGTERM') } catch (_) {}
  return new Promise(resolve => {
    setTimeout(() => {
      try { process.kill(-pgid, 'SIGKILL') } catch (_) {}
      setTimeout(resolve, 20)
    }, 100)
  })
}

function runWorker() {
  const timeoutMs = Number(process.argv[3]) || 0
  const command = process.argv[4]
  const args = process.argv.slice(5)
  let timedOut = false
  let timeoutTimer = null
  let killTimer = null
  let exited = false

  const child = spawn(command, args, { stdio: 'inherit', detached: true })
  const signalGroup = signal => {
    try { process.kill(-child.pid, signal) } catch (_) {}
  }
  const stop = signal => {
    if (timedOut) return
    timedOut = true
    signalGroup(signal)
    killTimer = setTimeout(() => signalGroup('SIGKILL'), 1500)
  }

  child.on('error', err => {
    if (exited) return
    exited = true
    process.stderr.write(`isolated process failed: ${err.message}\n`)
    process.exit(127)
  })
  child.on('exit', (code, signal) => {
    if (exited) return
    exited = true
    clearTimeout(timeoutTimer)
    clearTimeout(killTimer)
    cleanupGroup(child.pid).then(() => {
      if (timedOut) {
        process.stderr.write(`isolated process timed out after ${timeoutMs} ms\n`)
        process.exit(124)
      }
      if (signal) {
        process.kill(process.pid, signal)
        return
      }
      process.exit(code === null ? 1 : code)
    })
  })

  if (timeoutMs > 0) timeoutTimer = setTimeout(() => stop('SIGTERM'), timeoutMs)
  process.on('SIGTERM', () => stop('SIGTERM'))
  process.on('SIGINT', () => stop('SIGINT'))
}

function runIsolatedSync(command, args, options) {
  const opts = Object.assign({}, options || {})
  const timeout = Number(opts.timeout) || 0
  delete opts.timeout
  delete opts.killSignal
  if (timeout > 0) opts.timeout = timeout + 7000
  return spawnSync(process.execPath, [
    path.join(__dirname, 'IsolatedProcess.cjs'), WORKER_FLAG, String(timeout), command
  ].concat(args || []), opts)
}

if (process.argv[2] === WORKER_FLAG && path.resolve(process.argv[1]) === __filename) {
  runWorker()
}

module.exports = { runIsolatedSync }

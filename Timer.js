// Wall-clock countdown state. Pure ES5; `now` is milliseconds since epoch.
// Phases: idle | running | paused | finished.

var SUB_MINUTE_COUNT = 5
var MAX_MINUTES = 120
var MAX_INDEX = SUB_MINUTE_COUNT + MAX_MINUTES
var TICK_SECONDS = 10

function initial() { return { phase: "idle", total: 0, remaining: 0, endAt: 0 } }

function start(prev, seconds, now) {
  var total = Math.max(0, Math.floor(Number(seconds) || 0))
  if (total <= 0) return initial()
  return { phase: "running", total: total, remaining: total, endAt: now + total * 1000 }
}

function pause(s, now) {
  if (!s || s.phase !== "running") return s
  var rem = remainingMs(s, now) / 1000
  return { phase: "paused", total: s.total, remaining: rem, endAt: 0 }
}

function resume(s, now) {
  if (!s || s.phase !== "paused" || s.remaining <= 0) return s
  return { phase: "running", total: s.total, remaining: s.remaining, endAt: now + s.remaining * 1000 }
}

function stop() { return initial() }

function remainingMs(s, now) {
  if (!s) return 0
  if (s.phase === "paused") return Math.max(0, s.remaining * 1000)
  if (s.phase === "running") return Math.max(0, s.endAt - now)
  return 0
}

// Countdown display rounds partial seconds up: starting at 15:00 shows 15:00.
function remainingSec(s, now) {
  if (!s) return 0
  if (s.phase === "paused") return Math.max(0, Math.ceil(s.remaining))
  if (s.phase === "running") return Math.max(0, Math.ceil((s.endAt - now) / 1000))
  return 0
}

function tick(s, now) {
  if (s && s.phase === "running" && remainingMs(s, now) <= 0) {
    return { phase: "finished", total: s.total, remaining: 0, endAt: 0 }
  }
  return s
}

function two(n) { return n < 10 ? "0" + n : String(n) }

// Large expanded display: 01:30 or 1:30:00.
function clock(totalSeconds) {
  var t = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  return h > 0 ? h + ":" + two(m) + ":" + two(sec) : two(m) + ":" + two(sec)
}

// Compact label: m:ss below an hour, then 1h 30min (matching DynamicNotch).
function compact(totalSeconds) {
  var t = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  if (t < 3600) return Math.floor(t / 60) + ":" + two(t % 60)
  var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60)
  return m > 0 ? h + "h " + m + "min" : h + "h"
}

function indexToSeconds(i) {
  var k = Math.max(1, Math.min(MAX_INDEX, Math.round(Number(i) || 1)))
  return k <= SUB_MINUTE_COUNT ? k * TICK_SECONDS : (k - SUB_MINUTE_COUNT) * 60
}

function secondsToIndex(sec) {
  var s = Math.max(0, Math.floor(Number(sec) || 0))
  if (s <= SUB_MINUTE_COUNT * TICK_SECONDS) return Math.max(1, Math.min(SUB_MINUTE_COUNT, Math.round(s / TICK_SECONDS)))
  return Math.max(1, Math.min(MAX_INDEX, Math.round(s / 60) + SUB_MINUTE_COUNT))
}

function tickLabel(i) {
  var k = Math.max(0, Math.min(MAX_INDEX, Math.floor(Number(i) || 0)))
  if (k === 0) return "0"
  if (k >= SUB_MINUTE_COUNT + 1) {
    var minute = k - SUB_MINUTE_COUNT
    if (minute === 1 || minute % 5 === 0) return String(minute)
  }
  return ""
}

if (typeof module !== "undefined") module.exports = {
  initial: initial, start: start, pause: pause, resume: resume, stop: stop,
  tick: tick, remainingSec: remainingSec, remainingMs: remainingMs,
  clock: clock, compact: compact, indexToSeconds: indexToSeconds,
  secondsToIndex: secondsToIndex, tickLabel: tickLabel,
  SUB_MINUTE_COUNT: SUB_MINUTE_COUNT, MAX_MINUTES: MAX_MINUTES, MAX_INDEX: MAX_INDEX
}

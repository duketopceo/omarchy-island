// Screen-recording state and elapsed time. Pure ES5. `bin/island-record`
// supplies { active, since, pid } from the real omarchy capture process.

function parse(text) {
  try {
    var o = JSON.parse(String(text || "{}"))
    return { active: o.active === true, since: Number(o.since) || 0, pid: Number(o.pid) || 0 }
  } catch (e) {
    return { active: false, since: 0, pid: 0 }
  }
}

function elapsedMs(state, now, fallbackStart) {
  if (!state || !state.active) return 0
  var since = state.since > 0 ? state.since : (fallbackStart > 0 ? fallbackStart : now)
  return Math.max(0, now - since)
}

function clock(ms) {
  var t = Math.max(0, Math.floor(Number(ms) / 1000))
  var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60
  function two(n) { return n < 10 ? "0" + n : String(n) }
  return h > 0 ? h + ":" + two(m) + ":" + two(s) : two(m) + ":" + two(s)
}

if (typeof module !== "undefined") module.exports = { parse: parse, elapsedMs: elapsedMs, clock: clock }

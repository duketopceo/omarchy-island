// Edge light state (KTD10, DESIGN.md "Edge light"). Pure transition, ES5, no Qt types.
//
// step(input) -> { mode: "off" | "fill" | "sweep", progress, alertId }
//   input = { top, alertId, prevAlertId, enabled }
//     top          the top activity ({ id, progress? }) or null; progress is 0..1
//     alertId      the current alert's id (0 or missing: none)
//     prevAlertId  the alert id returned by the previous step (the id to remember)
//     enabled      the `edgeLight` setting
// Precedence: a new alert sweeps once, then progress fades in.
// The returned alertId is always remembered, even while disabled, so turning the light
// on later never sweeps an old alert. The same id again is never a sweep.

function _id(v) { return typeof v === "number" && isFinite(v) && v > 0 ? v : 0 }

function step(input) {
  var inp = input || {}
  var prev = _id(inp.prevAlertId)
  var cur = _id(inp.alertId)
  var remember = cur > 0 ? cur : prev
  var out = { mode: "off", progress: 0, alertId: remember }
  if (inp.enabled !== true) return out
  if (cur > 0 && cur !== prev) { out.mode = "sweep"; return out }
  var p = inp.top ? inp.top.progress : undefined
  if (typeof p === "number" && p >= 0 && p <= 1) { out.mode = "fill"; out.progress = p; return out }
  return out
}

if (typeof module !== "undefined") module.exports = { step: step }

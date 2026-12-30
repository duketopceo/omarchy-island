// Pure reminder management logic for the Island. ES5, no Qt types; node tests
// load it with require().
//
// `omarchy-reminder` is the only owner: `show --json` provides the pending
// list, `<minutes> [message]` creates, `clear` cancels ALL pending reminders
// (the CLI has no per-item cancel), and `-i` opens Omarchy's reminders overlay.
// Nothing here parses timer unit files or invents a reminder row.
//
// List JSON (the existing Reminder.js contract):
//   { count, active, tooltip, reminders: [{ unit, timer, minutes, message,
//     label, remaining, remainingSeconds, at, atTime }] }
// `at` is epoch SECONDS. The countdown is recomputed from `at` and `now`.
//
// State and request/response flow:
//   state = Reminders.initial()
//   step = Reminders.request(state, { type: "create", minutes: "5", message: "Tea" })
//   // step.request.command is an argv array; run it, then:
//   step2 = Reminders.response(step.state, step.request, { ok, code, stdout, stderr })
//   // a successful create/clear returns step2.request = the follow-up refresh.
//   // Overlay success leaves the state unchanged.
// `perform(state, action, runCommand, done, now)` wires the follow-up for tests
// and callers that use a callback runner. A failed CLI call never mutates rows
// optimistically; it sets `state.error` to the real error and keeps old rows.

var COMMAND = "omarchy-reminder"
var LIST_COMMAND = [COMMAND, "show", "--json"]
var CLEAR_COMMAND = [COMMAND, "clear"]
var OVERLAY_COMMAND = [COMMAND, "-i"]
var MAX_MESSAGE = 200
var DEFAULT_TITLE = "Reminder"
var SUPPORTS_PER_ITEM_CLEAR = false

// Fixed-time clock for rows that omit atTime (local HH:MM, padded).
function _clock(at) {
  var d = new Date(at * 1000)
  var h = d.getHours()
  var m = d.getMinutes()
  return (h < 10 ? "0" + h : String(h)) + ":" + (m < 10 ? "0" + m : String(m))
}

function _isObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v)
}

function _num(v) {
  if (typeof v === "number") return isFinite(v) ? v : null
  if (typeof v === "string" && v.trim() !== "") {
    var n = Number(v)
    return isFinite(n) ? n : null
  }
  return null
}

function _oneLine(v) {
  if (typeof v !== "string") return ""
  return v.replace(/\s+/g, " ").trim()
}

function _cleanId(v) {
  if (typeof v !== "string") return ""
  var s = v.trim()
  return /[\u0000-\u001f\u007f]/.test(s) ? "" : s
}

function _rowId(r, index) {
  var unit = _cleanId(r.unit)
  if (unit !== "") return unit
  var timer = _cleanId(r.timer)
  if (timer !== "") return timer
  var at = _num(r.at)
  return at === null ? "reminder-" + index : "reminder-" + at + "-" + index
}

function _rowTitle(r, minutes, message, label) {
  if (label !== "") return label
  if (message !== "") return message
  if (minutes > 0) return minutes + " min"
  return DEFAULT_TITLE
}

function _empty(error, data) {
  return { ok: false, error: error, rows: [], items: [], count: 0, nearest: null, data: data || null }
}

// Normalize a parsed `show --json` object. `rows` are pending items, nearest
// first; `items` also carries expired rows with a "past" status. Malformed
// entries are skipped. -> { ok, error, rows, items, count, nearest, data }.
function normalize(doc, now) {
  if (!_isObj(doc) || !Array.isArray(doc.reminders)) return _empty("Invalid reminder list", null)
  var t = _num(now)
  if (t === null) t = Date.now()

  var items = []
  var seen = {}
  for (var i = 0; i < doc.reminders.length; i++) {
    var r = doc.reminders[i]
    if (!_isObj(r)) continue
    var at = _num(r.at)
    if (at === null) continue
    var id = _rowId(r, i)
    if (id === "" || seen[id] === true) continue
    seen[id] = true

    var minutes = _num(r.minutes)
    minutes = minutes === null || minutes < 0 ? 0 : Math.floor(minutes)
    var message = _oneLine(r.message)
    var label = _oneLine(r.label)
    var title = _rowTitle(r, minutes, message, label)
    var pending = at * 1000 > t
    var atTime = _oneLine(r.atTime)
    if (atTime === "") atTime = _clock(at)
    var remainingSeconds = pending ? Math.max(1, Math.ceil((at * 1000 - t) / 1000)) : 0

    items.push({
      id: id,
      title: title,
      message: message,
      minutes: minutes,
      at: at,
      atTime: atTime,
      status: pending ? "pending" : "past",
      remainingSeconds: remainingSeconds
    })
  }
  items.sort(function (a, b) {
    if (a.at !== b.at) return a.at - b.at
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)
  })
  var rows = []
  for (var j = 0; j < items.length; j++) if (items[j].status === "pending") rows.push(items[j])
  return {
    ok: true, error: "", rows: rows, items: items,
    count: rows.length, nearest: rows.length > 0 ? rows[0] : null, data: doc
  }
}

// Parse the raw stdout of `omarchy-reminder show --json`, or an already parsed
// object. -> the normalize() result, with ok:false on bad input.
function parse(text, now) {
  var doc = text
  if (typeof text === "string") {
    try { doc = JSON.parse(text) } catch (e) { return _empty("Invalid reminder JSON", null) }
  }
  return normalize(doc, now)
}

// Positive whole minutes, canonicalized as a digit string ("05" -> "5").
function validateMinutes(value) {
  var s
  if (typeof value === "number") {
    if (!isFinite(value) || Math.floor(value) !== value) {
      return { ok: false, value: "", error: "Enter a whole number of minutes" }
    }
    s = String(value)
  } else if (typeof value === "string") {
    s = value.trim()
  } else {
    return { ok: false, value: "", error: "Enter a whole number of minutes" }
  }
  if (!/^[0-9]+$/.test(s)) return { ok: false, value: "", error: "Enter a whole number of minutes" }
  s = s.replace(/^0+/, "")
  if (s === "") return { ok: false, value: "", error: "Minutes must be greater than zero" }
  return { ok: true, value: s, error: "" }
}

// Optional bounded single-line message. Empty is allowed (CLI default text).
function validateMessage(value) {
  if (value === null || value === undefined) return { ok: true, value: "", error: "" }
  if (typeof value !== "string") return { ok: false, value: "", error: "Message must be text" }
  if (/[\r\n\u0000-\u001f\u007f]/.test(value)) {
    return { ok: false, value: "", error: "Message must be a single line" }
  }
  var s = value.trim()
  if (s.length > MAX_MESSAGE) {
    return { ok: false, value: "", error: "Message must be " + MAX_MESSAGE + " characters or fewer" }
  }
  return { ok: true, value: s, error: "" }
}

function validateCreate(minutes, message) {
  var m = validateMinutes(minutes)
  if (!m.ok) return { ok: false, minutes: "", message: "", error: m.error }
  var msg = validateMessage(message)
  if (!msg.ok) return { ok: false, minutes: m.value, message: "", error: msg.error }
  return { ok: true, minutes: m.value, message: msg.value, error: "" }
}

// CLI arguments after the command name, each a separate argv element; [] when
// invalid. The message always stays one argument.
function createArgs(minutes, message) {
  var v = validateCreate(minutes, message)
  if (!v.ok) return []
  return v.message === "" ? [v.minutes] : [v.minutes, v.message]
}

function createCommand(minutes, message) {
  var v = validateCreate(minutes, message)
  if (!v.ok) return { ok: false, command: [], minutes: "", message: "", error: v.error }
  var cmd = [COMMAND, v.minutes]
  if (v.message !== "") cmd.push(v.message)
  return { ok: true, command: cmd, minutes: v.minutes, message: v.message, error: "" }
}

function clearCommand() {
  return { ok: true, command: CLEAR_COMMAND.slice(), error: "" }
}

function overlayCommand() {
  return { ok: true, command: OVERLAY_COMMAND.slice(), error: "" }
}

function initial() {
  return {
    ok: false, loaded: false, error: "", rows: [], items: [],
    count: 0, nearest: null, data: null, generation: 0, pending: null
  }
}

function _state(state) {
  if (!_isObj(state) || !Array.isArray(state.rows)) return initial()
  var base = initial()
  for (var k in state) base[k] = state[k]
  if (!Array.isArray(base.items)) base.items = base.rows.slice()
  if (typeof base.generation !== "number" || !isFinite(base.generation)) base.generation = 0
  if (typeof base.count !== "number" || !isFinite(base.count)) base.count = base.rows.length
  if (base.nearest === undefined) base.nearest = base.rows.length > 0 ? base.rows[0] : null
  if (base.data === undefined) base.data = null
  if (base.pending === undefined) base.pending = null
  if (typeof base.ok !== "boolean") base.ok = false
  if (typeof base.loaded !== "boolean") base.loaded = false
  if (typeof base.error !== "string") base.error = ""
  return base
}

function _copy(state, changes) {
  var out = {}
  for (var k in state) out[k] = state[k]
  if (changes) for (var c in changes) out[c] = changes[c]
  return out
}

function _withError(state, error) {
  return _copy(state, { error: error })
}

// -> { state, request } where request is null when validation refuses the
// action. Accepted commands increment state.generation and set state.pending.
// Overlay never changes state; its request carries the current generation.
function request(state, action) {
  var st = _state(state)
  var a = typeof action === "string" ? { type: action } : (_isObj(action) ? action : {})
  var rawType = typeof a.type === "string" ? a.type : ""
  var type = rawType
  if (rawType === "list" || rawType === "show") type = "refresh"
  else if (rawType === "add") type = "create"
  else if (rawType === "clear-all") type = "clear"
  else if (rawType === "open-overlay") type = "overlay"

  if (type === "overlay") {
    return {
      state: st,
      request: { type: "overlay", command: OVERLAY_COMMAND.slice(), gen: st.generation }
    }
  }
  if (st.pending) return { state: _withError(st, "A reminder command is still running"), request: null }

  var req = null
  if (type === "refresh") {
    req = { type: "refresh", command: LIST_COMMAND.slice(), gen: 0 }
  } else if (type === "create") {
    var made = createCommand(a.minutes, a.message)
    if (!made.ok) return { state: _withError(st, made.error), request: null }
    req = {
      type: "create", command: made.command, gen: 0,
      minutes: made.minutes, message: made.message
    }
  } else if (type === "clear") {
    if (a.id !== undefined && a.id !== null && String(a.id) !== "") {
      return { state: _withError(st, "Reminders can only be cleared all at once"), request: null }
    }
    req = { type: "clear", command: CLEAR_COMMAND.slice(), gen: 0 }
  } else {
    return { state: _withError(st, "Unknown reminder action"), request: null }
  }

  var gen = st.generation + 1
  req.gen = gen
  return {
    state: _copy(st, { error: "", pending: req, generation: gen }),
    request: req
  }
}

function _result(res) {
  if (typeof res === "string") {
    return { ok: true, code: 0, stdout: res, stderr: "", error: "" }
  }
  if (!_isObj(res)) {
    return { ok: false, code: null, stdout: "", stderr: "", error: "No command result" }
  }
  var code = res.code !== undefined ? res.code
    : (res.exitCode !== undefined ? res.exitCode
      : (res.status !== undefined ? res.status : null))
  if (code !== null) {
    var n = Number(code)
    code = isFinite(n) ? n : null
  }
  var stdout = res.stdout !== undefined ? res.stdout : (res.text !== undefined ? res.text : "")
  var stderr = res.stderr !== undefined ? res.stderr : (res.errorOutput !== undefined ? res.errorOutput : "")
  var err = res.error
  if (err && typeof err === "object") err = err.message || String(err)
  err = typeof err === "string" ? err.trim() : (err ? String(err) : "")
  var ok = res.ok === false ? false : (res.ok === true ? true : (code === null ? true : code === 0))
  if (err !== "") ok = false
  var message = err
  if (!ok && message === "") {
    message = stderr.trim() || (code !== null ? "omarchy-reminder exited " + code : "omarchy-reminder failed")
  }
  return {
    ok: ok,
    code: code,
    stdout: stdout === null || stdout === undefined ? "" : String(stdout),
    stderr: stderr === null || stderr === undefined ? "" : String(stderr),
    error: ok ? "" : message
  }
}

// Apply a finished command's result. A stale request (generation mismatch) is
// ignored. Failed create/clear keeps rows and sets the real error. Successful
// create/clear returns the follow-up refresh request so the UI re-reads the
// authoritative list; the refreshed rows are the only rows ever shown.
function response(state, req, result, now) {
  var st = _state(state)
  if (!_isObj(req) || typeof req.type !== "string") {
    return { state: _withError(st, "Invalid reminder request"), request: null }
  }
  var r = _result(result)

  if (req.type === "overlay") {
    if (r.ok) return { state: st, request: null }
    return { state: _withError(st, r.error), request: null }
  }
  if (req.gen !== st.generation) return { state: st, request: null }
  var doneState = _copy(st, { pending: null })

  if (req.type === "refresh") {
    if (!r.ok) return { state: _copy(doneState, { ok: false, error: r.error }), request: null }
    var parsed = parse(r.stdout, now)
    if (!parsed.ok) return { state: _copy(doneState, { ok: false, error: parsed.error }), request: null }
    return {
      state: _copy(doneState, {
        ok: true, loaded: true, error: "",
        rows: parsed.rows, items: parsed.items, count: parsed.count,
        nearest: parsed.nearest, data: parsed.data
      }),
      request: null
    }
  }

  if (req.type === "create" || req.type === "clear") {
    if (!r.ok) return { state: _copy(doneState, { error: r.error }), request: null }
    return request(_copy(doneState, { error: "" }), { type: "refresh" })
  }

  return { state: _withError(st, "Unknown reminder request"), request: null }
}

// Callback runner: runCommand(argv, function(result) {...}). Applies the
// request, runs the CLI command, and runs any follow-up refresh before calling
// done({ state, request: null }). `now` is fixed for deterministic tests.
function perform(state, action, runCommand, done, now) {
  var first = request(state, action)
  var fixedNow = now === undefined ? Date.now() : now
  if (!first.request) {
    if (typeof done === "function") done({ state: first.state, request: null })
    return
  }

  function run(req, st) {
    var finished = false
    function reply(result) {
      if (finished) return
      finished = true
      var res = response(st, req, result, fixedNow)
      if (!res.request) {
        if (typeof done === "function") done({ state: res.state, request: null })
        return
      }
      run(res.request, res.state)
    }
    try {
      runCommand(req.command.slice(), reply)
    } catch (e) {
      reply({ ok: false, error: e && e.message ? e.message : String(e) })
    }
  }

  run(first.request, first.state)
}

// Entry-point badge data for the reminders row. `active` is false when empty.
function entry(state) {
  var st = _state(state)
  var n = st.count
  return {
    active: n > 0,
    count: n,
    label: n === 1 ? "1 reminder" : n + " reminders",
    nearest: st.nearest || null
  }
}

if (typeof module !== "undefined") {
  module.exports = {
    COMMAND: COMMAND,
    LIST_COMMAND: LIST_COMMAND,
    CLEAR_COMMAND: CLEAR_COMMAND,
    OVERLAY_COMMAND: OVERLAY_COMMAND,
    MAX_MESSAGE: MAX_MESSAGE,
    DEFAULT_TITLE: DEFAULT_TITLE,
    SUPPORTS_PER_ITEM_CLEAR: SUPPORTS_PER_ITEM_CLEAR,
    normalize: normalize,
    parse: parse,
    validateMinutes: validateMinutes,
    validateMessage: validateMessage,
    validateCreate: validateCreate,
    createArgs: createArgs,
    createCommand: createCommand,
    clearCommand: clearCommand,
    overlayCommand: overlayCommand,
    initial: initial,
    request: request,
    response: response,
    perform: perform,
    entry: entry
  }
}

// Pure calendar logic for the Island. ES5, no Qt types; node tests load it
// with require().
//
// Input: the events bin/island-calendar prints ({ id, title, start, end, url,
// allDay, location, description }, epoch ms). Timed events drive the compact
// countdown activity:
//   - starts within 10 minutes: ear countdown "in 8m"
//   - started less than 10 minutes ago (and not ended): ear "now"
//   - otherwise: a card-only row, "Title · 09:30"
// All-day events never become the timed countdown; they appear in Home's
// calendar column. `url` is kept only for an allowlisted https meeting link;
// the helper already filters, and this repeats the check because the root
// opens it with xdg-open. Event ids are the stable keys used by the alert's
// join and dismiss actions.

var PRIORITY = 40
var SOON_MS = 10 * 60 * 1000
var MAX_TITLE = 80
var MAX_LOCATION = 300
var MAX_DESCRIPTION = 4000
// Keep both lists in step with MEETING_HOSTS / SUFFIX_HOSTS in
// bin/island-calendar. SUFFIX_HOSTS also allow subdomains
// (us02web.zoom.us, acme.webex.com). Whereby and public Jitsi are exact hosts only.
var HOSTS = [
  "meet.google.com", "teams.microsoft.com", "teams.live.com",
  "zoom.us", "webex.com", "whereby.com", "meet.jit.si"
]
var SUFFIX_HOSTS = ["zoom.us", "webex.com"]
var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function _cp(code) {
  var c = code - 0x10000
  return String.fromCharCode(0xD800 + (c >> 10), 0xDC00 + (c & 0x3FF))
}
var GLYPHS = {
  calendar: _cp(0xF00ED)  // nf-md-calendar
}

function _validHost(host) {
  if (typeof host !== "string" || host.length === 0 || host.length > 253) return false
  var labels = host.split(".")
  if (labels.length < 2) return false
  for (var i = 0; i < labels.length; i++) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(labels[i])) return false
  }
  return true
}

// The URL when it is an allowlisted https meeting link, else "".
function meetingUrl(url) {
  if (typeof url !== "string") return ""
  // Reject whitespace, control characters, and backslashes (browsers read
  // "a\.zoom.us" as host "a").
  if (/[\s\u0000-\u001f\u007f\\]/.test(url)) return ""
  var m = /^https:\/\/([^\/?#]+)(?:[\/?#]|$)/i.exec(url)
  if (!m) return ""
  var authority = m[1]
  // The authority must be a plain hostname and optional port: no userinfo,
  // no percent escapes, no IPv6 brackets, no other characters a URL parser
  // might treat differently.
  if (!/^[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(authority)) return ""
  var host = authority
  var colon = authority.lastIndexOf(":")
  if (colon >= 0) {
    var port = Number(authority.slice(colon + 1))
    if (!(port >= 1 && port <= 65535)) return ""
    host = authority.slice(0, colon)
  }
  host = host.toLowerCase()
  if (!_validHost(host)) return ""
  for (var i = 0; i < HOSTS.length; i++) if (host === HOSTS[i]) return url
  for (var j = 0; j < SUFFIX_HOSTS.length; j++) {
    var s = "." + SUFFIX_HOSTS[j]
    if (host.length > s.length && host.slice(host.length - s.length) === s) return url
  }
  return ""
}

function _pad(n) {
  return n < 10 ? "0" + n : String(n)
}

// Local HH:MM for an epoch-ms time.
function clock(ms) {
  var d = new Date(ms)
  return _pad(d.getHours()) + ":" + _pad(d.getMinutes())
}

// Local midnight of the day containing ms. Built from calendar fields so DST
// days are 23 or 25 hours, not a fixed 24.
function startOfDay(ms) {
  var d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function addDays(dayStart, n) {
  var d = new Date(dayStart)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime()
}

function monthShort(ms) {
  return MONTHS[new Date(ms).getMonth()]
}

function year(ms) {
  return String(new Date(ms).getFullYear())
}

function monthLabel(ms) {
  return monthShort(ms) + " " + year(ms)
}

function _weekStart(value) {
  return Number(value) === 1 ? 1 : 0
}

// Week containing now: [{ key, weekday, day, start, today }]. weekStart 0 is
// Sunday (legacy default), 1 is Monday. It changes grouping only; each day's
// timestamp stays local midnight.
function week(now, weekStart) {
  var firstDow = _weekStart(weekStart)
  var today = startOfDay(now)
  var offset = (new Date(today).getDay() - firstDow + 7) % 7
  var first = addDays(today, -offset)
  var out = []
  for (var i = 0; i < 7; i++) {
    var start = addDays(first, i)
    out.push({
      key: start, weekday: WEEKDAYS[(firstDow + i) % 7], day: new Date(start).getDate(),
      start: start, today: start === today
    })
  }
  return out
}

// count consecutive weeks (default 4) starting with the week containing now.
function weeks(now, weekStart, count) {
  var n = typeof count === "number" && count >= 1 ? Math.floor(count) : 4
  var firstDow = _weekStart(weekStart)
  var today = startOfDay(now)
  var base = week(now, firstDow)[0].start
  var out = []
  for (var w = 0; w < n; w++) {
    var days = []
    for (var i = 0; i < 7; i++) {
      var start = addDays(base, w * 7 + i)
      days.push({
        key: start, weekday: WEEKDAYS[(firstDow + i) % 7], day: new Date(start).getDate(),
        start: start, today: start === today
      })
    }
    out.push(days)
  }
  return out
}

// Explicit half-open request range for the visible window: local midnight of
// the first day through local midnight after the last day.
function range(now, weekStart, count) {
  var list = weeks(now, weekStart, count)
  var start = list[0][0].start
  var end = addDays(list[list.length - 1][6].start, 1)
  return { start: start, end: end }
}

function _title(t) {
  var s = String(t === undefined || t === null ? "" : t).replace(/\s+/g, " ").trim()
  if (s === "") s = "Event"
  return s.length > MAX_TITLE ? s.slice(0, MAX_TITLE - 1) + "…" : s
}

function eventTitle(t) {
  return _title(t)
}

// Plain-text metadata: control characters removed, no markup interpretation.
function _plain(value, max, collapse) {
  if (typeof value !== "string") return ""
  var s = value.replace(/\r\n?/g, "\n")
  s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
  if (collapse) s = s.replace(/\s+/g, " ").trim()
  else s = s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim()
  if (max > 0 && s.length > max) s = s.slice(0, max - 1) + "…"
  return s
}

function _validEvent(e) {
  return !!e && typeof e === "object" &&
    typeof e.start === "number" && isFinite(e.start) &&
    typeof e.end === "number" && isFinite(e.end) && e.end > e.start
}

function _baseKey(e) {
  return [
    e.start, e.end, e.allDay ? 1 : 0, _title(e.title),
    typeof e.url === "string" ? e.url : "",
    _plain(e.location, MAX_LOCATION, true),
    _plain(e.description, MAX_DESCRIPTION, false)
  ].join("|")
}

// Stable key for an event. The helper supplies a unique id; events passed
// directly in tests fall back to a deterministic field key.
function eventKey(e) {
  if (!e || typeof e !== "object" || !_validEvent(e)) return ""
  if (typeof e.id === "string" && e.id !== "") return e.id
  return "ev-" + _baseKey(e)
}

// Normalize a source list into copies with unique ids, validated meeting
// links, boolean allDay, and plain-text metadata. Invalid rows are dropped.
function normalizeEvents(events) {
  if (!Array.isArray(events)) return []
  var out = []
  var used = {}
  for (var i = 0; i < events.length; i++) {
    var e = events[i]
    if (!_validEvent(e)) continue
    var copy = {
      title: _title(e.title),
      start: e.start,
      end: e.end,
      url: meetingUrl(e.url),
      allDay: !!e.allDay,
      location: _plain(e.location, MAX_LOCATION, true),
      description: _plain(e.description, MAX_DESCRIPTION, false),
      id: ""
    }
    var base = typeof e.id === "string" && e.id !== "" ? e.id : "ev-" + _baseKey(copy)
    var candidate = base
    var n = 1
    while (used[candidate]) {
      n++
      candidate = base + "#" + n
    }
    used[candidate] = true
    copy.id = candidate
    out.push(copy)
  }
  return out
}

// All events touching the local day [dayStart, next midnight), all-day first
// and then by start time and title. Events spanning several days appear on
// every day they cover. hideAllDay drops all-day rows for Home only; the
// source keeps them for the activity.
function eventsForDay(events, dayStart, hideAllDay) {
  if (!Array.isArray(events)) return []
  var dayEnd = addDays(dayStart, 1)
  var list = []
  for (var i = 0; i < events.length; i++) {
    var e = events[i]
    if (!_validEvent(e)) continue
    if (hideAllDay === true && e.allDay) continue
    if (e.end > dayStart && e.start < dayEnd) list.push(e)
  }
  list.sort(function (a, b) {
    if (!!a.allDay !== !!b.allDay) return a.allDay ? -1 : 1
    if (a.start !== b.start) return a.start - b.start
    return _title(a.title).localeCompare(_title(b.title))
  })
  return list
}

// "All-day" or "09:30 – 10:30" in local time.
function eventWhen(e) {
  if (e && e.allDay) return "All-day"
  if (!e || typeof e.start !== "number" || typeof e.end !== "number") return ""
  return clock(e.start) + " – " + clock(e.end)
}

// The next timed event to show: the earliest one that starts in the future or
// started less than 10 minutes ago, so a long block already under way never
// hides the next meeting. Only when there is none, the earliest event still
// under way. All-day events are excluded. null when nothing qualifies.
function next(events, now) {
  if (!Array.isArray(events)) return null
  var fresh = null
  var running = null
  for (var i = 0; i < events.length; i++) {
    var e = events[i]
    if (!_validEvent(e) || e.allDay) continue
    if (!(e.end > now)) continue
    if (now - e.start < SOON_MS) {
      if (fresh === null || e.start < fresh.start) fresh = e
    } else if (running === null || e.start < running.start) {
      running = e
    }
  }
  return fresh !== null ? fresh : running
}

// Validated join URL for an event (or raw URL string), else "".
function joinUrl(e) {
  if (typeof e === "string") return meetingUrl(e)
  return e && typeof e === "object" ? meetingUrl(e.url) : ""
}

// argv for xdg-open without a shell; null when the link is not allowlisted.
function joinArgv(e) {
  var url = joinUrl(e)
  return url === "" ? null : ["xdg-open", url]
}

// Pure action data for the next-event alert: join only when validated, and
// dismiss always keyed by the same stable event key.
function eventActions(e) {
  if (!e || typeof e !== "object" || !_validEvent(e)) return []
  var key = eventKey(e)
  if (key === "") return []
  var out = []
  var url = joinUrl(e)
  if (url !== "") out.push({ action: "join", key: key, url: url, argv: ["xdg-open", url] })
  out.push({ action: "dismiss", key: key })
  return out
}

// Plain-text detail view of one event. Missing fields are empty strings.
function eventDetail(e) {
  if (!e || typeof e !== "object" || !_validEvent(e)) {
    return {
      key: "", title: "", when: "", allDay: false, start: null, end: null,
      location: "", description: "", url: "", actions: []
    }
  }
  return {
    key: eventKey(e),
    title: _title(e.title),
    when: eventWhen(e),
    allDay: !!e.allDay,
    start: e.start,
    end: e.end,
    location: _plain(e.location, MAX_LOCATION, true),
    description: _plain(e.description, MAX_DESCRIPTION, false),
    url: joinUrl(e),
    actions: eventActions(e)
  }
}

// Alert lead rule: the event the countdown already tracks (next()) fires one
// transient alert once now is within SOON_MS of its start, or while it is
// already under way and not ended. Far-future events wait; all-day events never
// qualify because next() excludes them.
function alertDue(events, now) {
  var e = next(events, now)
  if (!e || e.allDay) return null
  if (!(e.end > now)) return null
  return e.start - now <= SOON_MS ? e : null
}

// Transient alert payload for one timed event. Built from eventActions(), so
// join only exists for an allowlisted URL and dismiss uses the raw
// Calendar.eventKey(event) that EventDetail dismissal also stores.
function eventAlert(e) {
  if (!e || typeof e !== "object" || !_validEvent(e) || e.allDay) return null
  var key = eventKey(e)
  if (key === "") return null
  return {
    kind: "calendar",
    key: key,
    title: _title(e.title),
    detail: eventWhen(e),
    glyph: GLYPHS.calendar,
    actions: eventActions(e)
  }
}

function activity(events, now) {
  var e = next(events, now)
  if (!e) return { id: "calendar", active: false, priority: PRIORITY, text: "", glyph: "", card: "", url: "", key: "" }
  var until = e.start - now
  var ear = ""
  if (until > 0 && until <= SOON_MS) ear = "in " + Math.ceil(until / 60000) + "m"
  else if (until <= 0 && -until < SOON_MS) ear = "now"
  var a = {
    id: "calendar", active: true, priority: PRIORITY,
    text: ear !== "" ? ear : (until <= 0 ? "now" : clock(e.start)),
    glyph: GLYPHS.calendar,
    card: _title(e.title) + " · " + clock(e.start),
    url: joinUrl(e),
    key: eventKey(e)
  }
  if (ear === "") a.cardOnly = true
  return a
}

if (typeof module !== "undefined") module.exports = {
  PRIORITY: PRIORITY, GLYPHS: GLYPHS, HOSTS: HOSTS, SUFFIX_HOSTS: SUFFIX_HOSTS,
  meetingUrl: meetingUrl, clock: clock, startOfDay: startOfDay, addDays: addDays,
  monthShort: monthShort, year: year, monthLabel: monthLabel, week: week,
  weeks: weeks, range: range, normalizeEvents: normalizeEvents,
  eventsForDay: eventsForDay, eventWhen: eventWhen, eventTitle: eventTitle,
  eventKey: eventKey, joinUrl: joinUrl, joinArgv: joinArgv,
  eventActions: eventActions, eventDetail: eventDetail,
  SOON_MS: SOON_MS, alertDue: alertDue, eventAlert: eventAlert,
  next: next, activity: activity
}

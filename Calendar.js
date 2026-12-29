// Pure calendar logic for the Island. ES5, no Qt types; node tests load it
// with require().
//
// Input: the events bin/island-calendar prints ({ title, start, end, url,
// allDay }, epoch ms). Timed events drive the compact countdown activity:
//   - starts within 10 minutes: ear countdown "in 8m"
//   - started less than 10 minutes ago (and not ended): ear "now"
//   - otherwise: a card-only row, "Title · 09:30"
// All-day events never become the timed countdown; they appear in Home's
// calendar column. `url` is kept only for an https Zoom, Google Meet or
// Microsoft Teams link; the helper already filters, and this repeats the
// check because the root opens it with xdg-open.

var PRIORITY = 40
var SOON_MS = 10 * 60 * 1000
var MAX_TITLE = 80
// Keep both lists in step with MEETING_HOSTS / SUFFIX_HOSTS in
// bin/island-calendar. SUFFIX_HOSTS also allow subdomains (us02web.zoom.us).
var HOSTS = ["meet.google.com", "teams.microsoft.com", "teams.live.com", "zoom.us"]
var SUFFIX_HOSTS = ["zoom.us"]
var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function _cp(code) {
  var c = code - 0x10000
  return String.fromCharCode(0xD800 + (c >> 10), 0xDC00 + (c & 0x3FF))
}
var GLYPHS = {
  calendar: _cp(0xF00ED)  // nf-md-calendar
}

// The URL when it is an allowlisted https meeting link, else "".
function meetingUrl(url) {
  if (typeof url !== "string") return ""
  var m = /^https:\/\/([^\/?#]+)(?:[\/?#]|$)/i.exec(url)
  // The authority must be a plain hostname (and optional port): no userinfo,
  // no backslash (browsers read "a\.zoom.us" as host "a"), no escapes.
  if (!m || /[\s\\]/.test(url)) return ""
  var authority = m[1].toLowerCase()
  if (!/^[a-z0-9.-]+(:[0-9]+)?$/.test(authority)) return ""
  var host = authority.replace(/:\d+$/, "")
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

// Sun-Sat week containing now: [{ key, weekday, day, start, today }].
function week(now) {
  var today = startOfDay(now)
  var weekStart = addDays(today, -new Date(today).getDay())
  var out = []
  for (var i = 0; i < 7; i++) {
    var start = addDays(weekStart, i)
    out.push({
      key: start, weekday: WEEKDAYS[i], day: new Date(start).getDate(),
      start: start, today: start === today
    })
  }
  return out
}

function _title(t) {
  var s = String(t === undefined || t === null ? "" : t).replace(/\s+/g, " ").trim()
  if (s === "") s = "Event"
  return s.length > MAX_TITLE ? s.slice(0, MAX_TITLE - 1) + "…" : s
}

// All events touching the local day [dayStart, next midnight), all-day first
// and then by start time and title. Events spanning several days appear on
// every day they cover.
function eventTitle(t) {
  return _title(t)
}

function eventsForDay(events, dayStart) {
  if (!Array.isArray(events)) return []
  var dayEnd = addDays(dayStart, 1)
  var list = []
  for (var i = 0; i < events.length; i++) {
    var e = events[i]
    if (!e || typeof e.start !== "number" || typeof e.end !== "number") continue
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
    if (!e || e.allDay || typeof e.start !== "number" || typeof e.end !== "number") continue
    if (!(e.end > now)) continue
    if (now - e.start < SOON_MS) {
      if (fresh === null || e.start < fresh.start) fresh = e
    } else if (running === null || e.start < running.start) {
      running = e
    }
  }
  return fresh !== null ? fresh : running
}

function activity(events, now) {
  var e = next(events, now)
  if (!e) return { id: "calendar", active: false, priority: PRIORITY, text: "", glyph: "", card: "", url: "" }
  var until = e.start - now
  var ear = ""
  if (until > 0 && until <= SOON_MS) ear = "in " + Math.ceil(until / 60000) + "m"
  else if (until <= 0 && -until < SOON_MS) ear = "now"
  var a = {
    id: "calendar", active: true, priority: PRIORITY,
    text: ear !== "" ? ear : (until <= 0 ? "now" : clock(e.start)),
    glyph: GLYPHS.calendar,
    card: _title(e.title) + " · " + clock(e.start),
    url: meetingUrl(e.url)
  }
  if (ear === "") a.cardOnly = true
  return a
}

if (typeof module !== "undefined") module.exports = {
  PRIORITY: PRIORITY, GLYPHS: GLYPHS, HOSTS: HOSTS, SUFFIX_HOSTS: SUFFIX_HOSTS,
  meetingUrl: meetingUrl, clock: clock, startOfDay: startOfDay, addDays: addDays,
  monthShort: monthShort, year: year, monthLabel: monthLabel, week: week,
  eventsForDay: eventsForDay, eventWhen: eventWhen, eventTitle: eventTitle,
  next: next, activity: activity
}

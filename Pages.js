// The expanded card's pages: which tabs show and which page a request opens.
// ES5, no Qt types; node tests load it with require().
//
// avail = { messages, shelf, calendar, reminders, recording }: the page's feature
// is on and available. Home, Calendar, Reminders, Timer, System and Settings
// always exist. Home is the wide Boring-style overview (player, calendar,
// shortcuts) whether or not media is playing. Screen Recording joins the page
// set only while a recording is active.

var PAGE_IDS = ["music", "messages", "shelf", "settings"]
// Timer and Screen Recording have their own DynamicNotch surfaces; Calendar
// and Reminders are subpages (Home -> Calendar -> Reminders); System opens from
// the Home battery or Settings System Controls. All are reachable pages but
// never tab chips in the utility header.
var EXTRA_IDS = ["timer", "recording", "calendar", "reminders", "system"]
var CHIP_IDS = PAGE_IDS
var LABELS = { music: "Home", messages: "Messages", shelf: "Shelf", settings: "Settings", timer: "Timer", recording: "Screen Recording", calendar: "Calendar", reminders: "Reminders", system: "System" }
var ICONS = { music: "home", messages: "messages", shelf: "shelf", settings: "settings", timer: "timer", recording: "record", calendar: "calendar", reminders: "timer", system: "settings" }
var ALWAYS = { music: true, settings: true, timer: true, calendar: true, reminders: true, system: true }

function exists(id, avail) {
  if (ALWAYS[id] === true) return true
  return !!avail && avail[id] === true
}

// Page id, with the old "now" and "home" aliases for Home; "" when unknown.
function normalize(id) {
  var s = String(id === null || id === undefined ? "" : id)
  if (s === "now" || s === "home") return "music"
  return PAGE_IDS.indexOf(s) >= 0 || EXTRA_IDS.indexOf(s) >= 0 ? s : ""
}

function label(id) { return LABELS[id] || "" }
function icon(id) { return ICONS[id] || "open" }

// The tabs to draw, in fixed order. `live` and `current` are accepted for
// compatibility with callers; tabs never reorder.
function chips(avail, live, current) {
  var out = []
  for (var i = 0; i < CHIP_IDS.length; i++) if (exists(CHIP_IDS[i], avail)) out.push(CHIP_IDS[i])
  return { chips: out, more: [] }
}

// The page to show for a request: the requested page when it exists, else
// the first available page (Settings never disappears).
function reachable(id, avail) {
  var p = normalize(id)
  if (p !== "" && exists(p, avail)) return p
  var list = [ "music", "messages", "shelf", "settings" ]
  for (var i = 0; i < list.length; i++) if (exists(list[i], avail)) return list[i]
  return "settings"
}

if (typeof module !== "undefined") module.exports = {
  PAGE_IDS: PAGE_IDS, normalize: normalize, label: label, icon: icon,
  chips: chips, reachable: reachable, exists: exists
}

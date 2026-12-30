// Pure System statistics logic for the Island. ES5, no Qt types.
//
// Consumes the JSON snapshot from bin/island-system-stats. Every metric is
// { available, value, unit, reason }; presentation hides unavailable fields
// instead of inventing zeros. CPU/memory graph samples stay in a bounded
// in-memory series owned by the visible System page.

var DEFAULT_SERIES_LIMIT = 60

function _isNum(v) {
  return typeof v === "number" && isFinite(v)
}

function _trimNumber(v, digits) {
  var scale = Math.pow(10, digits)
  var rounded = Math.round(v * scale) / scale
  if (rounded === 0) rounded = 0
  return String(rounded)
}

function formatPercent(v) {
  if (!_isNum(v)) return ""
  return _trimNumber(v, 1) + "%"
}

function formatPower(w) {
  if (!_isNum(w)) return ""
  var rounded = Math.round(w * 10) / 10
  if (rounded === 0) rounded = 0
  return rounded.toFixed(1) + " W"
}

function formatDuration(seconds) {
  if (!_isNum(seconds) || seconds <= 0) return ""
  var total = Math.round(seconds)
  if (total < 60) return total + "s"
  var minutes = Math.round(total / 60)
  var h = Math.floor(minutes / 60)
  var m = minutes % 60
  if (h > 0) return m > 0 ? h + "h " + m + "m" : h + "h"
  return m + "m"
}

function formatBytes(bytes) {
  if (!_isNum(bytes) || bytes < 0) return ""
  var units = ["B", "KiB", "MiB", "GiB", "TiB"]
  var value = bytes
  var index = 0
  while (value >= 1024 && index < units.length - 1) {
    value = value / 1024
    index++
  }
  if (index === 0) return Math.round(value) + " B"
  return _trimNumber(value, 1) + " " + units[index]
}

// powerprofilesctl `list` and `get` output -> profile facts. A backend whose
// reported drivers are all "placeholder" keeps its current string but is not
// switchable.
function parsePowerProfilesctl(listText, getText) {
  var list = typeof listText === "string" ? listText : ""
  var get = typeof getText === "string" ? getText : ""
  var lines = list.split(/\r?\n/)
  var profiles = []
  var drivers = []
  var starCurrent = ""
  var profileRe = /^\s*(\*)?\s*([A-Za-z0-9][A-Za-z0-9_.-]*):\s*$/
  var driverRe = /^\s+[A-Za-z0-9_]*Driver:\s*(\S.*?)\s*$/
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].replace(/\s+$/, "")
    var pm = profileRe.exec(line)
    if (pm) {
      var name = pm[2]
      if (profiles.indexOf(name) < 0) profiles.push(name)
      if (pm[1] === "*") starCurrent = name
      continue
    }
    var dm = driverRe.exec(line)
    if (dm) {
      var value = dm[1].replace(/^\s+|\s+$/g, "")
      if (value) drivers.push(value)
    }
  }
  var listAvailable = profiles.length > 0
  var placeholder = null
  if (listAvailable) {
    placeholder = drivers.length > 0
    for (var d = 0; d < drivers.length; d++) {
      if (drivers[d].toLowerCase() !== "placeholder") placeholder = false
    }
  }
  var current = ""
  var getLines = get.split(/\r?\n/)
  for (var g = 0; g < getLines.length; g++) {
    var candidate = getLines[g].replace(/^\s+|\s+$/g, "")
    if (!candidate) continue
    if (/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(candidate)) current = candidate
    break
  }
  if (!current && starCurrent) current = starCurrent
  return {
    listAvailable: listAvailable,
    placeholder: placeholder,
    profiles: profiles,
    current: current,
    currentFromList: starCurrent
  }
}

// Helper snapshot.powerProfiles -> UI facts. Switches are shown only for a
// real backend; a reported current profile remains visible either way.
function powerProfileModel(powerProfiles) {
  var pp = powerProfiles || {}
  var current = ""
  if (pp.current && pp.current.available === true && typeof pp.current.value === "string")
    current = pp.current.value
  var profiles = []
  if (pp.profiles && pp.profiles.available === true && Array.isArray(pp.profiles.values)) {
    for (var i = 0; i < pp.profiles.values.length; i++) {
      if (typeof pp.profiles.values[i] === "string" && pp.profiles.values[i] !== "")
        profiles.push(pp.profiles.values[i])
    }
  }
  var placeholder = pp.placeholder === true
  var available = pp.available === true || current !== "" || profiles.length > 0
  var showSwitches = pp.switchable === true && !placeholder && profiles.length > 0
  return {
    available: available,
    placeholder: placeholder,
    showSwitches: showSwitches,
    current: current,
    currentText: current,
    profiles: profiles,
    state: typeof pp.state === "string" ? pp.state : ""
  }
}

// Battery snapshot -> visible fact rows. Unavailable/malformed fields are
// omitted, and each fact key appears once even when multiple sources agreed.
function batteryRows(battery) {
  var rows = []
  if (!battery || battery.available !== true) return rows
  var fields = battery.fields
  if (!fields || typeof fields !== "object") return rows
  var seen = {}
  function add(key, label, text) {
    if (seen[key] || text === "") return
    seen[key] = true
    rows.push({ key: key, label: label, text: text })
  }
  var f = fields.percent
  if (f && f.available === true && _isNum(f.value) && f.value >= 0 && f.value <= 100)
    add("percent", "Charge", formatPercent(f.value))
  f = fields.status
  if (f && f.available === true && typeof f.value === "string" && f.value !== "")
    add("status", "State", f.value)
  f = fields.chargePower
  if (f && f.available === true && _isNum(f.value))
    add("chargePower", "Power", formatPower(f.value))
  f = fields.timeRemaining
  if (f && f.available === true && _isNum(f.value) && f.value > 0) {
    var label = f.direction === "toFull" ? "Time to full" : "Time remaining"
    add("timeRemaining", label, formatDuration(f.value))
  }
  f = fields.health
  if (f && f.available === true && _isNum(f.value) && f.value > 0 && f.value <= 100)
    add("health", "Health", formatPercent(f.value))
  f = fields.cycles
  if (f && f.available === true && _isNum(f.value) && f.value >= 0)
    add("cycles", "Cycles", String(Math.round(f.value)))
  return rows
}

function initialSeries(limit) {
  var n = _isNum(limit) && limit > 0 ? Math.floor(limit) : DEFAULT_SERIES_LIMIT
  return { limit: n, cpu: [], memory: [] }
}

function _seriesValue(snapshot, kind) {
  if (!snapshot || typeof snapshot !== "object") return null
  if (kind === "cpu") {
    var cpu = snapshot.cpu
    if (cpu && cpu.usage && cpu.usage.available === true && _isNum(cpu.usage.value))
      return cpu.usage.value
    return null
  }
  var mem = snapshot.memory
  if (mem && mem.fields && mem.fields.percent && mem.fields.percent.available === true &&
      _isNum(mem.fields.percent.value))
    return mem.fields.percent.value
  return null
}

// Append one snapshot to the bounded visible-page series. Unavailable metrics
// stay as null gaps instead of fake zeros.
function appendSample(series, snapshot) {
  var base = series && _isNum(series.limit) && series.limit > 0 ? series : initialSeries()
  var limit = Math.floor(base.limit)
  var timestamp = snapshot && _isNum(snapshot.timestamp) ? snapshot.timestamp : 0
  var cpu = (Array.isArray(base.cpu) ? base.cpu : []).slice()
  var memory = (Array.isArray(base.memory) ? base.memory : []).slice()
  cpu.push({ t: timestamp, value: _seriesValue(snapshot, "cpu") })
  memory.push({ t: timestamp, value: _seriesValue(snapshot, "memory") })
  while (cpu.length > limit) cpu.shift()
  while (memory.length > limit) memory.shift()
  return { limit: limit, cpu: cpu, memory: memory }
}

function resetSeries(series) {
  return initialSeries(series && _isNum(series.limit) ? series.limit : DEFAULT_SERIES_LIMIT)
}

if (typeof module !== "undefined") {
  module.exports = {
    DEFAULT_SERIES_LIMIT: DEFAULT_SERIES_LIMIT,
    formatPercent: formatPercent,
    formatPower: formatPower,
    formatDuration: formatDuration,
    formatBytes: formatBytes,
    parsePowerProfilesctl: parsePowerProfilesctl,
    powerProfileModel: powerProfileModel,
    batteryRows: batteryRows,
    initialSeries: initialSeries,
    appendSample: appendSample,
    resetSeries: resetSeries
  }
}

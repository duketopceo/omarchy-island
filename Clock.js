// Compact notch clock. Pure ES5: the notch runs while the shell's own bar
// clock is hidden behind the camera cutout or removed from the bar layout.
// Minute-precision on purpose; Island.qml already ticks at each minute edge.

var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

function pad2(n) { return n < 10 ? "0" + n : String(n) }

// 12-hour clock without AM/PM, so the full time fits one notch ear.
function time(d) {
  var h = Number(d.getHours()) % 12
  return (h === 0 ? 12 : h) + ":" + pad2(Number(d.getMinutes()))
}

// Short weekday plus day number, e.g. "Mon 28".
function date(d) {
  return DAYS[Number(d.getDay())] + " " + Number(d.getDate())
}

if (typeof module !== "undefined") module.exports = { time: time, date: date }

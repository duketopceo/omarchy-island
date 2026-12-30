// Settings page groups. ES5; every toggle, choice and numeric stepper appears exactly once.
var GROUPS = [
  { id: "activities", title: "Activities", toggles: [
    { key: "alerts", label: "Alerts" }, { key: "messages", label: "Messages (Blip)" }
  ] },
  { id: "appearance", title: "Appearance", toggles: [
    { key: "sansFont", label: "Sans font" }, { key: "edgeLight", label: "Edge light" }
  ], steppers: [
    { key: "openDelay", label: "Open delay", unit: "ms", from: 0, to: 600, step: 10 },
    { key: "closeDelay", label: "Close delay", unit: "ms", from: 50, to: 1500, step: 50 },
    { key: "animationScale", label: "Animation scale", unit: "%", from: 0, to: 200, step: 10 }
  ] },
  { id: "media", title: "Media", toggles: [
    { key: "media", label: "Media" }, { key: "webArt", label: "Web album art" },
    { key: "lyrics", label: "Lyrics (opt-in)" }
  ] },
  { id: "calendar", title: "Calendar", toggles: [
    { key: "calendar", label: "Calendar" }, { key: "reminders", label: "Reminders" },
    { key: "hideAllDay", label: "Hide all-day on Home" }
  ], choices: [
    { key: "weekStart", label: "Week starts", options: [
      { value: 1, label: "Monday" }, { value: 0, label: "Sunday" }
    ] }
  ] },
  { id: "shelf", title: "Shelf", toggles: [
    { key: "shelf", label: "Shelf" },
    { key: "shelfPersist", label: "Keep shelf across restarts" },
    { key: "shelfReverse", label: "Reverse shelf order" }
  ] },
  { id: "system", title: "System", toggles: [
    { key: "hud", label: "Volume HUD" }, { key: "charging", label: "Charging" },
    { key: "privacy", label: "Privacy dots" }, { key: "bluetooth", label: "Bluetooth" },
    { key: "driveActivity", label: "Drive activity" }, { key: "vpnActivity", label: "VPN activity" }
  ] }
]
var TOGGLE_DEFAULTS = { lyrics: false, hideAllDay: false, shelfPersist: true, shelfReverse: false }
function defaultFor(key) { return Object.prototype.hasOwnProperty.call(TOGGLE_DEFAULTS, key) ? TOGGLE_DEFAULTS[key] : true }
function choiceDefault(key) { return key === "weekStart" ? 1 : 0 }
if (typeof module !== "undefined") module.exports = { GROUPS: GROUPS, defaultFor: defaultFor, choiceDefault: choiceDefault }

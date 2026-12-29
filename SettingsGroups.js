// The Settings page's sections. ES5, no Qt types.
// One source for section order and toggle membership: every toggle key appears
// in exactly one group, and every key is a boolean default in Settings.js.
//
// `helper` is optional caption text drawn under the group's rows.

var GROUPS = [
  { id: "activities", title: "Activities", toggles: [
    { key: "media", label: "Media" },
    { key: "charging", label: "Charging" },
    { key: "hud", label: "Volume HUD" },
    { key: "privacy", label: "Privacy dots" },
    { key: "bluetooth", label: "Bluetooth" },
    { key: "calendar", label: "Calendar" },
    { key: "reminders", label: "Reminders" },
    { key: "alerts", label: "Alerts" }
  ] },
  { id: "pages", title: "Pages", toggles: [
    { key: "messages", label: "Messages (Blip)" },
    { key: "shelf", label: "Shelf" }
  ] },
  { id: "appearance", title: "Appearance", toggles: [
    { key: "sansFont", label: "Sans font" },
    { key: "edgeLight", label: "Edge light" }
  ] }
]

// Keys whose toggles fall back to ON when no settings object is loaded yet.
function defaultFor(key) { return true }

if (typeof module !== "undefined") {
  module.exports = { GROUPS: GROUPS, defaultFor: defaultFor }
}

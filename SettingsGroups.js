// Settings page groups. ES5; every toggle appears exactly once.
var GROUPS = [
  { id: "activities", title: "Activities", toggles: [
    { key: "alerts", label: "Alerts" }, { key: "messages", label: "Messages (Blip)" }
  ] },
  { id: "appearance", title: "Appearance", toggles: [
    { key: "sansFont", label: "Sans font" }, { key: "edgeLight", label: "Edge light" }
  ] },
  { id: "media", title: "Media", toggles: [
    { key: "media", label: "Media" }, { key: "webArt", label: "Web album art" }
  ] },
  { id: "calendar", title: "Calendar", toggles: [
    { key: "calendar", label: "Calendar" }, { key: "reminders", label: "Reminders" }
  ] },
  { id: "shelf", title: "Shelf", toggles: [
    { key: "shelf", label: "Shelf" }
  ] },
  { id: "system", title: "System", toggles: [
    { key: "hud", label: "Volume HUD" }, { key: "charging", label: "Charging" },
    { key: "privacy", label: "Privacy dots" }, { key: "bluetooth", label: "Bluetooth" }
  ] }
]
function defaultFor(key) { return true }
if (typeof module !== "undefined") module.exports = { GROUPS: GROUPS, defaultFor: defaultFor }

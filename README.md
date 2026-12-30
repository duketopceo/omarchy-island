# Island

A MacBook-style notch for Omarchy. One black body sits over the built-in camera
cutout, shows live activity in its ears, and opens a wide Boring-style Home on
hover or click. Home carries the real player with opt-in lyrics, the calendar
column, reminders entry, shortcuts, battery and Blip messages. Timer, screen
recording, Messages, Shelf, Calendar, Reminders and Settings are real surfaces
behind it.

Version 0.9.0. This is clean-room QML for Omarchy. Boring Notch and DynamicNotch
were read as behavioral and layout references only; no upstream source is
included.

## Install and reload

Island is a service plugin, not a bar widget.

```sh
cd ~/.config/omarchy/plugins/io.github.duketopceo.island
omarchy plugin validate .
omarchy restart shell
qs -p /usr/share/omarchy/shell ipc call island state
```

`shell.json` must contain a plugins entry with id
`io.github.duketopceo.island`. The plugin is `keepLoaded`; QML and JS edits need
a shell restart.

Backups live outside the plugin directory:
`~/Downloads/claude/island-backup-0.8.0/` and
`~/Downloads/claude/island-backup-0.9.0-pre-home/`.

## Shape and motion

- The compact body is flush with the top edge and centered at the screen's
  true center. On the built-in notched display the camera cutout is 186 x 32
  logical px.
- Idle and media use 334 px compact width on the built-in panel: the cutout
  plus ears holding the clock, date or artwork and equalizer. Right content
  keeps a 16 px trailing inset. Other activities grow the ears from the same
  cutout, clamped in `Notch.js`. A screen with no cutout gets a capsule.
- Hover or click opens the body. Default hover delays are 300 ms open and
  100 ms close.
- One primary activity drives the compact body. A second live activity gets a
  detached 30 px capsule offset 8 px from the body (right, left or below,
  whichever fits without overlap) with its minimal descriptor (`Activity.js`).
  Clicking the bubble promotes that activity to primary and opens its surface
  or page. The bubble hides while the card is open or the screen is
  fullscreen.
- **Home** is 720 x 224 inside the body. On a notched panel the body starts at
  32 px compact height, so the card includes the inert camera band above its
  content.
- **Utility pages** are 640 px wide and 190–420 px tall, sized to content.
  Calendar and Reminders use a fixed 344 px card height; Shelf is measured
  from its rows. Messages and Shelf use the
  shared 4 px grid from `Layout.js`.
- **Timer setup** is 362 x 167, running Timer 372 x 92, and screen recording
  332 x 92 on the built-in panel. Each stays clamped to the screen width.
- The compact body, alerts and card share one spring-driven outline.
  Interrupted motion continues from its current value and velocity.
- The card and alerts hide while a real fullscreen window is on that screen.
- Card gestures: a horizontal swipe on a media surface skips next/previous
  only when the player advertises that capability; a downward swipe on the open
  card dismisses it. Sliders, scroll areas and controls claim their drag first,
  so seeking, lyric scrolling, calendar scrolling and swipe-able controls never
  skip or dismiss. Drag feedback and motion presets follow the `animationScale`
  setting.

## Home overview

Home replaces the old media-only page and empty idle panel. It is the default
open surface and has three regions under the notch band.

### Header

- Left: **Home** selected, **Shelf** when the shelf is enabled, and **Messages**
  when Blip is enabled and readable. The Messages icon carries a red unread
  badge, capped at `9+`.
- Right: **Reminders** when reminders are enabled with the live pending count,
  **Timer**, **Record** (a red square while recording is active), **Settings**,
  and the real battery percentage and gauge. Battery stays hidden until a real
  reading has been seen. Reminders opens the Reminders subpage rather than a
  top-level chip.
- Unavailable controls are disabled. No decorative buttons open dead actions.

### Left: player or quick actions

- With a live player: 112 px rounded art, centered title, artist and player
  identity, and `MediaControls`. The controls render elapsed and total time and
  a real progress scrubber when the player reports position support and a
  positive length, plus previous, play/pause and next buttons only when the
  player advertises each capability. Shuffle, repeat and playback-rate controls
  appear only when the player reports them; every click calls
  `act("media", ...)`, which writes through `MediaSource` to MPRIS. Seeking
  sends the absolute clamped position. There is no favorite button; MPRIS has
  no interoperable favorite operation.
- The headphones button opens the audio output picker.
- With `lyrics` on and a track that produces lyrics view state,
  `MediaLyricsView` renders in the same Home grid beneath the controls. Synced
  lyrics show the active line plus previous/next context; static lyrics use a
  clipped, scrollable plain-text pane; loading, no-match and unavailable states
  show their real message. Unsynced text is plain text, and the UI never invents
  lines. The lyric height shortens the track stack while staying inside the
  720 x 224 Home footprint. With lyrics off or empty, the original spacing is
  kept.
- The **Output** picker replaces the card with a rounded overlay listing real
  PipeWire sinks from `bin/island-audio`. The current sink has a check mark.
  Choosing one calls `pactl set-default-sink`; closing or choosing returns to
  Home.
- With nothing playing: **Nothing playing** and a 2 x 2 quick-action grid for
  Timer, Record/Stop REC, Messages with unread count, and Shelf. Record is
  enabled only when `omarchy-capture-screenrecording` is present or a recording
  is already active; Messages and Shelf follow their settings and data.

### Right: calendar

- The 216 x 144 column is `CalendarHomePanel`. It shows the selected short
  month and year, a week strip starting on Monday or Sunday from `weekStart`,
  today in accent blue, and the selected day in a filled blue circle. Previous
  and next arrows browse weeks through `CalendarSource`; the calendar glyph
  opens the full Calendar page.
- Clicking a day selects it and lists that day's events. Event rows use the
  media tint for the leading bar and show the real title and time. All-day
  events sort before timed events. Long titles elide on one line. Three 30 px
  rows fit without clipping; the list scrolls with pointer motion when more
  events exist.
- Clicking an event opens the inline `EventDetail` with real title, time,
  location and plain-text description. Meeting links on the allowlist open
  through `xdg-open`; dismiss records the event key through `CalendarSource` and
  `Alert.dismiss`, so the alert is not shown again. Unsupported links are
  rejected without opening a browser.
- Empty states: `No events today`, `No events`, and `Enjoy your free time!`.
- `hideAllDay` filters all-day entries on Home only; the full Calendar page
  retains them.
- Data comes from `bin/island-calendar`, which merges `khal`, `gcalcli`, and
  Evolution Data Server. `CalendarSource` requests the current and next three
  weeks with the configured week start and follows browsed weeks while the
  card is open. Closing the card resets the source to today so a browsed week
  never leaks into the calendar activity or alert. The `calendar` setting gates
  the poll, Home column and calendar alert.
- When `calendar` is off, the Home column and Calendar page show their off
  state rather than stale events.

## Pages and surfaces

| Surface | What it shows |
|---|---|
| Home | Media controls with opt-in lyrics or idle quick actions, output picker, calendar column, reminders entry, battery and shortcuts. |
| Timer | DynamicNotch ruler setup, drag and wheel duration control, real Start Timer / Resume / Stop actions, completion notification and sound. A running timer drives the compact timer ear. |
| Screen Recording | Real active recording state and elapsed time, with Stop. Never shown as a live surface unless Omarchy's recorder reports an active pid. |
| Messages (Blip) | Unread summary, Open Blip, two-column chat tiles with initials or avatars, names and unread badges. Clicking a tile opens that chat in Blip. |
| Shelf | Files dropped on the island, optional persistent storage across restarts, reverse ordering, multi-select actions, open, show in folder, copy path and remove. |
| Calendar | Four-week calendar page with previous/next/today navigation, day selection, event list and EventDetail with join and dismiss actions. A Reminders button opens the reminders subpage. |
| Reminders | Pending `omarchy-reminder` list with create, clear-all, open-native-overlay and refresh actions, busy/error state and empty state. |
| Settings | Grouped Activities, Appearance, Media, Calendar, Shelf and System controls. |

`Pages.js` fixes utility chip order: Home, Messages, Shelf, Settings. Home and
Settings always exist; Timer, Calendar and Reminders are always reachable pages
but are never chips. Calendar opens from the Home calendar panel; Reminders
opens from the Home reminders entry or the Calendar page header. Messages
requires the setting and readable Blip state. Shelf requires the setting.
Screen Recording joins the page set only while recording is active. Tabs are
frozen while the card is open. Unknown or hidden IPC requests fall back to the
first available page.

## Blip integration

The Messages page and Home messages controls are controlled by `messages` (on
by default).

- Reads `~/.local/state/blip/state.json` read-only.
- Never reads message bodies. Uses unread counts, chat handles, group
  participant names and mute state.
- Rows use the contact when known, otherwise the last four digits of the
  number. Unread totals are real counts, not halved duplicate rows.
- The unread total drives the compact indicator, the Home header badge and the
  idle Messages tile count.
- **Open Blip** toggles the `nixfred.blip` shell panel.
- Clicking a chat calls Blip's `notified` IPC with a sanitized chat id; an id
  Blip rejects falls back to opening Blip.

## Calendar details and meeting links

- `CalendarSource` owns the helper poll, four-week range, week navigation and
  event activity. It accepts only finite, allowlisted meeting URLs (Google
  Meet, Zoom, Jitsi/Jitsi Meet and configured common hosts via `Calendar.js`)
  and launches them through `xdg-open` detached from the shell.
- `CalendarPage` opens the event named by the card's `focusEvent` when reached
  from an activity or bubble, and `Back` closes an open detail before returning
  Home. Dismissing an event records its key in the shared alert model.
- The compact calendar activity reflects the event in the current source window
  while the card is open; closing the card resets week state.

## Reminders details

- The pending list is read only from `omarchy-reminder show --json`; raw timer
  unit files are never parsed.
- Creating validates positive whole minutes and an optional single-line message
  of at most 200 characters, then invokes `omarchy-reminder <minutes> [message]`
  as a fixed argv command and re-reads the list.
- Clear all invokes `omarchy-reminder clear` (the CLI has no per-item cancel),
  then re-reads. Open overlay invokes `omarchy-reminder -i`.
- While busy, refresh/create/clear actions are disabled; CLI failures show the
  real error and never invent optimistic rows.
- The nearest pending reminder remains the compact activity. The Home entry and
  Calendar page button show the pending count from the same `ReminderSource`
  poll, with page refresh after create/clear.
- The Reminders page Back button returns to Calendar when opened from Calendar,
  otherwise Home.

## Shelf details

- `ShelfPage` keeps its existing card interface and calls `Island` shelf
  wrappers, which forward to `ShelfSource`.
- Dropped file URLs only are accepted. `shelfPersist` enables the helper-backed
  store through `bin/island-shelf` so items survive restarts; when off, entries
  remain in memory for one hour. `shelfReverse` reverses row order.
- Multiple selection supports open-many, copy-paths and remove-many; single
  rows still open, show in folder, copy path and remove. Paths are copied as
  paths, never file contents.
- The card opening refreshes the shelf. Busy, loading, loaded and helper error
  state are exposed by `Island`/`state`; helper failures are shown rather than
  replaced with fake rows. No file is copied into the shelf.

## Settings

Settings live in Island's entry in `~/.config/omarchy/shell.json` under
`plugins`. Writes go through the shell's plugin-entry update, preserving the
full object. Missing keys take defaults; unknown keys are preserved. The page
uses six navigable groups: Activities, Appearance, Media, Calendar, Shelf and
System. Every toggle and choice belongs to exactly one group. Boolean defaults
follow the table; numeric values clamp to typed bounds; enum values accept only
listed options.

| Key | Default | UI | Effect |
|---|---|---|---|
| `media` | true | Media: Media | Media source, compact media ears and the Home player. |
| `webArt` | true | Media: Web album art | Fetch album art from the web when the player gives none. |
| `lyrics` | false | Media: Lyrics (opt-in) | Opt-in lyric lookup through `bin/island-lyrics` and the Home lyrics pane. |
| `charging` | true | System: Charging | Charging activity and alert. |
| `hud` | true | System: Volume HUD | Take over volume/brightness HUD only when Omarchy's OSD is not already providing it. |
| `privacy` | true | System: Privacy dots | Mic and camera in-use dots. |
| `bluetooth` | true | System: Bluetooth | Connected-device activity and alert. |
| `calendar` | true | Calendar: Calendar | Calendar poll, current-event alert, Home calendar and Calendar page. |
| `reminders` | true | Calendar: Reminders | Pending `omarchy-reminder` activity, count, Home entry and Reminders page. |
| `hideAllDay` | false | Calendar: Hide all-day on Home | Hides all-day rows in the Home calendar panel only. |
| `weekStart` | 1 (Monday) | Calendar: Week starts | Week start choice: Monday (1) or Sunday (0). |
| `alerts` | true | Activities: Alerts | Transient charging, Bluetooth, microphone and shelf alerts. |
| `messages` | true | Activities: Messages (Blip) | Blip reads, Messages page, Home count and badge. |
| `shelf` | true | Shelf: Shelf | File drop target, Shelf page and Home shortcut. |
| `shelfPersist` | true | Shelf: Keep shelf across restarts | Helper-backed shelf persistence via `bin/island-shelf`. |
| `shelfReverse` | false | Shelf: Reverse shelf order | Reverse shelf row order. |
| `sansFont` | true | Appearance: Sans font | Proportional sans face instead of monospace. |
| `edgeLight` | true | Appearance: Edge light | Bottom-edge light for alerts and progress. |
| `openDelay` | 300 | Appearance: Open delay (ms) | Hover dwell before opening; 0–600 ms. |
| `closeDelay` | 100 | Appearance: Close delay (ms) | Hover leave delay before closing; 50–1500 ms. |
| `animationScale` | 100 | Appearance: Animation scale (%) | Scales motion preset durations and drag feedback; 0–200%, 0 snaps with zero feedback. |
| `cameraWidth` | 0 | Config only | Logical-px camera width override; 0 selects automatically. |

## Live activities and indicators

Each live activity is normalized with compact and minimal descriptors. Closed
layout uses priority order for the primary slot and shows at most one secondary
activity in the detached bubble. While the card is open, each live activity
held in the top or row slots keeps its slot until it ends, so controls do not
move under the pointer; `cardOnly` activities stay in card rows only. A
promoted activity stays primary while it remains live.

- **Media**: art, title, artist, progress, transport, shuffle/loop/rate when the
  player reports them, optional web art and album art tint for Home, plus
  opt-in lyrics state.
- **Charging**: charging state and time to full from the system battery.
- **Volume and brightness HUD**: active only when Omarchy's OSD is not holding
  that job.
- **Privacy**: two dots in the ears when a PipeWire capture stream or camera is
  in use.
- **Bluetooth**: headset activity and connection alerts.
- **Calendar**: current timed event with a join action for allowlisted meeting
  links. All-day events never drive the activity.
- **Reminders**: pending countdown from `omarchy-reminder`, with the pending
  count mirrored in the Home and Calendar reminder entries.
- **Timer**: compact countdown label with progress ring plus its setup and
  running surfaces.
- **Screen recording**: red REC indicator with elapsed time from Omarchy's
  capture process.
- **Shelf**: dropped files stay listed for one hour, or persist according to
  `shelfPersist`.

## Alerts and Do Not Disturb

Transient alerts are queued by event identity and shown one at a time for three
seconds each: charging, Bluetooth connection, microphone mute, shelf file added
and shelf files-only. Alerts arriving close together keep their order and are
scheduled after the previous alert's window, so a newer alert never drops or
overlaps the current one. Dismissing an alert records its event key; pushing or
re-reading that event cannot reopen it. An alert blocked by fullscreen is not
replayed later.

Automatic alerts reconcile against Omarchy's authoritative notification DND
through `omarchy-shell notifications isDnd` before deciding. `quiet.json` is
watched only as a change trigger, never parsed as truth. While DND is on,
automatic transient alerts are suppressed, not queued, and their event key is
consumed so clearing DND never replays them. Persistent activities such as a
running timer are unaffected. Manual previews are non-automatic and still show
under DND.

Calendar event `EventDetail` carries join and dismiss actions: join uses the
allowlisted `xdg-open` path, and dismiss records the event key through
`CalendarSource` into the shared `Alert` dismissal map so the alert is not
shown again. The edge light follows the same alert id: a new alert sweeps
once; an activity with numeric progress fills the line; otherwise the light is
off.

## IPC

```sh
QS="qs -p /usr/share/omarchy/shell"
$QS ipc call island state
$QS ipc call island toggle
$QS ipc call island open music          # Home; "home" and "now" also map here
$QS ipc call island open timer
$QS ipc call island open messages
$QS ipc call island open shelf
$QS ipc call island open calendar
$QS ipc call island open reminders
$QS ipc call island open settings
$QS ipc call island close
$QS ipc call island focus
$QS ipc call island preview charging    # charging | bluetooth | mic | timer | timer-hour
$QS ipc call island act media toggle    # media: toggle | next | previous | shuffle | loop | rate
$QS ipc call island act timer toggle    # timer: toggle | stop | reset | start (card)
$QS ipc call island act screenrecording stop
```

`act` rejects `seek` (seeking is card-only with the real drag position).
Calendar join/dismiss also require a value and are invoked through card
controls/internal actions, not the two-argument IPC handler. `state` reports
state, page, chips, indicators, activities, timer, recording, audio sinks,
battery, calendar (including weekStart, weekOffset, loading and error),
reminder count/activity, shelf row count/busy/loading/loaded/error/persist/
reverse, focusEvent, pill/card rectangles, detached bubble, gesture state,
presentation including `cardSurface`, window geometry, DND state (`on`, `known`,
`reason`), alert queue count and dismissed count.

## Remaining omissions

This build integrates the shared core surfaces through User Shelf. Not yet
integrated from the parity plan: the System controls page and interactive HUD
controls (U7), expanded system statistics and battery facts (U8), camera mirror
page (U9), removable drive activity (U10), and VPN provider integration (U11).
Per-reminder cancellation is intentionally absent because `omarchy-reminder`
exposes only create, list and clear-all. Favorites are absent because MPRIS has
no interoperable operation. Apple-only AirDrop, Face ID, Apple Calendar/Reminders,
Shortcuts, Liquid Glass and haptics are not attempted.

## Tests and validation

```sh
node --test tests/*.test.cjs
omarchy plugin validate .
```

The Node suite covers pure modules and helpers: geometry/layout, pages,
calendar week/day logic and DST/all-day windows, helper JSON/URL rules, audio,
clock, Blip parsing, palette, recording, shelf, timer, HUD, charging, Bluetooth
and privacy, plus the shared interaction model: `Activity.js` slot holding and
bubble geometry, `Alert.js` queue/dismissal/DND rules, `Gesture.js` axis lock and
capability gating, `Motion.js` animation scaling, cross-module Island
integration scenarios, typed Settings groups, and isolated QML/ui tests for
media/lyrics, calendar, reminders and shelf. `IntegrationCore.test.cjs` adds
isolated headless renders and wiring checks for Home media/lyrics/calendar/
reminders plus Calendar, Reminders and Shelf card pages.
`omarchy plugin validate` checks manifest shape only; it does not compile QML.
Runtime proof requires loading the plugin in Quickshell.

## Files

- `Island.qml`: service entry, settings, sources, alerts, Blip, audio, timer,
  recording, lyrics/shelf/calendar/reminder wiring, IPC.
- `IslandWindow.qml`: per-screen layer-shell window, one-body shape, input,
  motion, pointer hover rules, focus event and commit sizing.
- `Pill.qml`, `ActivityBubble.qml`, `Card.qml`, `HomeView.qml`: compact ears,
  detached secondary bubble, open-surface router with gestures and
  Boring-style Home.
- `MediaControls.qml`, `MediaLyricsView.qml`: self-contained media transport,
  seek/mode controls and opt-in lyrics pane.
- `CalendarHomePanel.qml`, `CalendarPage.qml`, `EventDetail.qml`: Home calendar
  column, four-week calendar page and event detail with join/dismiss actions.
- `RemindersPage.qml`: reminder create, list, clear, overlay and refresh UI.
- `MessagesPage.qml`, `ShelfPage.qml`, `SettingsPage.qml`: utility pages.
- `TimerSetupView.qml`, `TimerView.qml`, `ScreenRecordingView.qml`,
  `AlertView.qml`: DynamicNotch live surfaces and alerts.
- `ArtImage.qml`, `EqBars.qml`, `ArtTint.qml`, `Face.qml`, `NotchIcon.qml`,
  `ChargingStatus.qml`, `DnButton.qml`, `EmptyState.qml`: shared UI pieces.
- `ShelfSource.qml`, `HudSource.qml`, `PrivacySource.qml`, `ChargingSource.qml`,
  `BluetoothSource.qml`, `CalendarSource.qml`, `ReminderSource.qml`,
  `MediaSource.qml`, `DndSource.qml`, `PollSource.qml`: activity, DND and state
  sources.
- Pure ES5 modules for geometry, clock, motion, hover, presentation, pages,
  settings, calendar, reminders, activities, alerts, gestures, timer,
  recording, audio, palette, Blip, media, lyrics and shelf.
- `tests/*.test.cjs`: Node checks for pure modules and helper scripts,
  including `Activity`, `Alert`, `Gesture`, `Island` integration, `Settings`,
  media/lyrics, calendar, reminders, shelf and integration core.
- `bin/island-probe`, `bin/island-camera`, `bin/island-calendar`,
  `bin/island-audio`, `bin/island-record`, `bin/island-shelf`,
  `bin/island-lyrics`: local probes, stores and actions.

The old dashboard pages, `NowPlayingView.qml` and `QuickPanel.qml` were
removed.

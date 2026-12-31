# Island

A MacBook-style notch for Omarchy. Each display gets one centered Island that
follows the live Omarchy theme. On a built-in camera cutout, opaque black is
reserved for the physical bridge; ears, cards, alerts and HUDs use theme
surfaces. Home carries the real player with opt-in lyrics, the calendar column,
reminders entry, shortcuts, battery and Blip messages. Timer, screen recording,
Messages, Shelf, Calendar, Reminders, System and Settings are real surfaces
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
`io.github.duketopceo.island`. To run Island as the `omarchy.osd` clone, the
same file must list `omarchy.osd` in `disabledPlugins` and
`io.github.duketopceo.island` in `cloneSourceRestores`. Both records are
required on a local install or upgrade where Island is already enabled; the
registry only adds them when a user enables the clone through shell settings.
Keep `hud` true for interactive takeover.

The service and panel are `keepLoaded`, but panel hot reload keeps the old
service instance and the new bridge then queues payloads indefinitely. After
installing or updating the plugin, run a full shell restart (`omarchy restart
shell`); a plugin-only reload is not sufficient.

Backups live outside the plugin directory:
`~/Downloads/claude/island-backup-0.8.0/` and
`~/Downloads/claude/island-backup-0.9.0-pre-home/`.

## Theme and surfaces

- All chrome colors come from the live Omarchy `Commons.Color` palette.
  `Color.loadColors` and `Color.loadShell` recolor open surfaces without a
  Quickshell restart; timers, HUD expiry, animations and input state survive.
- Roles map by surface: compact pill and HUD use `bar`, alerts use
  `notifications`, cards and detached bubbles use `popups`. Missing
  notification roles resolve from the theme base colors. Text, icons, focus
  rings and essential boundaries are contrast-corrected before painting.
- Translucent theme colors are composited over the opaque theme background.
  Island has no blur parity in glassy or clear bar looks. It keeps the opaque
  bar composite.
- Opaque black is reserved for the physical camera bridge. It covers exactly
  the logical cutout width and height, even when the bar is taller. Rotated
  and notchless displays never get a bridge.
- Artwork tint is limited to the expanded media accent. It is checked against
  `popups` and falls back to the theme accent. Compact chrome never uses art
  tint.
- Shell font metrics scale chrome through the live theme; an open card keeps
  its frozen bounds while text reflows inside them.

## Displays and shape

- Every connected display owns one window, centered in display-local
  coordinates. Mixed scales and non-zero origins are handled independently.
- The compact body is flush with the top edge. On a top bar its height equals
  the bar's effective thickness. A matched cutout uses the larger of bar
  thickness and physical cutout height. A side or bottom bar falls back to
  32 logical pixels, except a cutout floor.
- On the built-in notched display the camera cutout is 186 x 32 logical px.
  Idle and media use a 334 px pill: the cutout plus ears for clock, date or
  artwork and equalizer. Right content keeps a 16 px trailing inset. Other
  activities grow the ears, clamped by `Notch.js`. A notchless display gets a
  top-flat capsule.
- Hover or click opens the body. Default hover delays are 300 ms open and
  100 ms close.
- One primary activity drives the compact body. A second live activity gets a
  detached capsule offset from the body with its minimal descriptor
  (`Activity.js`). Clicking it promotes that activity and opens its surface or
  page. It hides while the card is open or its display is fullscreen.
- At most one display owns an open card and keyboard focus. Opening elsewhere
  closes the previous card first. Alerts, HUDs and the detached bubble each
  target one display: focused monitor, then pointer display, then first
  connected. Disconnecting a target retargets once; card state is not moved.
- Compact content mirrors across displays. Fullscreen suppresses only its own
  display. Hotplug clears removed ownership and never replays consumed alerts.
- **Home** is 720 x 224 inside the body. On a notched panel the body starts at
  32 px. Below a 640 px card width, Home stacks the calendar under the player
  and grows to 380 px overall. The narrow card stays inside the screen.
- **Utility pages** are 640 px wide and 190–420 px tall, sized to content.
  Calendar and Reminders use a fixed 344 px card height; Shelf is measured
  from its rows. Messages and Shelf use the shared 4 px grid from `Layout.js`.
- **Timer setup** is 362 x 167, running Timer 372 x 92, and screen recording
  332 x 92 on the built-in panel. Each stays clamped to the screen width.
- The compact body, alerts and card share one spring-driven outline.
  Interrupted motion continues from its current value and velocity.
- The card and alerts hide while a real fullscreen window is on that display.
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
  reading has been seen; when known, clicking it opens the System page. Reminders
  opens the Reminders subpage rather than a top-level chip.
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

- Below 640 px of card width, the calendar moves beneath the player and quick
  actions, centered inside the same 24 px content inset. The card height grows
  by 156 px so both 144 px rows and a 12 px gap fit without clipping.
- The 216 x 144 column is `CalendarHomePanel`. It shows the selected short
  month and year, a week strip starting on Monday or Sunday from `weekStart`,
  today in the theme accent, and the selected day in an accent circle. Previous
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
| System | Extra page with Controls (DND/Focus, volume/mute, brightness when controllable), Stats, Drives, VPN and Camera. Opened from the Home battery and Settings System Controls; never a top-level chip. |
| Settings | Grouped Activities, Appearance, Media, Calendar, Shelf and System controls, plus the System Controls entry button. |

`Pages.js` fixes utility chip order: Home, Messages, Shelf, Settings. Home,
Settings, Timer, Calendar, Reminders and System always exist as reachable
pages; Timer, Calendar, Reminders and System are never chips. Calendar opens
from the Home calendar panel; Reminders opens from the Home reminders entry or
the Calendar page header; System opens from the Home battery button (only with
a known battery) or Settings → System → System Controls. Messages requires the
setting and readable Blip state. Shelf requires the setting. Screen Recording
joins the page set only while recording is active. Tabs are frozen while the
card is open. Unknown or hidden IPC requests fall back to the first available
page. System is hosted in the shared Card only while the card is open on page
`system`; its child sections open explicitly inside the page.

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
System. Every toggle and choice belongs to exactly one group; the System group
also has one System Controls button that opens the System page and adds no
setting key. Boolean defaults follow the table; numeric values clamp to typed
bounds; enum values accept only listed options.

| Key | Default | UI | Effect |
|---|---|---|---|
| `media` | true | Media: Media | Media source, compact media ears and the Home player. |
| `webArt` | true | Media: Web album art | Fetch album art from the web when the player gives none. |
| `lyrics` | false | Media: Lyrics (opt-in) | Opt-in lyric lookup through `bin/island-lyrics` and the Home lyrics pane. |
| `charging` | true | System: Charging | Charging activity and alert. |
| `hud` | true | System: Volume HUD | Interactive volume/mute/brightness HUD and System controls, only when `omarchy.osd` is disabled in shell.json's `disabledPlugins`. |
| `privacy` | true | System: Privacy dots | Mic and camera in-use dots. |
| `bluetooth` | true | System: Bluetooth | Connected-device activity and alert. |
| `driveActivity` | true | System: Drive activity | Global removable-drive watcher and one persistent drive activity. Off: no watcher; opening Drives takes one `--once` snapshot. |
| `vpnActivity` | true | System: VPN activity | Global low-rate VPN status polling. Off: no polling and no automatic read; Refresh in the VPN section reads status once. |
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
- **Volume and brightness HUD**: active only when `hud` is on and Omarchy's
  OSD is disabled; interactive drag, wheel, keyboard step and mute controls.
- **Focus**: one persistent activity exactly while reported DND is on. Its
  action opens System Controls and asks for confirmation before turning DND off.
- **Drive activity**: one persistent activity while a removable drive is present
  and `driveActivity` is enabled. Its action opens the System Drives section.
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
running timer and Focus are unaffected. Manual previews are non-automatic and
still show under DND.

The System Controls section writes DND through `omarchy-shell notifications
setDnd on|off`, then always reconciles by re-reading `isDnd`. A failed write
keeps the last reported state, shows the helper error, and reconciles again; no
cached checkmark or optimistic state survives. The Focus activity is derived
from the reported DND state, not stored or replayed: it appears once while DND
is on, remains active while the System page and card are closed, and disappears
as soon as the read-back reports DND off. Activating Focus opens System
Controls with a `Turn off Focus?` confirmation (`Keep` or `Turn off`); only
`Turn off` writes `setDnd off`, and `Keep` leaves Focus active.

Calendar event `EventDetail` carries join and dismiss actions: join uses the
allowlisted `xdg-open` path, and dismiss records the event key through
`CalendarSource` into the shared `Alert` dismissal map so the alert is not
shown again. The edge light follows the same alert id: a new alert sweeps
once; an activity with numeric progress fills the line; otherwise the light is
off.

## System page

System is an extra page on the shared card grid, never a top-level chip. It is
hosted by `Card.qml` only while the card is open on page `system`, with a fixed
340 px page body (420 px total card height including the utility header and
bottom padding). `Island.qml` exposes `systemViewLive` and `systemSection`; `state`
includes `system.available`, `system.live`, `system.section`, the drives/VPN
enabled flags and whether each shared source is active, watching or polling.

### Controls, DND and Focus

Controls shows Do Not Disturb, Focus state and the shared volume/mute controls;
brightness appears only when a controllable backlight and helper are available.
DND availability requires a successful service read. The DND button is
available only then and never appears as a dead control. Focus confirmation
appears only while DND is reported on and available. The Focus activity is
derived from the authoritative DND source, not from a local flag, so external
DND changes reconcile on the next read and failed writes show the actual
reported level and error.

### Interactive HUD

The HUD is opt-in through both gates: `hud` must be true and shell.json must
list `omarchy.osd` in `disabledPlugins`. Otherwise no interactive HUD is shown
and the System Controls section explains that the HUD is unavailable.

While active, volume, mute and brightness HUDs accept pointer drag, wheel steps,
keyboard Left/Down/Right/Up steps and `M` mute; Escape cancels a pending write.
The HUD hangs below the notch as a narrow centered lobe that hugs its row,
rather than leaving empty black wings under the full pill. Unmuted volume picks
its icon from the active output: speakers, headphones, headset, Bluetooth,
display, USB or line out. Mute keeps the muted-volume glyph.
Rapid drag updates merge into the latest target. One write per kind is in
flight at a time, stale echoes are suppressed while a write or read-back is
pending, and the actual level is re-read after completion. A failed write keeps
the actual previous level and displays the helper error. Brightness controls
stay hidden when `island-probe` reports no controllable backlight or the
brightness helper is unavailable; volume remains usable independently. All
HUD controls are backed by the shared `HudSource` and real `wpctl` or
`brightnessctl` commands.

### Native OSD bridge

`IslandOsdBridge.qml` is the cloned `omarchy.osd` panel entry point. It accepts
ShellIpc `osd` calls for `show`, `close`, `state` and `ping`. `Osd.js` mirrors
Omarchy's payload rules: default 1200 ms duration, zero duration stays open
until closed, invalid JSON is rejected, and progress clamps to its maximum.
Native feedback renders in the Island even when `hud` is off.

`Osd.js` preserves the payload's `audioSink`; Island uses the tracked default
PipeWire sink metadata, or the named sink, to choose the matching output icon.
Native payloads never change the hardware control baseline. When interactive
HUD is enabled, dragging, wheel stepping or muting while native volume or
brightness feedback is visible converts it to the local interactive HUD, so it
stays visible through the pending write. Without interactive HUD, native
feedback is display-only. Interactive controls still require both `hud: true`
and `omarchy.osd` in `disabledPlugins`.

### Stats

The Stats section runs `bin/island-system-stats` only while the section is
live. The first run uses `--reset` for a fresh CPU baseline; subsequent samples
use a 2 s interval while visible. Leaving the section stops the helper and timer
and clears the in-memory snapshot and series; re-entry starts a fresh baseline.
The helper returns explicit availability for each field. A warming CPU sample
is not shown as zero, malformed sources mark only affected metrics unavailable,
missing/unsupported battery facts are hidden, and placeholder power-profile
backends hide switches while still showing a reported current value. Power
profile switches are offered only for a real non-placeholder backend, write
through `powerprofilesctl`, and re-read after the action. No stats history is
written to disk.

### Drives

`Island.qml` owns one global `DrivesSource`. After shell.json has loaded, a
true `driveActivity` setting starts `bin/island-disks --watch` with Island; the
watcher runs while System is closed, emits one persistent drive activity while
a removable device is present, and stops with the shell. Opening System Drives
refreshes the enabled source with one `--once` snapshot without starting a
second watcher. The activity action opens System on the Drives section, and
removing the device removes the activity.

When `driveActivity` is false no watcher starts and no drive activity is shown;
opening Drives takes exactly one `--once` snapshot and renders that attached
device list. Row actions are explicit mount, unmount, eject and open-path
actions through `bin/island-disks`; there is no automatic mount, no formatting
and no `--force`. Mount/unmount/eject re-read state after completion, a busy
device keeps its row and real error, and eject refuses until all mount points
are released. Non-removable internal disks never appear.

### VPN

`Island.qml` owns one global `VpnSource` backed by `bin/island-vpn`. With
`vpnActivity` true it refreshes on page entry and polls at a low fixed 30 s
cadence while enabled, even when System is closed. Disabling VPN activity stops
polling immediately; no background VPN helper runs while disabled. With
`vpnActivity` false, opening the VPN section shows the disabled notice and does
not run an automatic read; one explicit Refresh performs the single status
read. While enabled, the global source keeps polling and retaining state after
the page closes; when disabled, leaving the section releases status/action
processes and clears page state.

The helper reports only installed, configured, readable providers (Tailscale
and NordVPN), their real connection state and server when reported, and
per-provider errors. Absent/unconfigured providers produce no row and the
helper invokes no provider CLI for them. Connect and
Disconnect are available only for known states, invoke the provider CLI
without `sudo`, and always re-read status afterward; permission/group failures
remain visible, and transitional states hide the actions. Island does not
offer Tailscale authentication flows, exit-node selection, NordVPN account
setup, or infer duration from observation time.

### Camera

`SystemPage.qml` owns the `MirrorPage.qml` `Loader`. It is active only while
System is live on section `camera`; no camera helper or capture starts at
window load, System entry, or any other section. Entering Camera explicitly
runs `omarchy-capture-webcam-list`; an empty list shows the unavailable state
without constructing a capture object. `MirrorPage` receives the real `island`,
`active` and `fullscreen` bindings. Back restores the previous section and
releases the page; leaving Camera, switching sections or closing the card
unloads the loader and stops capture. A fullscreen transition (the shell's
fullscreen step-aside) deactivates the page, releases the camera, and returns
the section to Controls without restarting capture while fullscreen; after
leaving fullscreen the user must enter Camera explicitly again. Device removal
and player errors release capture and show unavailable/error state. The camera
is display-only: Island never snapshots, records or retains frames, and no
placeholder preview is shown when a real camera is unavailable.

### Storage and exclusions

Island adds no history/cache files for System. DND/Focus, HUD levels, drive and
VPN status, stats samples and camera frames live in memory or derive from live
services; only Island's settings entry in `shell.json` is written by these
surfaces, and shelf storage remains governed by `shelfPersist`. There are no
privilege-escalation helpers, automatic drive actions, VPN auth/exit-node/account
flows, fake battery/health metrics, or camera snapshot/record/retention paths.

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
$QS ipc call island open system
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
controls/internal actions, not the two-argument IPC handler. `state` remains an array with one object per display. It reports state, page,
chips, indicators, activities, timer, recording, audio sinks, battery, calendar
(including weekStart, weekOffset, loading and error), reminder count/activity,
shelf row count/busy/loading/loaded/error/persist/reverse, focusEvent,
pill/card rectangles, detached bubble, gesture state, presentation including
`surface` and `cardSurface`, `notch` compact height and bridge rect,
`display` bounds/scale/center, `owner`, `target` and `ipcTarget` flags, window
geometry, DND state (`on`, `known`, `reason`, `available`, `error`), system
page state (`available`, `live`, `section`, `drivesEnabled`, `vpnEnabled`,
`drivesActive`, `drivesWatching`, `vpnActive`, `vpnPolling`), alert queue count
and dismissed count. Target and owner flags are per display; the IPC-selected
display carries `ipcTarget`.

## Live hardware smoke

Validated on `omarchy-max` on 2026-12-30 in an isolated headless Quickshell,
not the live shell process. The built-in FaceTime HD camera produced live
frames at 1760 x 1328 and released cleanly. HUD volume and brightness writes
read back through PipeWire and sysfs, with original levels restored. The Stats
page rendered live CPU, memory and battery values, and cleared its snapshot and
series when leaving the section.

## Remaining omissions

This build integrates the shared core surfaces through U11. These limits are
intentional, not hidden placeholders:

- **Drives:** no removable drive is attached, so real mount/eject was not
  exercised live. Those actions remain covered only by the headless suite.
- **VPN:** status reads are implemented. Live Tailscale/NordVPN connection
  changes were not exercised, to avoid disrupting the active session.
- **Power profiles:** this host reports a placeholder backend. The UI shows the
  current profile and hides switches, so real profile switching was not
  exercised live.
- **Camera error paths:** device removal and player errors remain covered by
  the headless suite. Live validation covers built-in preview and release.
- **HUD mute:** volume and brightness writes were exercised live. Mute writes
  remain covered by the headless suite.
- **VPN scope:** no Tailscale authentication/login flow, no exit-node
  selection, no NordVPN account setup, no duration inferred from observation
  time, and no `sudo` or privilege-escalation commands.
- **Drives:** no auto-mount, formatting, repartitioning or `--force`; eject
  refuses while any mount point is busy. Internal non-removable disks are
  excluded.
- **Reminders:** per-reminder cancellation is absent because
  `omarchy-reminder` exposes only create, list and clear-all.
- **Media:** favorites are absent because MPRIS has no interoperable operation.
- **Apple-only:** AirDrop, Face ID, Apple Calendar/Reminders, Shortcuts, Liquid
  Glass and haptics are not attempted.

## Tests and validation

```sh
node --test tests/*.test.cjs
omarchy plugin validate .
```

The Node suite covers pure modules and helpers: theme parsing/contrast/live
palettes, shell bar thickness and opaque composite policy, per-display
geometry and ownership/target state, geometry/layout, pages, calendar week/day
logic and DST/all-day windows, helper JSON/URL rules, audio, clock, Blip
parsing, recording, shelf, timer, HUD, System controls, System stats, drives,
VPN, camera, charging, Bluetooth and privacy, plus the
shared interaction model: `Activity.js` slot holding and bubble geometry,
`Alert.js` queue/dismissal/DND rules, `Gesture.js` axis lock and capability
gating, `Motion.js` animation scaling, cross-module Island integration scenarios,
typed Settings groups, and isolated QML/ui tests for media/lyrics, calendar,
reminders, shelf and System surfaces. `IntegrationCore.test.cjs` adds isolated
headless renders and wiring checks for Home media/lyrics/calendar/reminders plus
Calendar, Reminders and Shelf card pages. `SystemIntegration.test.cjs` adds
isolated headless proof for System entry from Home battery and Settings, Focus
activity and confirmation, DND write/read-back failure recovery, HUD drag/
keyboard/mute/read-back/failure behavior, stats start/stop/reset, global drives
watcher vs disabled snapshot, VPN polling vs disabled explicit Refresh,
camera lifecycle/release, and OSD-gated disabled helpers. `NativeOsdBridge.test.cjs`
adds isolated headless checks for the cloned panel, native payload rendering and
duration, interactive HUD takeover on native feedback, and the real
`PluginRegistry` clone resolve/restore path. `ThemeLive.test.cjs` drives live
theme and shell changes headlessly. `MultiDisplay.test.cjs` runs two headless
outputs for origins, scale, single ownership, transient targets and hotplug.
`WindowRender.test.cjs` renders dark, light, low-contrast, cutout, notchless,
tall-bar, HUD, alert, card, control and narrow states offscreen. All helper scripts
used by that file are fakes in temporary directories; no live shell, config,
audio, drive, VPN or camera state is touched.
`omarchy plugin validate` checks manifest shape only; it does not compile QML.
Runtime proof requires loading the plugin in Quickshell.

## Files

- `Island.qml`, `IslandOsdBridge.qml`: service entry and cloned `omarchy.osd`
  panel entry; Island owns settings, sources, alerts, Blip, audio, timer,
  recording, lyrics/shelf/calendar/reminder/system wiring, global DND, HUD,
  drives and VPN ownership, Focus activity, multi-display state and IPC.
- `IslandWindow.qml`: per-screen layer-shell window, one-body shape, input,
  motion, pointer hover rules, focus event, activity-to-System section routing
  and commit sizing.
- `Pill.qml`, `ActivityBubble.qml`, `Card.qml`, `HomeView.qml`: compact ears,
  detached secondary bubble, interactive HUD, open-surface router with gestures,
  System page host and Boring-style Home with clickable battery entry.
- `MediaControls.qml`, `MediaLyricsView.qml`: self-contained media transport,
  seek/mode controls and opt-in lyrics pane.
- `CalendarHomePanel.qml`, `CalendarPage.qml`, `EventDetail.qml`: Home calendar
  column, four-week calendar page and event detail with join/dismiss actions.
- `RemindersPage.qml`: reminder create, list, clear, overlay and refresh UI.
- `SystemPage.qml`, `MirrorPage.qml`, `CameraSource.qml`: System controls,
  stats, drives, VPN and camera subpages plus camera lifecycle.
- `MessagesPage.qml`, `ShelfPage.qml`, `SettingsPage.qml`: utility pages.
- `TimerSetupView.qml`, `TimerView.qml`, `ScreenRecordingView.qml`,
  `AlertView.qml`: DynamicNotch live surfaces and alerts.
- `ArtImage.qml`, `EqBars.qml`, `ArtTint.qml`, `Face.qml`, `NotchIcon.qml`,
  `ChargingStatus.qml`, `DnButton.qml`, `EmptyState.qml`: shared UI pieces.
- `ShelfSource.qml`, `HudSource.qml`, `PrivacySource.qml`, `ChargingSource.qml`,
  `BluetoothSource.qml`, `CalendarSource.qml`, `ReminderSource.qml`,
  `SystemStatsSource.qml`, `DrivesSource.qml`, `VpnSource.qml`,
  `MediaSource.qml`, `DndSource.qml`, `PollSource.qml`: activity, DND, system
  and state sources.
- `Theme.js`, `Theme.qml`, `LiveTheme.qml`: live semantic palettes, contrast
  correction and shell font scaling.
- `ShellBar.js`, `DisplayState.js`, `Geom.js`, `Notch.js`, `Zone.js`:
  per-display geometry, bar alignment, camera bridge, ownership and targeting.
- Pure ES5 modules for geometry, clock, motion, hover, presentation, pages,
  settings, calendar, reminders, activities, alerts, gestures, timer,
  recording, audio, palette, Blip, media, lyrics, shelf, System controls,
  System stats, drives, VPN and camera.
- `tests/*.test.cjs`: Node checks for pure modules and helper scripts,
  including `Activity`, `Alert`, `Gesture`, `Island` integration, `Settings`,
  media/lyrics, calendar, reminders, shelf, System controls/stats/drives/VPN/
  camera, integration core and System integration.
- `bin/island-probe`, `bin/island-camera`, `bin/island-calendar`,
  `bin/island-audio`, `bin/island-record`, `bin/island-shelf`,
  `bin/island-lyrics`, `bin/island-disks`, `bin/island-vpn`,
  `bin/island-system-stats`: local probes, stores and actions.

The old dashboard pages, `NowPlayingView.qml` and `QuickPanel.qml` were
removed.

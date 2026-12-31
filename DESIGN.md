# Island design contract (0.9.0)

This is the working contract for the current QML, not a future plan. Values
live in the pure ES5 modules named below.

## Reference

Island is clean-room QML for Omarchy. Boring Notch supplies the wide Home
layout model: player on the left and a calendar on the right. DynamicNotch
supplies the live surfaces (timer, recording, HUD, alerts) and control style.
No upstream source is copied.

Parity is not complete. Boring's upstream card is 640 x 190; this Home is
intentionally 720 x 224 for the Omarchy layout and screenshot target. Lyrics
are implemented as an opt-in pane backed by the real helper; favorites remain
absent because MPRIS has no interoperable operation. The System page (U7-U11)
is integrated as an extra page on the shared grid: DND writes/readback and
Focus activity, interactive HUD, gated system statistics, removable-drive
watcher/actions, low-rate VPN polling/actions, and the camera mirror lifecycle.
Explicit exclusions: no VPN authentication/exit-node/account flows, no sudo or
privilege escalation, no automatic drive mount/format/force, no camera
snapshot/record/retention, and no live-hardware claim from fixture-only tests.
No macOS-only feature is faked or shown as a dead control.

## Theme (`Theme.js`, `Theme.qml`, `LiveTheme.qml`)

- `Theme.js` parses theme colors, composites alpha over an opaque base, and
  computes WCAG luminance and contrast. Text targets 4.5:1; icons, focus rings
  and essential boundaries target 3:1. Failing preferred colors are corrected
  toward black or white; incomplete themes still render visible text.
- `LiveTheme.qml` binds the live `Commons.Color` roles and `Commons.Style.font`
  into `bar`, `notifications`, `popups`, and `notch` token objects. Theme
  changes rebuild tokens without restarting Island state.
- Surface roles: compact pill, clock and HUD use `bar`; alerts use
  `notifications`; cards and detached bubbles use `popups`. Missing
  notification roles resolve from the base background, foreground and accent,
  never from `popups`. Opaque black is the camera-only `notch` token.
- Translucent theme surfaces are composited over the opaque theme background.
  Island keeps that opaque composite for opaque, glassy and clear bar looks.
  It does not claim Hyprland blur parity.
- Shell font metrics scale chrome and reflow within frozen open-card bounds.
  Theme-only changes preserve timers, HUD expiry, motion and card geometry.
- Artwork-derived tint is validated against the current `popups` surface and
  falls back to `accent`. It only affects the expanded media accent.
- Chrome palette literals live only in `Theme.js` and `Theme.qml`; tests use
  allowlisted fixture colors.

## Displays, ownership and targets (`DisplayState.js`)

- Each connected output has one Island window centered in display-local
  coordinates. Screen-global center is display `x + width / 2`, including
  non-zero origins and mixed scales.
- At most one display owns an open card and keyboard focus. Opening elsewhere
  closes the previous card before the new owner accepts input. Escape applies
  only to the owner.
- Alerts, HUDs and the detached activity bubble target one display each:
  Hyprland focused monitor, then pointer display, then first connected.
  Target choice is independent of card ownership and does not chase later
  focus changes.
- Removing a card owner clears ownership, focus and card-owned polling. Card
  state is not migrated. Removing a transient target retargets once to another
  display, or expires when none remain.
- Consumed alerts are keyed at root and never replay on hotplug. New displays
  start closed and unfocused.
- Compact content mirrors per display. Fullscreen and maximized state are
  evaluated per display; only real fullscreen hides that display's Island.
- Snapshot stays an array of per-display objects. It adds `display`,
  `presentation.surface`, compact height, `notch.bridgeRect`, `owner`,
  `target`, and `ipcTarget` diagnostics.

## Geometry (`Geom.js`, `Notch.js`, `ShellBar.js`)

All geometry is in logical pixels.

| Value | Size | Notes |
|---|---|---|
| Compact height | Effective top-bar thickness | Matched cutout floor wins; fallback 32 off-top or no bar data |
| Effective bar thickness | `max(Style.bar.sizeHorizontal, notchFloor)` | `notchFloor` is calibrated notch height or logical cutout, only on top with cutout |
| Camera cutout | 186 x 32 logical | Detected physical cutout |
| Camera cutout | 186 on the built-in panel | Detected physical cutout |
| Idle / media width | 334 | 186 cutout + 74 px ears, 16 px trailing inset |
| No-cutout pill width | 220 idle/media | Capsule floor, not the notched shape |
| Ear growth | Content-driven | Clamped to the screen margin in `Notch.js` |
| Home card | 720 x 224 wide; 380 narrow | Below 640 px card width the calendar stacks below and height grows 156 px; width clamped to screen minus 16 |
| Utility card | 640 wide | 190–420 tall, measured from content; Calendar and Reminders use a fixed 344 px card height; System uses a fixed 420 px total (340 px page body + 72 px header + 8 px bottom) |
| Timer setup | 362 x 167 | Built-in panel; screen clamped |
| Running Timer | 372 x 92 | Built-in panel; screen clamped |
| Screen recording | 332 x 92 | Built-in panel; screen clamped |
| Alert | 360 x 76 max | Never wider than the card |
| Secondary bubble | 48–168 x 30 | Detached capsule, 8 px gap/margin, no overlap |
| Screen margin | 16 | Keeps the window off the screen edge |

The transparent layer-shell window is centered at y=0 on each screen. Maximum
card footprint is 720 x 420; the window adds 12 px each side and 6 px top and
bottom motion slop, giving a 744 x 432 maximum. The notch body is flush with
the top edge and grows downward inside that same surface.

Cutout detection checks connector prefix and physical panel size against the
probe's cutouts, then maps the Apple model or panel width to a camera width.
`cameraWidth` overrides it in logical pixels. A screen without a cutout uses
the capsule floor. Rotated cutouts never match.

`ShellBar.js` reads `shell.json` `bar.position` and `bar.background`. Only a
top bar with a matched cutout gets a notch floor. A side or bottom bar uses
the 32 px fallback on notchless displays. `Zone.js` clamps windows and hot
zones to display bounds. Geometry, scale, transform or bar-thickness changes
close only the affected open card before rebuilding compact geometry.

## Shape and layering

- Body fill uses the current semantic surface role. `Shape.js` draws a compact
  top-flat capsule with rounded lower corners, or a full rounded card.
- On a matched top cutout, an opaque black camera bridge sits above the fill
  and below content. Its width equals logical camera width; its height equals
  physical logical cutout height, never the taller bar height. Its bottom
  corners use `min(height / 3, 14)`. Compact, alert, HUD and card states carry
  the bridge; a detached bubble and notchless display do not.
- An alert on a cutout reserves the bridge band and adds a content-fit
  notification lobe below it. Alert content never enters the bridge rect.
- Expanded: full-width rounded card. The shoulder blends out as open progress
  reaches 1, so the card's 24 px content padding meets the real body edge.
  `IslandWindow.qml` passes live top and bottom corner radii into `Card.qml`;
  Home's output picker matches the containing card during resize.
- Home is full-bleed under the compact band. Utility pages draw their header
  below the same band.
- Alerts and cards replace the same body rather than stacking a second window.
- The secondary activity bubble is a detached capsule inside the same
  layer-shell surface, offset right, left or below with an 8 px gap and never
  overlapping the body. It hides while the card is open or its display is
  fullscreen; activating it promotes the activity to primary.
- Layer namespace `omarchy-island`. Fullscreen suppresses only its own display.
- Chrome uses theme tokens. The player progress, selected Home control and
  calendar markers use theme accent or validated media tint. There is no
  full-card album color wash.

## Motion (`Motion.js`, `Hover.js`, `Intent.js`)

| Transition | Preset |
|---|---|
| Open | stiffness 0.38, damping 0.2 |
| Resize | stiffness 0.38, damping 0 |
| Close | stiffness 0.45, damping 0 |
| Snap | stiffness 0.2, damping 0 |
| Open overshoot | 7 px spring allowance |

- Width and height are separate springs stepped by one frame animation.
- A retarget keeps current value and velocity; interruptions do not restart
  from rest.
- Hover open defaults to 300 ms dwell. Pointer movement re-checks after 40 ms
  instead of committing mid-motion.
- Hover close defaults to 100 ms, cancelled when the pointer returns.
- A click or IPC summon opens immediately. Close clears transient hold and
  summon flags and blocks re-entry until the pointer leaves.
- Reduce motion (`Style.duration(1) === 0`) snaps.
- `animationScale` (0–200%, default 100) scales every motion preset's duration
  in `Motion.scaledPreset()` while preserving its damping ratio; at 0 durations
  and drag feedback are zero and the caller sets values instantly.
- Home, utility and DynamicNotch views cross-fade. The outgoing page fades
  first; the incoming page waits, then fades in while the card height settles.

## Typography (`Fonts.js`, `Tokens.js`, `HomeView.qml`)

- Omarchy's `Style.font` supplies the live shell family and base size. Chrome
  scales from base size 12 with a 0.5–2.5 clamp and reflows inside frozen card
  bounds.
- Home uses compact metrics: 9–11 px for badges, eyebrow and secondary lines,
  13 px for controls and body, 17 px for the track title. Calendar labels are
  9–14 px across header, week strip and event text. Media lyrics use 11–14 px
  with the active line in accent; utility tabs are 13 px.
- Compact notch text follows the compact band.
- Muted and disabled text use contrast-corrected semantic tokens, never fixed
  white opacity or a second hardcoded dark color.
- `sansFont` switches to Omarchy's proportional sans. Off uses the shell
  monospace face.
- Normal text reaches at least 4.5:1 against every state surface it can render
  on. Icons, focus rings and essential boundaries reach at least 3:1.

## Spacing and controls (`Layout.js`, `Card.qml`, `HomeView.qml`, `MessagesPage.qml`, `ShelfPage.qml`)

- `Layout.js` defines the shared 4 px grid; view geometry reads from it.
- Utility frame: 24 px side and header padding, 28 px chip row starting at
  y 40, and 8 px bottom padding. Content begins at y 72. Tabs use 4 px gaps;
  labeled tabs are at least 64 px wide with 24 px horizontal padding.
- Home: 24 px side padding. Header shortcuts sit in a 32 x 28 px action row
  with 4 px gaps. At wide widths the left column is 432 px: 112 x 112 player
  art, 16 px art gap, and a 304 px track stack. `MediaControls` occupies the
  track stack with 20 px left inset and 48 px reserved for the headphones
  button; the lyrics pane shares that width. Idle quick tiles are 44 px high
  in a 2 x 2 grid with 8 px gaps.
- Below 640 px card width, `Layout.homeColumns` returns a stacked layout. The
  main column fills the 24 px inset, the Home chip and Reminders label hide to
  keep the header within bounds, and the 216 px calendar centers beneath a
  12 px gap. Home height grows from 224 to 380 so both 144 px rows fit.
- Calendar column is 216 x 144 px and is rendered by `CalendarHomePanel` at
  the wide right grid origin or the narrow centered position. Its header holds
  month/year navigation, a 64 px left
  block and a seven-cell week strip using the configured Monday or Sunday
  start, then a divider and 32 px event rows in a tight column with a 3 px
  tint bar. Event detail replaces the panel content in place. Three rows fit
  in the remaining height; longer days scroll in a flickable.
- Media controls combine a 16 px progress/seek row and a 32 px transport/mode
  row (52 or 32 px implicit height). When lyrics are visible the track stack
  starts at y 2, controls sit at y 38, and the 44 px lyrics pane follows at
  y 92, still inside the 144 px body.
- Messages uses two equal 290 px columns with 12 px column and row gaps,
  56 px tiles, 36 px avatars, and a 24 px summary bar. Open Blip is a
  96 x 28 px action.
- Shelf rows are 56 px high with 8 px gaps and 12 px inset. Actions are
  28 px high with 10 px padding and 8 px gaps. A 12 px gutter holds the
  4 px scrollbar. The empty state fills 144 px. Multi-select uses the same row
  geometry with check state and group actions.
- Utility pages share 24 px side padding and 8 px bottom padding. Calendar and
  Reminders use a fixed 344 px total card height and scroll their lists
  internally inside the page area; their Back action returns to Home
  (Reminders returns to Calendar when opened from there).
- Settings uses six group tabs (28 px high) above 36 px toggle/choice rows.
  Choices render explicit option buttons; `weekStart` offers Monday (1) and
  Sunday (0). Toggles use the accent when on. Open delay and animation scale
  step by 10 (ms/%); close delay steps by 50 ms. Pointer wheel scroll is
  clamped to content. Selecting a group notifies the window so the open card
  commits the selected group's height instead of clipping taller groups.
- System page uses five section tabs (`Controls`, `Stats`, `Drives`, `VPN`,
  `Camera`) in a 28 px row above a scrollable content area offset by 36 px.
  Control plates use 12 px corners; the DND/Focus plate is 56 px tall. When
  Camera is active the section tabs and normal controls are hidden and the
  mirror occupies the page body.

## Pages (`Pages.js`)

The page set is Home, Messages, Shelf, Settings, Timer, Screen Recording,
Calendar, Reminders and System. Home, Timer, Calendar, Reminders, System and
Settings always exist as reachable pages; Calendar, Reminders and System do not
become chips.

- `PAGE_IDS` fixes utility chip order: Home, Messages, Shelf, Settings.
- `EXTRA_IDS` holds Timer, Screen Recording, Calendar, Reminders and System.
- `ALWAYS` marks Home (`music`), Settings, Timer, Calendar, Reminders and
  System.
- Messages exists when `messages` is on and Blip state is readable, not only
  when there are unread chats. Shelf depends on `shelf`.
- Screen Recording exists only while Omarchy's recorder reports an active pid.
- Timer, Screen Recording, Calendar, Reminders and System are reachable pages
  but never tab chips. System opens from the Home battery button (only when a
  battery reading is known), Settings → System → System Controls, or IPC
  `open system` / activity routing; it has no top-level chip.
- `chips()` returns visible chips only in fixed order. `reachable()` maps an
  unknown or hidden request to the first available page.
- Aliases `now` and `home` map to the internal page id `music`, which renders
  Home.
- Tabs are frozen while the card is open. Availability changes take effect on
  the next open.

## Card routing

`IslandWindow.qml` chooses a surface, then `Card.qml` routes it:

- `home` (page `music`) -> `HomeView`. This is the default open surface.
- `timer` -> `TimerSetupView` when idle, `TimerView` while running, paused or
  finished.
- `screenrecording` -> `ScreenRecordingView`.
- `utility` -> Messages, Shelf, Calendar, Reminders, System or Settings with
  the utility header. Calendar receives the card's `focusEvent` and opens that
  event's detail; Reminders tracks whether it came from Calendar so Back
  returns to Calendar or Home. The Calendar header carries a Reminders button.
- `system` -> `SystemPage.qml` hosted in the utility area only while the card is
  active and the current page is `system`. `Card.qml` passes the real `island`,
  `active`, `fullscreen`, DND state/error, and the shared HUD/drives/VPN
  sources. System Back returns to the previous page (Settings when entered
  there, Home from the Home battery entry, or the prior page for IPC/activity)
  unless MirrorPage is backing out to the previous System section; Close
  dismisses the card.
- Activity intents route through `IslandWindow.qml`: Focus opens System
  Controls with the confirmation pending; drive activity opens System Drives;
  an activity with `page: "system"` opens its validated section. Home battery
  click opens System Controls.

Utility heights are measured from content and clamped to 190–420, except
Calendar and Reminders, whose card height is fixed at 344 px (their page
components also report `heightFor() = 344`), and System, whose total card
height is fixed at 420 px (`SystemPage.heightFor() = 340` plus the 72 px header
and 8 px bottom padding). Home is 224 px normally and 380 px when its stacked
narrow layout is active. Card bounds stay frozen while a surface remains open;
a geometry or bar-thickness change closes it before recomputing.

## Home contract

### Header

- On narrow stacked Home, the Home chip and Reminders label hide to fit the
  344 px card. Actions keep their icons and can still open each page.
- Left: selected Home pill, plus Shelf and Messages chips when available.
  Messages carries a red badge showing unread count, capped at `9+`.
- Right: Reminders entry when reminders are enabled (label `Reminders` or
  `Reminders · N` from the live source count; opens the Reminders subpage),
  Timer button, Record button (red stop square while active), Settings gear,
  and real battery percent plus gauge only when `batteryKnown`. Reminders is a
  subpage entry, not a chip.

### Player

- Active: ArtImage, centered title, artist, player identity and
  `MediaControls`. The controls expose elapsed/total time and a real seek
  scrubber (when position support and a positive length), transport buttons,
  and capability-gated Shuffle, Repeat and playback-rate buttons. Headphones
  opens the output picker.
- Controls emit real `act("media", ...)` actions for toggle, next, previous,
  shuffle, loop, rate and absolute seek seconds. Unsupported media actions are
  hidden or disabled; no favorite button exists.
- `MediaLyricsView` renders when `settings.lyrics` is true and the source view
  is not off/empty. Synced state shows previous/active/next plain-text lines;
  static state is a clipped, scrollable plain-text pane; loading/no-match/
  unavailable show explicit messages. It shares the controls width and fits
  below the controls inside Home's 144 px body.
- Idle: `Nothing playing` and a 2 x 2 grid for Timer, Record, Messages and
  Shelf. Record reads `Start REC` or `Stop REC`; unavailable features render
  disabled.

### Output picker

- A full-card overlay with the card's live top and bottom radii.
- Lists `audioSinks` from `bin/island-audio`, marks the current sink with a
  check, and calls `setAudioSink` on selection, which runs the real
  `island-audio --set` command against PipeWire.
- Empty sink list shows an explanatory empty state; Close returns to Home.

### Calendar

- 216 x 144 px right column rendered by `CalendarHomePanel`. Header shows
  short month and year with previous/next week arrows and a calendar button.
  Week strip starts Monday or Sunday from `weekStart`. Today is accent blue;
  the selected day has a filled blue circle.
- Clicking a day selects it. `eventsForDay` filters the four-week source poll
  to that local day, all-day entries first, then timed entries by start.
  `hideAllDay` filters all-day entries on Home only.
- Rows show a tint bar, real title and `eventWhen` text. Lists longer than
  three rows use a Flickable. Clicking a row opens inline `EventDetail`;
  join routes allowlisted URLs through `CalendarSource`/`xdg-open`, dismiss
  routes the key to `CalendarSource` and the shared alert dismissal map.
- Empty text: `No events today`, `No events`, `Enjoy your free time!`.
- Home, Calendar page and the timed calendar alert share `bin/island-calendar`
  and the `calendar` setting. All-day events never become a timed alert.
  Opening the card refreshes the source; closing resets week offset to today
  so browsed weeks do not leak into the activity.

## Utility page contracts

### Messages (Blip)

- Reads `~/.local/state/blip/state.json` only while `messages` is true.
- Shows unread summary, Open Blip, and a two-column grid of chats.
- A row shows the contact alias when known, otherwise the last four digits of
  a number, with a real unread badge. Duplicate rows are merged; totals are
  real counts, not halved. Muted chats draw muted.
- Opening a tile calls Blip `notified` IPC with a sanitized chat id; rejection
  falls back to opening Blip.
- Message bodies are never read or shown.

### Calendar page

- Shared four-week page opened from the Home calendar button, a calendar
  activity, or IPC. It renders the source range, week grid, selected day list
  and `EventDetail`, with Back closing detail first and then returning Home.
- A `focusEvent` from an activity opens that event's detail directly when the
  page becomes current. Join and dismiss use the same `CalendarSource` routes
  as Home. When `calendar` is off the page shows its off state.
- The utility header carries a Reminders button when reminders are enabled.

### Reminders

- Pending rows come only from `omarchy-reminder show --json`; raw timer unit
  files are never parsed. Create validates positive whole minutes and an
  optional single-line message (max 200 characters), invokes
  `omarchy-reminder <minutes> [message]`, and re-reads after completion.
- Clear all invokes `omarchy-reminder clear` (no per-item cancel exists in the
  CLI) and re-reads. Open overlay invokes `omarchy-reminder -i`. Refresh
  re-reads. Busy state disables actions; errors are shown without optimistic
  rows.
- Back returns to Calendar when opened from there, otherwise Home. The count
  mirrors `ReminderSource`, which derives pending count from the same poll and
  clock as its activity.
- Empty list shows the helper empty state; no fake rows are rendered.

### Shelf

- Accepts dropped file URLs only; files are never copied into the shelf.
- `shelfPersist` uses the helper-backed store via `bin/island-shelf` so items
  survive restarts; when off entries stay in memory for one hour.
  `shelfReverse` reverses row order. The shelf refreshes when the card opens.
- Rows open, reveal, copy path or remove an entry; multi-select supports open
  many, copy paths and remove many with the existing `ShelfPage` contract.
  Busy/loading/loaded/helper error state is exposed, and helper failures are
  shown rather than replaced with fake rows.
- Empty text: `Drop files on the island` and `Dropped files wait here for an
  hour`.

### Settings

- Activities: Alerts, Messages (Blip).
- Appearance: Sans font, Edge light, Open delay, Close delay, Animation scale.
- Media: Media, Web album art, Lyrics (opt-in, default off).
- Calendar: Calendar, Reminders, Hide all-day on Home, Week starts choice
  (Monday 1 default, Sunday 0).
- Shelf: Shelf, Keep shelf across restarts (default on), Reverse shelf order
  (default off).
- System: Volume HUD, Charging, Privacy dots, Bluetooth, Drive activity, VPN
  activity. The group also renders one `System Controls` button that opens the
  System page; it is an entry action, not a setting key.
- Changes save immediately to the plugin entry in shell.json. Identical values
  are not written. Each toggle and choice belongs to exactly one group.
  Numeric values clamp to typed bounds; enum values accept only listed options.
  `hud` only takes effect when shell.json's `disabledPlugins` also lists
  `omarchy.osd`. `driveActivity` and `vpnActivity` default true; when false,
  global startup/background helpers stay off and page entry uses the bounded
  single snapshot/status read described below.

### System

#### Entry and state

System is a fixed-height extra page, never a chip. `Pages.js` marks it
reachable and `ALWAYS`; `Island.qml` tracks `systemViewLive` and
`systemSection` from `Card.qml` only while the card is active on page `system`.
`state` reports `system.available`, `live`, `section`, `drivesEnabled`,
`vpnEnabled`, `drivesActive`, `drivesWatching`, `vpnActive` and `vpnPolling`.
The page is active only on that page; fullscreen is passed through to the page
and to MirrorPage. Inactive hides/resets Focus confirmation and returns a
camera section to Controls.

#### Controls, DND and Focus

Controls shows DND state from `DndSource` (`isDnd` read), a toggle only when the
service has answered (`available = enabled && known`), Focus state, and shared
volume/mute controls. Writes call `omarchy-shell notifications setDnd on|off`
and always re-read `isDnd`; a nonzero exit exposes the helper error, keeps the
last reported state, and reconciles again. A successful write/read-back updates
the displayed state; no optimistic checkmark survives.

Focus is one persistent activity exactly while reported DND is on
(`dndKnown && dndOn`), derived rather than stored, so it persists while System
or the card is closed, never duplicates or replays, and clears on the first
read-back reporting off. Activating it opens Controls with `Turn off Focus?`
and `Keep` / `Turn off`; only `Turn off` sends the DND write. `dndError` is
displayed in Controls and included in `state`.

#### Interactive HUD

The HUD is effective only when `hud` is true and shell.json's
`disabledPlugins` contains `omarchy.osd`. No controls are shown for the HUD
when either gate is false; the System Controls section explains its
unavailability instead of drawing fake controls. Volume and mute use the shared
`HudSource` and real `wpctl`; brightness uses the real backlight/`brightnessctl`
path only when a controllable backlight and tool exist, otherwise brightness is
hidden while volume remains usable.

The compact HUD accepts pointer drag, wheel steps, keyboard
Left/Down/Right/Up steps, middle/double click or `M` for mute, and Escape to
cancel a pending write. System sliders accept pointer drag, keyboard
Left/Down/Right/Up steps and Escape to cancel (mute is its own button).
`SystemControls.js` merges rapid drag updates to the newest target and allows
at most one write per kind at a time; readings that arrive while a write or
read-back is pending are ignored, then the source re-reads the actual level. A short echo window suppresses stale late events. A
failed write drops the pending target, keeps the actual previous level, and
shows the helper error. Successful writes refresh the HUD only after read-back;
there is one HUD activity, not a duplicate.

#### Stats

`SystemStatsSource.qml` runs only while the page is live on section `stats`.
Entry starts a fresh baseline (`--reset` on the first run), then samples at the
configured interval (default 2 s) through `bin/island-system-stats`. Leaving
the section stops the timer/process and clears snapshot/series; re-entry starts
fresh. The helper's explicit availability flags gate every metric: a warming
CPU sample is not shown as zero, malformed sources affect only their metric,
missing battery facts are absent rather than invented, and duplicate battery
values are not repeated. Power-profile switches render only for a real
non-placeholder `powerprofilesctl` backend, invoke the real setter, and re-read
afterward; placeholder backends hide switches and report the current string
when available. Samples stay in memory only.

#### Drives

`Island.qml` owns one global `DrivesSource`. It waits for `shell.json` to load
before honoring saved settings, so disabled preferences cannot launch helpers
from defaults during startup. With `driveActivity` true the source runs
`bin/island-disks --watch` with Island even when System is closed and emits one
persistent drive activity while a removable device is present; its action opens
System on Drives. Opening Drives requests one `--once` refresh without starting
a second watcher, and leaving the page leaves the global watcher/activity alive.
Removing the device removes the activity.

With `driveActivity` false no watcher starts and no drive activity exists;
opening Drives takes exactly one `--once` snapshot and renders it. Row actions
(open, mount, unmount, eject) are explicit `bin/island-disks --action` calls
for the selected device paths, with no auto-mount, formatting or `--force`.
Actions re-read state, keep busy rows with their real error, and eject refuses
until every mount point is unmounted. Internal non-removable disks are filtered
out by the helper parser.

#### VPN

`Island.qml` owns one global `VpnSource` backed by `bin/island-vpn`. With
`vpnActivity` true it refreshes on page entry and polls at fixed `Vpn.POLL_MS`
(30 s), independent of page visibility; disabling stops polling immediately and
stops background helper work. With `vpnActivity` false there is no poll timer
and no automatic status read; the VPN section shows the disabled notice and
one explicit Refresh performs the single read. While enabled, the global
source keeps polling and retaining state after the section closes; when
disabled, leaving the section releases status/action processes and clears page
state.

The helper reports only installed, configured, readable Tailscale/NordVPN
providers, real connection state/server when present, and errors; absent or
unconfigured providers produce no row and the helper invokes no provider CLI
for them. Connect/Disconnect validate state,
invoke only the provider action without `sudo`, and always re-read status;
permission/group errors remain visible, and transitional states hide actions.
No authentication flow, exit-node selector, account setup, or duration
inference exists in Island.

#### Camera

`SystemPage.qml` owns the camera `Loader` with `source: "MirrorPage.qml"` and
`active: live && section === "camera"`. No camera helper runs and no capture
object exists at window load, System entry, or any other section. Entering
Camera explicitly runs `omarchy-capture-webcam-list`; an empty list shows the
unavailable state without constructing a camera. The loaded `MirrorPage`
receives the real `island`, `active` and `fullscreen` bindings and its
`closeRequested` maps to `leaveCamera`, which restores the previous section and
guards the Card's own Back handler via `cameraBacking`.

Back, switching sections, closing the card, a fullscreen transition, device
removal, or a player error stops and releases capture and unloads/reset the
mirror as appropriate. Fullscreen hides the window through the shell's
step-aside, which makes the page non-live, releases the camera, and resets the
section to Controls; it does not restart while fullscreen, and after leaving
fullscreen the user must enter Camera explicitly. The mirror is display-only:
no snapshot, recording or frame retention is implemented, and an unavailable
camera never gets a placeholder preview.

#### Storage, privacy and exclusions

System creates no history/cache files. DND/Focus, HUD levels, drive/VPN state,
stats series and camera frames are in memory or derived from live services.
Island writes only its plugin settings entry for these features; shelf storage
stays under the existing `shelfPersist` policy. Excluded by design: privilege
escalation/`sudo`, automatic drive actions, formatting/force, VPN login/auth,
exit-node selection and account setup, unsupported/fabricated battery or
health metrics, and camera snapshots/recording/retention.

## Live surfaces

### Timer

- Setup has the DynamicNotch ruler: pointer drag and wheel select duration;
  Start Timer calls `timerStart` with real seconds.
- Running, paused and finished states come from `TimerLogic`. Controls call
  real toggle and stop actions.
- Completion sends an `omarchy-notification-send` critical notification and
  plays the freedesktop alarm sound.
- While active, the compact timer ear shows remaining time and progress.

### Screen Recording

- Reads the real pid/status from `bin/island-record` once per second.
- Hidden unless recording is active. Shows elapsed time and a Stop action.
- Start is enabled only when `omarchy-capture-screenrecording` is present in
  the shell's tool probe. Stop runs the helper against the real recorder.

### Volume and brightness HUD

- Effective only with `hud` enabled and `omarchy.osd` listed in
  `disabledPlugins`; otherwise the HUD and its controls stay unavailable.
- Shows the existing DynamicNotch HUD activity and binds interactive controls
  to the shared `HudSource` in the Pill and in System Controls.
- Drag, wheel, keyboard step and mute request real writes through merged
  single-flight updates; pending echoes are suppressed and actual levels are
  read back. Failed writes show the previous actual level and error, brightness
  stays hidden without a controllable backlight, and no fake control is drawn.

### Camera mirror

- Lives only inside `SystemPage`'s explicit Camera section; no capture at load.
- Requires real device enumeration and device identity mapping; unavailable
  state never constructs a camera and no placeholder frames are shown.
- Releases on Back, section/page/card exit, fullscreen transition, device
  removal or player error; fullscreen does not restart capture and leaving it
  does not auto-enter Camera. Display-only, with no snapshot/record/retain.

## Activities, alerts and gestures (`Activity.js`, `Alert.js`, `Gesture.js`, `Edge.js`)

- Sources report `{ id, active, priority, text, glyph, card, ... }`.
  `normalize()` adds compact and minimal descriptors; minimal text longer than
  eight characters is shortened to seven plus an ellipsis. `cardOnly`
  activities never take the compact primary or bubble slot.
- Closed layout picks live activities by priority; the top activity drives
  the ears. Media and idle keep the clock; media shows art and EqBars. The
  next non-cardOnly activity appears in the detached secondary bubble with its
  minimal descriptor. Clicking the bubble promotes it to primary and opens its
  surface or page.
- Open layout holds each live activity's slot while it stays active, so
  controls do not move under the pointer. New activities fill free slots.
  Promotion wins the top slot while the promoted activity stays live.
- Alerts form a queue keyed by event identity. Each alert lasts 3000 ms and is
  scheduled after the previous alert's window, so close arrivals show
  sequentially without overlap or loss. Dismissal and DND suppression store
  the event key; a later push or re-read cannot reopen it.
- Automatic alerts reconcile Omarchy DND through
  `omarchy-shell notifications isDnd` before deciding; `quiet.json` is only a
  change trigger. DND suppresses automatic alerts without queueing and
  consumes their keys so clearing DND never replays them; non-automatic previews
  still show. Alerts are hidden while the card is open or the screen is
  fullscreen, and an alert blocked by fullscreen is not replayed.
- DND writes go through `omarchy-shell notifications setDnd on|off` followed by
  an authoritative `isDnd` read-back; failures keep actual state and expose the
  error. Focus is one persistent activity exactly while reported DND is on,
  survives page/card close because it is derived from the DND source, and its
  action opens System Controls with confirmation before `setDnd off`. Drive
  activity is one persistent activity while removable storage is present and
  `driveActivity` is enabled; its action opens System Drives.
- Card gestures lock to one axis after 8 px. A 48 px horizontal swipe on a
  media surface fires next/previous only when the player advertises that
  capability; a 48 px downward swipe dismisses the open card. Controls,
  sliders and scroll areas claim their drag before the card gesture layer.
  Pointer cancel ends a gesture with no action, a committed gesture fires once,
  and `Gesture.feedback()` scales the 24 px visual offset by `animationScale`.
- Edge light sweeps once for a new alert, fills for numeric progress, else off.

## Colour

- Chrome color literals live only in `Theme.js` and `Theme.qml`, except the
  black camera token, accepted artwork pixels and test fixtures.
- Text, muted text, disabled text, borders, dividers, tracks, thumbs, hover,
  pressed, selected, focus, scrim, shadow and modal states use semantic tokens.
- Accent and positive states use the theme accent. Urgent, warning, recording
  and destructive states use theme meanings with contrast correction.
- Home selected day and today marker use the theme accent, not fixed blue.
- Artwork tint is limited to the expanded media accent and falls back to the
  theme accent when it fails contrast. Compact chrome never uses artwork tint.
- Opaque black is limited to the physical camera bridge and `notch` ink.

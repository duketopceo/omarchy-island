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
absent because MPRIS has no interoperable operation. The System controls page
and interactive HUD controls (U7), expanded system statistics (U8), camera mirror
(U9), removable drives (U10) and VPN providers (U11) are not integrated yet.
No macOS-only feature is faked or shown as a dead control.

## Geometry (`Geom.js`, `Notch.js`)

All geometry is in logical pixels.

| Value | Size | Notes |
|---|---|---|
| Compact height | 32 | A taller real cutout wins |
| Camera cutout | 186 on the built-in panel | Detected physical cutout |
| Idle / media width | 334 | 186 cutout + 74 px ears, 16 px trailing inset |
| No-cutout pill width | 220 idle/media | Capsule floor, not the notched shape |
| Ear growth | Content-driven | Clamped to the screen margin in `Notch.js` |
| Home card | 720 x 224 | Clamped to screen width minus 16 |
| Utility card | 640 wide | 190–420 tall, measured from content; Calendar and Reminders use a fixed 344 px card height |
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
the capsule floor.

## Shape and layering

- One black body from `Shape.js`, drawn as a filled outline.
- Compact: flat top, upper shoulders inset, rounded lower corners. The
  physical cutout merges into the black top.
- Expanded: rounded card. `IslandWindow.qml` passes the body's live top and
  bottom corner radii into `Card.qml`; Home's output picker uses the same radii
  so its overlay matches the containing card during a resize.
- Home is full-bleed under the inert camera band. Utility pages draw their
  header below the same band.
- Alerts and cards replace the same body rather than stacking a second window.
- The secondary activity bubble is a detached capsule inside the same
  layer-shell surface, offset to the right, left or below the body with an
  8 px gap and never overlapping it. It hides while the card is open or the
  screen is fullscreen; activating it promotes the activity to primary.
- Layer namespace `omarchy-island`. Fullscreen windows suppress card and
  alerts.
- Body and cards are opaque black. The player progress, selected Home control
  and calendar event markers use the theme accent or media tint. There is no
  full-card album colour wash.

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

- Omarchy's `Style.font` supplies the shell family and sizes.
- Home uses compact metrics: 9–11 px for badges, eyebrow and secondary lines,
  13 px for controls and body, 17 px for the track title. Calendar labels are
  9–14 px across header, week strip and event text. Media lyrics use 11–14 px
  with the active line in accent; utility tabs are 13 px.
- Compact notch text stays at Omarchy's compact size.
- Muted text is drawn with `Color.muted` or explicit white opacity; it is not
  a second dark colour on black.
- `sansFont` switches to Omarchy's proportional sans. Off uses the shell
  monospace face.
- Text uses the theme popup text colour or white on black.

## Spacing and controls (`Layout.js`, `Card.qml`, `HomeView.qml`, `MessagesPage.qml`, `ShelfPage.qml`)

- `Layout.js` defines the shared 4 px grid; view geometry reads from it.
- Utility frame: 24 px side and header padding, 28 px chip row starting at
  y 40, and 8 px bottom padding. Content begins at y 72. Tabs use 4 px gaps;
  labeled tabs are at least 64 px wide with 24 px horizontal padding.
- Home: 24 px side padding. Header shortcuts sit in a 32 x 28 px action row
  with 4 px gaps. The left column is 432 px wide: 112 x 112 player art,
  16 px art gap, and a 304 px track stack. `MediaControls` occupies the
  track stack with 20 px left inset and 48 px reserved for the headphones
  button; the lyrics pane shares that width. Idle quick tiles are 44 px high
  in a 2 x 2 grid with 8 px gaps.
- Calendar column is 216 x 144 px and is rendered by `CalendarHomePanel` at
  the same grid origin. Its header holds month/year navigation, a 64 px left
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

## Pages (`Pages.js`)

The page set is Home, Messages, Shelf, Settings, Timer, Screen Recording,
Calendar and Reminders. Home, Timer, Calendar, Reminders and Settings always
exist as reachable pages; Calendar and Reminders do not become chips.

- `PAGE_IDS` fixes utility chip order: Home, Messages, Shelf, Settings.
- `EXTRA_IDS` holds Timer, Screen Recording, Calendar and Reminders.
- `ALWAYS` marks Home (`music`), Settings, Timer, Calendar and Reminders.
- Messages exists when `messages` is on and Blip state is readable, not only
  when there are unread chats. Shelf depends on `shelf`.
- Screen Recording exists only while Omarchy's recorder reports an active pid.
- Timer, Screen Recording, Calendar and Reminders are reachable pages but never
  tab chips.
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
- `utility` -> Messages, Shelf, Calendar, Reminders or Settings with the
  utility header. Calendar receives the card's `focusEvent` and opens that
  event's detail; Reminders tracks whether it came from Calendar so Back
  returns to Calendar or Home. The Calendar header carries a Reminders button.

Utility heights are measured from content and clamped to 190–420, except
Calendar and Reminders, whose card height is fixed at 344 px (their page
components also report `heightFor() = 344`). Home has a fixed 224 px body
height. Neither changes while that surface remains open.

## Home contract

### Header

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
- System: Volume HUD, Charging, Privacy dots, Bluetooth.
- Changes save immediately to the plugin entry in shell.json. Identical values
  are not written. Each toggle and choice belongs to exactly one group.
  Numeric values clamp to typed bounds; enum values accept only listed options.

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
- Card gestures lock to one axis after 8 px. A 48 px horizontal swipe on a
  media surface fires next/previous only when the player advertises that
  capability; a 48 px downward swipe dismisses the open card. Controls,
  sliders and scroll areas claim their drag before the card gesture layer.
  Pointer cancel ends a gesture with no action, a committed gesture fires once,
  and `Gesture.feedback()` scales the 24 px visual offset by `animationScale`.
- Edge light sweeps once for a new alert, fills for numeric progress, else off.

## Colour

- Body: opaque black.
- Text: theme popup text or white.
- Accent: theme accent, or the validated art tint where available.
- Home selected day uses macOS-like blue; active recording uses macOS-like red.
- Privacy dots, unread badges, edge light and alert glyphs use theme or fixed
  semantic colours defined in their QML components.

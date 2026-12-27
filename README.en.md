# ZIDEKICK – Bike Computer for Zwift

[Deutsch](README.md) · **English**

A navigation map that runs next to Zwift and the Companion app. It shows the selected route, your
own position, the part you have ridden and the distance still to go. On loop courses the display
starts over with every new lap.

The app sends no ride data to Zwift. It only reads, with one exception: on request it presses the
arrow keys on the Zwift PC to turn and to make a U-turn (see below; can be switched off).

## Everything stays with you

- ZIDEKICK runs entirely locally on your computer and in your home network.
- No server on the internet, no cloud, no tracking. The small server for the map on your phone
  only runs in your home network.
- The only outside connection is to your own Zwift account.
- Zwift's files stay untouched: ZIDEKICK only reads them.

**Platforms:** Windows is officially supported. For macOS (13.5 or later, Apple chip and Intel) there is a [test version as a pre-release](https://github.com/zidekick/zidekick/releases/tag/v0.10.0-mac-test2) with a guide. Please report navigation and steering results from a real ride in an [issue](https://github.com/zidekick/zidekick/issues/new/choose).

## What auto-steer is for

In races and on routes you pick in Zwift, Zwift turns by itself. ZIDEKICK's auto-steer has
nothing to do there. It only acts in three cases:

- on **your own routes** from the ZIDEKICK route planner,
- **after leaving** a Zwift route,
- on a **follow-on route** after the chosen one.

This is how an own route works: you start any route in Zwift and then leave it for your own. Your
own route only exists on the ZIDEKICK map, and auto-steer follows it.

- You have to switch auto-steer on yourself. It is never active when a ride starts.
- It only passes on the arrow keys (← and →) you would otherwise press yourself.
- Nothing in Zwift's data or logs is changed.

How it works in detail is described under [Auto-steer](#auto-steer-auto).

## Download

The latest version is under [Releases](https://github.com/zidekick/zidekick/releases/latest) as
`ZIDEKICK-<version>.zip`. ZIDEKICK is not digitally signed (yet), so Windows warns:

- **When downloading**, the browser may say the file “isn't commonly downloaded”. In Edge: the
  file in the download list → “…” → “Keep” (if needed “Show more” → “Keep anyway”).
- **Before extracting:** right-click the ZIP file → “Properties” → tick **“Unblock”** under
  “Security” at the bottom → “OK”. Only then extract it (e.g. to `Documents\ZIDEKICK`). This way
  there is no “Windows protected your PC” message when starting and no security warning on every
  start.

Already extracted without unblocking? In the ZIDEKICK folder, type `powershell` into the address
bar, press Enter and run `Get-ChildItem -Recurse | Unblock-File`. This clears the mark on all files
in the folder.

## Getting started

1. Double-click `ZIDEKICK starten.cmd` once. That is all: the window that shows briefly closes by
   itself, ZIDEKICK keeps running invisibly in the background and the browser opens the **control
   panel** (`http://localhost:8787/steuerung`) automatically. If starting fails, the window stays
   open with the last log lines. (`npm start` still runs in the foreground with output in the
   window.) Afterwards the folder contains the shortcuts **“ZIDEKICK”** and **“ZIDEKICK Run”** with
   the ZIDEKICK icon; use them from then on. A `.cmd` file cannot have its own icon, so ZIDEKICK
   creates them on every start (also after the folder has been moved). Alt-drag them to the desktop
   or pin them to the taskbar if you like.
2. In the control panel, sign in once with your Zwift account. The language is at the top right,
   cycling or running under “Settings”. To stop it: “QUIT ZIDEKICK” at the bottom of the control panel. Closed the control panel by
   accident? Double-clicking again reopens it without starting ZIDEKICK twice.
3. On a phone or tablet in the same Wi-Fi: scan the QR code in the control panel under “Open the
   map” with the camera. This also pairs the device: only paired devices may turn, switch
   auto-turn and change routes; any device may view. Without a camera (e.g. in the app on the home
   screen): choose “Pair device” in the map’s menu ☰ and enter the code from the control panel.
   If you want an app icon, the steps are there under “Set up as an app,
   certificate, code does not work”. On first start the Windows firewall asks to allow
   Node.js on the private network.

### Updating

1. Close the running ZIDEKICK with “QUIT” in the control panel. Otherwise the double-click only opens
   the old version that is still running in the background.
2. Extract the new ZIP and double-click `ZIDEKICK starten.cmd` there.

Your own routes, sign-in, settings and learned data are back right away, because they are not in the
program folder but in a fixed place per user:

| System | Data folder |
|---|---|
| Windows | `%LOCALAPPDATA%\ZIDEKICK` |
| macOS | `~/Library/Application Support/ZIDEKICK` (untested) |
| Linux | `~/.local/share/ZIDEKICK` (untested) |

The folder is hidden. In the control panel under “Advanced”, **“Your data”** shows the path and **“Open folder”** opens it.

**Coming from 0.6.1 or older:** there the data was in `data` inside the program folder. On the first start
ZIDEKICK looks for older versions next to the new folder and copies the most recently used data; the old
folder stays unchanged. If it is somewhere else, enter it in the control panel under “Advanced” → “Your data” →
**“Take over data from an older version”**. This only adds what is missing.

**Removing:** delete the program folder and the data folder.

In a Git checkout (folder with `.git`) the data stays in `data/` next to the program, and `--daten <folder>`
sets a different folder for one start. Wherever this page says `data/…`, it means that data folder.

### New roads in Zwift

When Zwift releases new routes, roads or maps, restarting ZIDEKICK is enough: start Zwift once so it can
update, then close ZIDEKICK with “QUIT ZIDEKICK” in the control panel and start it again. ZIDEKICK reads
Zwift's data afresh on every start. You don't need a new ZIDEKICK version for this; only a completely new
world needs a ZIDEKICK update before it appears in the route planner.

### Windows warning on first start

ZIDEKICK is not signed by Microsoft. If the ZIP file was not [unblocked](#download) before
extracting, Windows shows “Windows protected your PC” (Microsoft Defender SmartScreen) the first
time you double-click `ZIDEKICK starten.cmd`. This is normal for small open-source projects:

1. Click **“More info”**.
2. Click **“Run anyway”**.

Windows won't ask again after that. If you want to check what runs first: the complete source
code is in this repository.

### macOS source checkout

Install Node.js 22 or later. Start with `Start ZIDEKICK.command` or run `npm start` from the
checkout and open `http://localhost:8787/steuerung`. Use `npm run demo` for a simulated ride
using the installed Zwift routes. ZIDEKICK reads the world archives from
`~/Library/Application Support/Zwift` and logs from `~/Documents/Zwift` when present.

Running the steering helper from source and running the native tests require Apple’s
command-line tools with Swift. Without them the source launcher can still display the map.
Steering requires Accessibility access for the app running
the helper. Keep Zwift in front and test a manual turn before enabling Auto on the map.
Use `npm start -- --nur-lesen` to disable steering.

Ready-made DMGs are available as a [test version](https://github.com/zidekick/zidekick/releases/tag/v0.10.0-mac-test2). They are not registered with Apple: on first start, allow ZIDEKICK under **System Settings → Privacy & Security** with **“Open Anyway”**.

### Zwift installed somewhere else?

ZIDEKICK looks for Zwift itself: the data (routes and `Log.txt`) in `%LOCALAPPDATA%\Zwift` or
`Documents\Zwift`, the program where Windows lists it as installed, otherwise under
`C:\Program Files (x86)\Zwift`. On macOS the locations are guesses (`~/Documents/Zwift`,
`~/Library/Application Support/Zwift`, `/Applications/Zwift.app`).

If ZIDEKICK cannot find something, the control panel shows **“Zwift not found”** at the top. Enter the
folder there or, on Windows, pick it with **“Choose folder…”**, then **“Check and save”**. ZIDEKICK
works out whether it is the data or the program folder, remembers it and uses it right away, without a
restart. The folder above it (e.g. `D:\Games` with `Zwift` inside), the file `Log.txt` or
`ZwiftLauncher.exe` work too. If only the program folder is missing, navigation still works, just
without junctions for auto-steer and without the detailed land map. What ZIDEKICK found is listed
in the control panel under “Advanced” → “Zwift folders”, where it can be changed as well.

Look at it without Zwift: `npm run demo` shows a simulated ride at `http://localhost:8787`.
`node src/server.mjs --demo <route ID>` picks another route.

### Package for testers

`npm run paket` builds `dist/ZIDEKICK-<version>.zip` for passing on. It contains its own
Node.js (this PC’s `node.exe`), so testers install nothing: extract, double-click
“ZIDEKICK starten.cmd”. “Demo ohne Zwift.cmd” starts the demo, “Tipps für den Start.txt” explains the
steps (firewall permission, sign-in, QR code, tip to unblock the ZIP against a Windows prompt on
every start). Not
included: `data/` (sign-in, own routes, logs; learned data only as defaults, see below), `test/` and `tools/`. No map
data from Zwift is included: each PC creates it on first start from its own Zwift installation
(see “Counting and route selection”). The version in the file name comes from `package.json`.

From your own `data/`, the package's `vorgaben/` folder gets: the learned positions of segments
(`wertungen.json`), the learned start points of Zwift routes (`startpunkte.json`) and the own route
“Lightning” as a planner example (list `SAMPLE_ROUTES` in `tools/make-package.mjs`). They contain
only roads and positions, no personal data. ZIDEKICK reads them in addition to its `data/`: what it
learns itself wins, and only that is saved, so a newer package can extend its defaults. The example
route is added to the planner only on the very first start; deleted in the planner, it stays gone.

`npm run paket -- patch` raises it by one first (0.1.0 → 0.1.1); `minor` gives 0.2.0, `major`
1.0.0, and `npm run paket -- 0.3.0` sets it directly.

Changes are listed in `CHANGELOG.md` (German, included in the package). New entries go under
“Unveröffentlicht” with a line `Vorschlag: <version>`. Building with a version turns that into the
new version with its date. Without one, the build points out pending entries and the proposal.

### Control panel

The page `/steuerung` on the Zwift PC has three parts:

- **Get going:** sign-in (as long as it is missing), “Open the map” with the QR code and “My routes”.
- **Settings:** sport, appearance and HUD. The language is at the very top right.
- **Advanced** (collapsed, only on the Zwift PC): Zwift account with “Sign out”, Your data, Zwift
  folders and log. Below it “QUIT ZIDEKICK” is always visible.

On a phone the page shows only the “Open map” button instead of the QR code. In detail:

- **Zwift account:** sign in and sign out (only directly on the Zwift PC).
- **Sport:** cycling or running. ZIDEKICK then offers the matching routes and roads (see
  “Running”). A selected route and auto-steer are reset when you switch.
- **Language:** Deutsch, English, Français, Español or Italiano. This applies to the map, planner
  and control panel, including auto-steer messages. The French, Spanish and Italian translations
  live in `src/lang/` (German text → translation); improvements are welcome. Text missing there
  appears in English. `node tools/texte.mjs` lists missing entries.
- **Appearance (map, control panel, planner, data):** Light, Dark or Like device. With “Dark” the header,
  elevation profile and the buttons on the map turn slate grey like the stats bar; the map itself stays
  light. The control panel, route planner (except the map area) and data page turn fully dark. “Like
  device” follows the light or dark mode of the phone or PC. Applies to all devices; the map, the
  control panel and the planner switch at once, the data page on its next load.
- **HUD (values at the top of the map):** show or hide it and pick up to 5 values: speed, power,
  W/kg, % FTP with power zone (coloured as in Zwift: Z1 grey, Z2 blue, Z3 green, Z4 yellow, Z5
  orange, Z6 red), cadence, heart rate, gear, gradient, climbing (metres climbed on this ride, the same value as in Zwift's FIT file). Set the order in the preview below: drag a
  tile left or right with your finger or mouse. W/kg and % FTP use weight and FTP from your
  Zwift profile (re-read every 10 minutes). Speed, power, W/kg and heart rate show the average (Ø)
  after a tap. It also works right in the navigator: a long press on a tile (right-click on a PC)
  lists the values not currently in the bar; tap one to replace the tile. Optionally a thin **draft bar** below the bar. Zwift sends the power saved in watts;
  the bar takes the speed out, so full draft also shows as full in a slow group. Applies to all
  devices.
- **My routes:** the routes saved in the planner, sortable and filterable
  as in the planner (the choice applies to both). “▶ Ride” activates a route straight away, without opening the planner; then
  open the map and ride to the start (flag). The picked route is orange (“▶ Active”, in the
  planner too); tap again to deactivate it, and ZIDEKICK follows the Zwift route again. Works while
  riding as well (route in the same world; auto-steer switches off on a change).
- **Log** (under “Advanced”, only on the Zwift PC): everything ZIDEKICK reports, updated live. “Copy”
  puts it on the clipboard for bug reports. It is also written to `data/protokoll.log` (ZIDEKICK Run
  and other ports: `data/protokoll-<port>.log`; above 2 MB the file is moved aside as
  `.alt.log`).

The choice is stored in `data/einstellungen.json` and applies again on the next start. Open maps
on phone or PC reload by themselves after a change of sport or language. These settings can also be
changed from the phone; signing in cannot. The control panel opens automatically on start; `--ohne-fenster`
prevents that. Demo servers do not store settings.

### Route planner

`http://localhost:8787/planer` (in the control panel at “My routes” → “Open route planner”, also works from a
tablet): plan your own routes by clicking, similar to Komoot.

- **Click** on a road to set a waypoint. It snaps to the nearest rideable road (at most 200 m
  away). A click on the planned line inserts the point there, otherwise it is added at the end.
- **Drag** moves a waypoint; dragging elsewhere moves the map. **Double-click** a waypoint to
  delete it. There are also “Undo” and “Loop” (back to the first point).
- Between the points the planner takes the shortest way over Zwift’s road network. It only uses
  turns that Zwift offers at junctions or that a Zwift route rides, and only roads for the chosen
  sport. If you have to turn around somewhere, it says so below the figures (in Zwift: key ↓);
  an extra waypoint often avoids it.
- At the bottom you see length, elevation gain, turns and the elevation profile coloured by
  gradient. Moving the mouse over it shows the spot on the map.
- **Segments:** the “Segments” button at the bottom right shows or hides sprints (green) and KOMs
  (red) on the map (default: off; the choice is remembered), with a bar at the finish and, from
  medium zoom, their length (and gradient). This only affects the map: the route always knows its
  segments. They depend only on the road section and
  direction, not on the Zwift route. If any lie on the planned way, a coloured band below the
  elevation profile marks them; on the map they appear on your own route as usual.
- **Getting there:** the small flags are the start points of the Zwift routes. Below the profile
  it lists which Zwift routes get you to the beginning of your own route fastest, with the
  distance to it (at most 15 km). Start that route in Zwift and then ride to your own route.
  “(+N)” means N more Zwift routes start at the same spot. Tap it to see them.
- Only routes that Zwift’s route selection offers are suggested. ZIDEKICK reads that list once a
  day from Zwift’s game catalogue while you are signed in and stores it in
  `data/zwift-routenauswahl.json`. Until then only event routes and workout laps such as
  “4 x 4 Min Lightning Laps” are left out.
- **Save** stores the route in `data/eigene-routen.json`; “My routes” opens or deletes them. Routes
  for the current sport are shown, sortable by last saved, name, distance, elevation, steepness
  (m/km) or world; the arrow next to it reverses the order. Below that you can filter
  by world and distance (cycling: up to 25, 25–50, 50–100, over 100 km; running: up to 5, 5–10,
  10–20, over 20 km). The browser remembers the choice.
- Lengths come from Zwift’s own road curves. In the tests the planner reproduces most Zwift loop
  routes in Watopia and Paris to within 3 % (`npm test`).

#### Riding your own route

- **Switch “active”** (next to the route name, or ▶ in “My routes”) saves the route and picks it
  in ZIDEKICK. The map then shows it with ✎ in front of the name. Zwift itself does not know it,
  because Zwift cannot load custom routes. Switch off: ZIDEKICK follows the Zwift route again.
- The orange **“Map”** button next to it goes straight to the map. This matters most in the
  home-screen app, where “Back” closes the app.
- In Zwift, start one of the suggested Zwift routes to get there. Your own route stays selected in
  ZIDEKICK even when Zwift reports a route. Until the start ZIDEKICK guides you with “To the start
  of the route” (up to 10 km away, with an elevation profile of the approach – good as a
  warm-up); the flag on the map marks the start.
- The flags of the Zwift routes in the planner sit where Zwift drops you when you start from the
  route selection (from the free-ride lead-in in the route data). At every ride start ZIDEKICK
  remembers the real spot in `data/startpunkte.json`; that one wins from then on.
- Turn words (“left”, “right”, “keep left” …) come from Zwift’s own junction table (turn type and
  the order of the options from left to right), not from the map.
- ZIDEKICK only locks on within the first 500 m of the route. If you ride on the middle of the
  route for about a minute, that counts as joining it there on purpose.
- Along the way you get the turn hint at every junction, as with an activated Zwift route,
  plus laps and remaining distance. Planned U-turns are announced as “U-turn in …” (in Zwift key ↓;
  auto-steer does not turn around by itself).
- **Auto-steer** (junction symbol at the bottom right) picks ← / → at junctions as usual. Without it you tap the direction
  yourself or press it in Zwift.
- If you activate another route (or “Back to Zwift’s route”), your own route is
  deselected. Saving in the planner updates it right away.
- In demo mode ZIDEKICK rides the selected route, including your own. Nothing is pressed.

### Running

Running is chosen in the control panel. It is the same server and the same address:

- Button “Heading up” / “Overview”; pace (min/km) instead of speed; power and gear are left out.
- Only running and mixed routes are offered (Zwift’s `sportType` 2 or 3, or a name “… Run”). The
  ways to them use all roads you are allowed to run on.
- Auto-steer works for running just as for cycling; branches onto bike-only roads do not count there.
- The log goes to `data/lauf.jsonl` instead of `data/fahrt.jsonl`.
- `ZIDEKICK Run starten.cmd` (or `npm run laufen`) still exists: it starts straight in running mode on
  port 8788 (on the home network `https://…:9444`), for example for a separate app shortcut on
  the phone. Never run two ZIDEKICKs at the same time: both ask Zwift for the position, and together
  they would exceed Zwift’s request limit.

Demo: `node src/server.mjs --laufen --demo 263936293` (“That's Amore” in Watopia).

## Using the map

| Button or gesture | Effect |
|---|---|
| “Heading up” / “Overview” (bottom) | Switches between following you with the direction of travel up and the whole route. The button names the view it switches to |
| “+” / “−”, mouse wheel, two fingers | Zoom |
| Drag | Move the map; while following it returns to the rider after 5 seconds |
| Double-click | Reset the offset |
| ⟳ | Rotate the overview by 90° (only shown in the overview) |
| ⛶ | Full screen on/off |
| ☰ (top right in the white bar) | Menu: control panel and route planner, each in a new tab. This way a phone (QR code or app icon) reaches the control panel without typing an address |

The map buttons sit at the bottom left, auto-steer (junction symbol) at the bottom right, with the route offers
above them. The white bar at the top shows the route, the progress bar and “ridden · Total · to go”
(lap and whole ride). Speed, power, heart rate, gear and gradient sit in a dark bar at the top of
the map, modelled on Zwift’s HUD: large numbers, small units, no labels. Turn hint and segment
banner move below it automatically. The browser remembers view and zoom level per device.

## Turning and U-turns by tap

Buttons for turning and U-turns sit on the right edge of the map. A tap triggers the arrow key on
the Zwift PC that Zwift uses for it (← and → choose the direction at the next junction, holding ↓
makes a U-turn). This is the only place where ZIDEKICK does more than read.

- ← and → only appear when there is a choice to make: a route offer at the bottom or a turn hint
  at the top left. Afterwards they stay for another 8 seconds.
- ZIDEKICK reads from Zwift’s log what Zwift has registered: the queued direction is marked on the
  button, above it you see “Zwift has queued ‘left’ for the next turn”, and after the junction
  whether Zwift turned or stayed on the route. The last key press before the junction counts.
- “U-turn” only appears while there is no choice pending, i.e. when riding freely, or when the
  hint itself says “U-turn”.

- Zwift only accepts ← and → as a turn choice shortly before a junction, even during a route and
  without a mouse click. Outside that window the same keys scroll through Zwift’s blue action bar.
  ZIDEKICK reads the window from Zwift’s log: before it, ← and → are grey and do nothing. If
  Zwift offers exactly two branches, the button says where it leads when that is not its arrow
  direction (e.g. “straight on” under ←).
- It only works when Zwift is the active window on the PC. Otherwise ZIDEKICK triggers nothing and
  shows a hint.
- Only paired devices (QR code or code from the control panel) and the Zwift PC itself can trigger
  these keys. The control panel lists the paired devices and can remove them again.
- On macOS, steering requires Accessibility permission. Use `--nur-lesen` to switch steering off.

### Auto-steer (“Auto”)

At junctions Zwift always turns the way its own route, loaded in Zwift, requires. If you ride a
different activated route, you would have to press ← or → yourself at every junction.
The switch with the junction symbol at the bottom right of the map does that for you.

- The switch appears as soon as a route other than Zwift’s is activated. Off: grey
  symbol. On: filled orange. On, but ZIDEKICK is still finding its place on the route (locking on
  after the start or a break, with no known way there): orange outline that pulses; it turns again once
  locked on. It is off again for every new chosen route.
- On the way to the route (approach to the start of an own route, or back after leaving it)
  auto-steer follows the way ZIDEKICK shows: at each junction it takes the branch this way
  continues on. Since the way is recalculated with every measurement, it only presses a key when
  two measurements in a row give the same branch. U-turns stay with the rider, and while you are
  already on roads of the route and ZIDEKICK has just not locked on yet, it waits as before. To
  ride a different way on purpose, switch it off.
- As soon as Zwift accepts the turn choice, ZIDEKICK looks up the junction in Zwift’s junction
  table (road.xml). From the further course of the chosen route it sees which branch it takes and
  presses ← or → once. It then checks in Zwift’s log whether Zwift queued that direction and
  shows the result above the map.
- If Zwift’s log reports no turn window (seen in Paris), auto-steer takes the window from the
  junction table. At 97 recorded junctions it always started while Zwift still accepted the
  choice. The check then uses Zwift’s decision at the junction (“Chosen Branch”).
  The same applies to ← / → by tap, also on the way to the route: some Zwift sessions do not write
  the window to the log at all (as on 23 Nov 2026) but still accept the key.
- If Zwift reports nothing one second after a key press and the window is still open, ZIDEKICK
  presses the same key once more. On 23 Nov 2026 Zwift once swallowed the first press without any
  trace in the log and only took the second.
- If Zwift offers three directions and the route goes straight on, auto-steer goes step by
  step: each key moves Zwift’s selection by one place. It presses ←, reads in Zwift’s log what
  is queued, then keeps pressing towards the middle until Zwift reports “straight on” (at most
  three key presses). If the junction is not in the table, the map says what to pick by hand.
- Checked on recorded rides: 97 junctions as Zwift, 4 different (mostly a manual choice), 26
  without a decision (mostly away from the chosen route).
- In the demo “Auto” never presses a key and only shows what it would press.
- `--nur-lesen` also switches auto-steer off.

## Full screen and installing as an app

- The ⛶ button at the bottom left hides the address bar and system bars. This works in any
  browser, without installing.
- The page includes everything needed to be installed as an app (name, icon, full-screen start).
  Chrome on Android only offers “Install app” if it trusts the page’s certificate, i.e. after
  setting up the certificate (see below). On iPhone/iPad: Share → “Add to Home Screen”; started
  that way there is also no X from Safari’s full screen.
- Create the app icon only after setting up, on the https page: for the device the http and https
  addresses are two different apps, and an app created via https without a trusted certificate
  forgets on every start that the warning was already confirmed.

## Keeping the screen awake

The screen stays on without any setup. The map prefers the browser’s screen lock (Wake Lock). That
only exists on secure pages, so on the Zwift PC under `http://localhost:8787` or via https.
Otherwise the map plays a tiny, silent video (`public/wach.mp4`, black, 10 s) invisibly in a loop.
While a video is playing, Android, iPhone/iPad and Chromebook keep the screen on. If the browser
only allows that after a touch, the top left briefly shows “Tap once to keep the screen on”. This
uses a bit more battery than the Wake Lock and needs checking on the real device.

So the certificate is optional (menu ☰ → “Certificate”). It is worth it for installing the app on
Android and iPad and for the more economical Wake Lock. For phone or tablet the QR code shows the
http address (opens without a warning). The map checks there in the background whether the device
trusts the ZIDEKICK’s certificate. The check uses its own port (9543) with a second certificate issued by ZIDEKICK’s
certificate: a warning clicked away earlier in the browser only applies to the certificate shown
then and so does not count as “trusted”.

- Yes: it switches to the https address (port 9443) by itself.
- No: it stays on http, without a note. The page `/zertifikat` (in the menu) offers the certificate for
  download and the steps for iPhone/iPad, Android and Chromebook; afterwards the page checks by
  itself and switches to the map. If Chrome blocks the download (because the page uses http),
  choose “Keep” in the download bubble.
- Via https with the warning only clicked away: a note for 20 s that the warning will come back.

ZIDEKICK creates the certificate itself (`data/https.json`, the key stays on the PC). It is built as
its own root, because iOS and Android only permanently trust those, but limited by name
constraints to `localhost` and this PC’s addresses: no device accepts a certificate issued with it
for any other site. The pages themselves show a certificate issued by it (also in
`data/https.json`); Chrome on Android does not accept the root directly as a site certificate, even
when installed. If the PC’s address changes or it expires after about a year, ZIDEKICK creates
a new one; the map then stays on http until it is set up again. It still works without setting up: open the https
address and confirm the browser warning.

## Elevation profile

- A tap on the elevation profile shows the next 1000 m (and 100 m behind you) in close-up. The
  area is coloured by gradient: blue downhill, green up to 3 %, yellow up to 6 %, orange up to
  9 %, red above. The gradient per 100 m is shown above it, with marks every 200 m at the bottom.
  The height scale adapts, so small rollers become visible too. The close-up runs across the end
  of the lap and also applies on the lead-in.
- Another tap switches back to the full view. The chosen view is remembered.
- On the way to the route the profile shows exactly that way instead of the route: off the route,
  on the link between lap end and lap start, and on the way to the start of an activated route.
  This applies up to 3 km away (up to 10 km to the start of your own route); after that
  1 km of the route itself follows, and an orange line marks where you join. The heights come
  from Zwift’s road network and match the route data to the decimetre, also on roads no route
  uses. The gradient at the bottom uses that way as well.

## Climb Portal

When you ride through Zwift's Climb Portal, the navi switches to the climb by itself. The top
shows "Portal" next to the name, with the kilometres and metres of climbing to the finish arch,
and the elevation profile below. After turning around it shows the descent, and back in the
world the route again. ZIDEKICK reads the course and heights from Zwift's data on the PC.

The climbs (all 55, including Col du Télégraphe, Tourmalet, Stelvio, Trollstigen, Galibier, Puy de Dôme, Madone, Couillole, Mt. Fuji, Mt. Hamilton, Croix de Fer, Madeleine, Sarenne, Hautacam, Aspin, Sa Calobra, Poggio, Old La Honda and the classics hills in Flanders and the Ardennes) get a map from **OpenStreetMap** in the style of the other maps, north up, with
roads, forest, water, towns and peaks. ZIDEKICK fits it onto Zwift's course on your own computer.
Because Zwift rebuilt many climbs only roughly (such as the Tourmalet) and shows only a coloured
band inside the portal anyway, every map is stretched onto Zwift's line like a rubber sheet, so towns
and junctions sit at the right point of the climb; the note in the corner then says “fitted to Zwift’s road”. Where the road was found only from the elevation
profile (such as the Stelvio), the map shows no roads other than Zwift's course.
If the course does not match reliably, the navi shows the climb without a map. Map data:
© OpenStreetMap contributors, ODbL 1.0 ([karten/portal/LIZENZ.md](karten/portal/LIZENZ.md)).

The lead-in in France now runs all the way to the portal. The portal location in Watopia has not
been measured yet.

## Data page

At `/daten` (menu of the map, in the control panel under "My rides") ZIDEKICK shows the rides you have completed since
ZIDEKICK started recording, in three groups: own routes, Zwift routes and Climb Portal.
Each full lap is its own attempt; "almost complete" means at least 90 % and then switching straight to
another own route. Zwift routes ridden in the same session as an own
route (before or after it, e.g. to get into the world) are not counted. For edited own
routes only rides of the same version are compared, older ones are greyed out; deleted routes keep their
rides and are marked "deleted". If the recording began mid-lap (at 50 % at most), the lap counts up to
the finish as a partial lap, e.g. "from 6 %"; its time is not comparable with full laps, so it is never
preselected. The groups of the list can be collapsed, and a world filter above it shows only the own
and Zwift routes of one world.
An overview comes first: total time, distance and climbing, this week, best values (a click opens the
ride), weekly bars, time in zones, and the most recently and most often ridden routes. Partial laps
count everywhere, best values included. Light or dark follows the map setting.
Totals, "this week", the weekly bars and time in zones cover all Zwift rides from Zwift's FIT files
(`Activities` folder), including those before recording began, with the ride to the route, stretches
between two routes and free riding; that part shows grey as "no route" in the weekly bars. Best values,
"recently ridden" and "most ridden" come from the route rides. In the control panel small bars next to
"Open data" show the km of the last 8 weeks.

Each ride shows average, NP, IF, maximum and the best 5 s, 1 min, 5 min and 20 min (with W/kg), power
zones as rings, an elevation profile with speed, power, heart rate, cadence and gear, a zone band and a
km table. You can switch between rides. Above the profile you can pick several values at once (one ride: all,
two rides: two, three or more: one, more if there is room); table and profile show all of them, in the profile the one picked last as a solid line, the others dashed (legend with ranges below). The values come from Zwift's FIT activity file when it matches
the ride, otherwise from ZIDEKICK's own recording. Everything stays on your PC; nothing is uploaded.

From now on ZIDEKICK also records FTP, weight, gear and segment results. For older rides you can enter
FTP and weight on the data page under "for older rides"; the values are recalculated, after the ride if
you are riding.

## Ride time and averages

- At the top right, next to a stopwatch icon, is the time of the whole ride (h:mm:ss), from
  Zwift’s counter since the start of the ride, so across route changes. Between two updates the
  display keeps counting by the second. The user name is no longer shown there.

- Speed, power and heart rate in the HUD bar can be tapped: one tap shows the ride average there
  (green with “Ø” in front of the number), another tap the current value again. The choice is
  remembered.
- Average speed comes straight from Zwift’s counters (distance ÷ time since the start of the ride)
  and covers the whole ride.
- Zwift does not provide average power and heart rate. The app averages the readings itself,
  weighted by time (0 W while coasting counts, heart rate 0 = no sensor does not). They only count
  from the start of the app and without gaps over 30 s.

## Segments and gear

- Sprint and KOM segments are outlined in colour on the map (green = sprint, red = KOM) and marked
  as stripes in the elevation profile. From 1 km before, a banner with a countdown in metres
  appears; during the segment it counts down to its end.
- Zwift’s route data gives neither the name nor the type of a segment. The app derives the type
  from the terrain: a section with at least 15 m of climbing and 1.5 % gradient counts as a KOM.
- The position of segments in Zwift’s route data is not reliable everywhere. So the app learns:
  as soon as Zwift has timed a segment, it remembers its exact position from Zwift’s timing
  (`data/wertungen.json`) and shows it correctly on all routes from then on. Short sprints (up to
  750 m) usually exist in both directions with a shared finish banner: the opposite direction ends
  at the same finish and starts about as far before it on the other side. Once a sprint is learned
  in one direction, the app derives the opposite direction from it until Zwift’s timing provides
  it exactly. This does not apply to KOMs and longer sections.
  `node test/learn-from-logs.mjs` catches up on earlier rides, `node test/segmentcheck.mjs` shows
  which ridden segments the app knows correctly.
- The gear comes from Zwift’s log and is only shown with virtual shifting.

## Counting and route selection

- The app counts ridden and remaining kilometres like Zwift, by position along the course. The
  first lap includes the lead-in, later laps do not. The lengths and the number of completed laps
  come from Zwift’s log of the current session.
- The lead-in is drawn dashed. If it is not in Zwift’s route data, a dashed straight line to the
  start of the route is shown.
- Your own position is always shown, even away from the stored course.
- Turn hints: on an activated route, the app shows the next turn at the top left from
  600 m before (“Left in 120 m”, at forks “Keep left”) and a white arrow at the junction. If you
  have left a route, it shows the way back in yellow; if you ride it in the wrong direction, it
  says “U-turn”. On the route chosen in Zwift only the way back appears, because Zwift follows it
  by itself anyway.
- Road network and junctions: besides the routes ZIDEKICK reads Zwift’s own road table
  (`road.xml` from `C:\Program Files (x86)\Zwift\assets\Worlds\worldN\data_1.wad`). It contains
  every road as a curve and, at every junction, which branches Zwift offers per direction. So
  route offers, turn hints and the way back to the route also know branches and connecting roads
  no route uses, and the map shows these roads too. Start pens and dead ends without an exit are
  left out. The data is unpacked on first use and cached in `data/roads/`; after a Zwift update
  this happens again. If the Zwift installation is missing (other folder:
  `--zwift-install <folder>`), ZIDEKICK works with the routes only, as before.
- If the road network soon reaches the start of another route (preferably within 2 km, otherwise
  up to 5 km) and the turn needed is at most 450 m ahead, it appears at the bottom as an offer: a
  short chip with direction arrow, name and length. No arrow appears on the map for it. A tap on
  the chip activates the route; from then on the white turn hint shows the way. “Back to
  Zwift’s route” only appears as long as you have not left the route chosen in Zwift since
  picking. Once you leave it (or Zwift reports “Leaving Route”), the button only comes back after
  a new activation. This only changes the display: in Zwift itself you still have to turn or
  pick the route. If Zwift reports a new route, that one applies again.
- Pure running routes are not offered in the cycling mode (use the running mode for those, see
  “Running”). ZIDEKICK recognises them by Zwift’s sport field (`sportType` 2), not just by the name
  “… Run”. Among them are e.g. “Rues in Rythme” and “Paris Pacer” in Paris or “That's Amore” and
  “5K Loop” in Watopia. Their data often does not fit for cycling: “Rues in Rythme” is missing
  1.5 km between lap end and lap start.
- Map and app have a light design in the style of Google Maps: water blue, meadow and forest
  green, beach and desert sand-coloured, rock and snow grey. Roads are white bands with a grey
  edge, bridges have a darker edge. The remaining course is orange, the ridden part blue, the turn
  hint a dark arrow.
- All worlds have a fine land grid (4–6 m) with coasts, rivers, lakes, meadow, forest, beach,
  desert, rock, snow and built-up areas. The coast is drawn as a stronger blue shoreline, roads
  over water as bridges. The grid comes from Zwift’s own overview maps installed with Zwift
  (`C:\Program Files (x86)\Zwift\data\Noesis\Blend_Data\Resources\Worlds\worldN`).
  **It is not part of the project:** ZIDEKICK creates it in the background on first start, on your
  own PC from your own Zwift installation, and stores it in `data/land/` (about one minute for all worlds,
  log in `data/land/erzeugen.log`). Until it is done the map shows the terrain computed from road
  heights; after reloading the page, the fine grid. After a Zwift update with new maps this
  happens again automatically.
  Only the class per cell is taken over; drawing uses the app’s colours. The tiles have no
  position data. `src/landbuild.mjs` aligns each tile with Zwift’s roads: it searches for the
  rotation, scale and offset at which the route points lie on the drawn roads (usually 95–100 %).
  The measured position (only these numbers) is kept in `src/landfit.json` so that not every PC has
  to search again. If the tiles no longer match, it searches anew (about 30 s per world). By hand:
  `node src/landbuild.mjs` (or only some worlds, e.g. `… 10 11`); `--neu` measures the position
  again and saves it to `src/landfit.json`.
- Place names exist only in Watopia (about ten, computed from where the routes run). Crit City
  has no fine grid (the map could not be aligned reliably); there the terrain is computed from the
  road heights as before.
- Demo with Watopia (Two Bridges Loop): `node src/server.mjs --demo 3312037616 --port 8789`.

## Where the data comes from

| What | Source |
|---|---|
| Course and elevation profile of all routes | Zwift’s own route data in `%LOCALAPPDATA%\Zwift\dlc` (folder: see [Zwift installed somewhere else?](#zwift-installed-somewhere-else)) |
| Selected route | Zwift’s `Log.txt` in `%LOCALAPPDATA%\Zwift\Logs` |
(unpacked as described in the zwift-utils project) |
| Land, water, forest etc. on the map | Zwift’s overview maps in `data\Noesis\…\Worlds\worldN`, converted on your own PC |
| Live position, speed, power, heart rate | Zwift API, every 2 seconds, only for your own account |

The Zwift API is unofficial. Zwift can change or block it at any time.

**Note:** ZIDEKICK is a private project and is not affiliated with Zwift Inc. “Zwift” is a
trademark of Zwift Inc. ZIDEKICK contains no data or artwork from Zwift; everything that comes
from Zwift is read at runtime from your own Zwift installation and your own account. Using the
unofficial API is at your own risk.

## Sign-in and stored data

`data/` here means the [data folder](#updating).

- The password is only passed on to Zwift for signing in and is not stored anywhere.
- `data/token.json` holds a refresh token so you do not have to sign in on every start. Deleting
  the file signs you out. On Windows the token is encrypted (DPAPI): only your Windows account on this PC
  can read it, so a copied file is useless elsewhere. On a new PC you therefore sign in once again. It does
  not protect against programs running under your own Windows account. On macOS and Linux the token is not
  encrypted, but only your user can read it.
- Up to version 0.7.1 the token was unencrypted on Windows too. ZIDEKICK converts the file by itself on the
  first start. Old program folders (0.6.1 or older) and backups may still contain an unencrypted
  `token.json`; it is best to delete old folders.
- Signing in and out only works directly on the Zwift PC via http://localhost:8787/steuerung (or
  the map at http://localhost:8787), not from other devices on the network.
- `data/einstellungen.json` holds sport, language and appearance from the control panel.
- `data/eigene-routen.json` holds the routes saved in the route planner (demo server:
  `data/eigene-routen-demo.json`).

## Options

| Option | Effect |
|---|---|
| `--port 8787` | Server port (ZIDEKICK Run: 8788) |
| `--laufen` | start straight in running mode, default port then 8788 (see “Running”) |
| `--daten <folder>` | data folder for this start (otherwise the [fixed place](#updating)) |
| `--ohne-fenster` | do not open the control panel in the browser on start |
| `--poll 2000` | interval of position requests in milliseconds (at least 1000; below 2000 Zwift blocks temporarily) |
| `--demo [route ID]` | simulated ride, without Zwift and without signing in |
| `--speedup 20` | time lapse in demo mode |
| `--zwift-install <folder>` | Zwift program folder for this start (takes precedence over the one saved in the control panel) |
| `--zwift-daten <folder>` | Zwift data folder with `Logs` and `dlc` for this start |

## Known limitations

- The map shows the road network as lines, not a landscape image.
- North is up; this was checked for Richmond on a real ride. Other worlds may appear rotated by
  90°. The ⟳ button corrects that and remembers it per world.
- On some loop courses Zwift’s data lacks the short link from the lap end back to the lap start.
  There the display pauses briefly and jumps ahead with the new lap.
- Zwift’s **“Videos”** route category (real-world courses as video, with Zwift+) is not supported
  yet. Zwift stores no route or map data for them on the PC, so ZIDEKICK cannot show a course there.

## Checking

`npm test` checks without signing in whether the route data can be read and lap counting is
correct.

## License

ZIDEKICK is free software under the [MIT License](LICENSE): you may use, change and share it as
long as the license notice is kept. There is no warranty.

The map data for the Climb Portal climbs in `karten/portal/` comes from OpenStreetMap
(© OpenStreetMap contributors) and is licensed under the
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), see
[karten/portal/LIZENZ.md](karten/portal/LIZENZ.md).

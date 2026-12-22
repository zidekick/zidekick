# ZIDEKICK macOS live-ride checklist

## Install and startup

- Record the architecture and OS. Include macOS 13.5 and both Intel and Apple Silicon
  in the release test matrix. Use an image built for the Mac under test.
- Open the DMG, drag ZIDEKICK to Applications, then eject the image.
- Launch ZIDEKICK from Applications. The menu-bar item opens the control panel and log.
- This development build is ad-hoc signed and is not notarized. If macOS blocks it, review
  the source and use System Settings → Privacy & Security to approve it if you trust it.
- Confirm Zwift's program and log folders are detected. On a custom installation, enter
  the actual folders under Advanced. No files should be written to Zwift's folders.
- Change the language in the control panel. Reopen the menu and check that its labels
  match. Switch back to the original language. Check the map and route list.
- Both Mac launchers use port 8787. Verify that the browser opens the control panel on
  that port. Quit any other instance before changing between the DMG and source builds.
- With the first copy still running, try the other launcher. Verify a port error and no
  extra browser window. Quit, switch launchers and verify settings are retained.
- Open the menu log. Check that it shows `protokoll.log` and that a new `launcher.log`
  is never created. Review the latest entries for user paths and route names.
- Quit from the control panel, reopen, then quit from the menu bar. Check that the server
  stops in both cases. Verify reopening does not start a second server.

## Ride

- Sign in to your own Zwift account in the control panel. Never include tokens or passwords
  in a bug report. Pair a phone on the same trusted network if desired.
- Start Zwift and select a short route. Confirm the route name, position, direction,
  distance, elevation and lap counter during a real ride.
- Check the map after pausing and resuming, at a junction and across a lap boundary.
  Compare distance and climb with Zwift. Note any discrepancies and the route name.
- With Zwift in front and Auto off, tap a turn from a paired phone at an offered
  junction. If prompted, verify the requesting app before granting Accessibility access
  in System Settings → Privacy & Security. Bring Zwift back to the front and try again.
  Confirm the turn in Zwift. Test both directions and the saved route-arrow position.
- Leave Auto off. Switch to a blank document in another app and check that a turn from
  the phone has no effect there. Return to Zwift and try again at the next junction.
  During a U-turn, check that changing focus leaves no key held down in either app.
- Only after manual turns work, select a custom route and enable Auto. Check a few junctions,
  including straight on, and verify Auto switches off when the route changes. Stop and
  steer manually if the map or input is wrong. Test U-turns separately if needed.
- Check phone pairing, wake behavior and reconnect after a brief network interruption.

## Zwift Video (with Zwift+)

- Select a downloaded video in Zwift. Check the map at the start and compare progress
  with Zwift while moving, after pausing and near the finish.
- Verify that steering, Auto and saving the video as a custom route are unavailable.
- With two videos cached, switch between them. Check that the map follows the active
  video and that requests for the previous route and map return HTTP 404.
- Switch to a regular road. Check that the video disappears, the correct world appears
  and manual turns become available again. If possible, repeat with a Climb Portal ride.

## Report

Record macOS and Zwift versions, Mac architecture, route and world, what happened and
expected behavior, and whether manual or automatic steering was enabled. Review logs for
account identifiers, tokens and personal activity data before sharing. Record any failed
checks and whether Accessibility permission was granted.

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

## Updating an existing Mac installation

- Before updating, confirm a manual turn works with Auto off. Record the build and
  whether Accessibility access is enabled. Keep the phone paired.
- Quit ZIDEKICK and replace the app in Applications. Keep the data folder and permissions
  unchanged. Check that your language, saved routes and phone pairing are still available.
- With Zwift in front, try another manual turn **before changing Accessibility settings**.
  Record whether the turn works immediately, macOS asks again, or steering fails despite
  an enabled entry. If needed, re-enable access for ZIDEKICK, refocus Zwift and retry.

## Report

Include the ZIDEKICK build and, for an update, the previous build and first turn result.
Record macOS and Zwift versions, Mac architecture, route and world, what happened and
expected behavior, and whether manual or automatic steering was enabled. Review logs for
account identifiers, tokens and personal activity data before sharing. Record any failed
checks and whether Accessibility permission was granted.

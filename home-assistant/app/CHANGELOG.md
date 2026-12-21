Settings is now a split page you can search, and copying recordings from Reolink devices no longer freezes when a device hangs up mid-clip.

### Highlights

- **Changed:** Settings is a split page with search
- **Fixed:** Copying from Reolink devices no longer freezes for good
- **New:** A Cameras section for order, names and visibility
- **Changed:** Removing a source, device or backup asks first

## Settings

- Settings is now a list of sections beside the one you're in: Sources, Cameras, Recording, Detection, Notifications, Devices, Backups and About.
- Search at the top of the list looks through every setting's label and help text, including source and camera names, and jumps straight to the one you pick.
- Sources, Cameras, Recording and Detection have Save in their header. If you try to leave with unsaved changes, Kestrel asks first.
- Sources and Detection show one source or camera at a time.
- The new Cameras section holds the order cameras show in, their names and which are shown.
- Run, Show and Detection on are now checkboxes, and take effect when you Save.
- Install and, in the Android app, Kestrel's address are now under About.
- Remove source, Remove device and Delete backup now ask you to confirm.
- The command bar has an entry for each section, and each one has its own link, such as `/settings?section=recording`.
- The Android app's notification settings now point to Notifications in Kestrel's Settings for picking sounds.

## Fixes

- Copying recordings from a Reolink device could freeze for good if the device hung up part way through a clip, which stopped copies from every source until you restarted the server. Kestrel now only signs out and stops live video over a connection that's still open, and gives up after 2 seconds.

## Updates

- Updated Groundwork to 0.85.0.
- Updated go2rtc to 1.11.0.
- Updated Node.js to 26.15.1.
- Updated AndroidX Core to 1.20.0 in the Android app.

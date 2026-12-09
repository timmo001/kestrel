The Linux desktop app no longer goes blank, and its alerts show as notifications.

## Desktop app

- Alerts show as system notifications, with their sound, while the window is closed or the app is in the tray. Before, they only showed inside the window, so with it closed you heard the sound and saw nothing.
- On Linux the app needs `notify-send` for them: `libnotify` is now a recommended package for the Arch, Debian (`libnotify-bin`) and RPM packages.

## Fixes

- The Linux desktop window no longer goes blank on its first page change or a Live relayout. WebKitGTK 2.54 crashed the page in View Transitions, so the app now changes pages without them on Linux. The web app, Android and Windows keep their transitions.

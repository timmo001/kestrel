A test alert to check your notifications, full screen in the Android app, and a page that no longer slides sideways on a phone.

## Notifications

- Settings, Notifications has a Test alert: pick one of your cameras and a kind, and it sends this device an alert as that camera would now, with its name, the Live and Recording buttons and this device's sound for the kind. Only the device you send it from gets it, and it doesn't replace a real alert from the camera. The API has it as `POST /api/alerts/test`.

## Android app

- Full screen works. The player covers the screen with the status and navigation bars hidden, and back leaves full screen.

## Web app

- Docs is now a button in Settings, About, beside Release notes, rather than a menu of its own in the app bar. The desktop app still opens the docs built into it.

## Fixes

- On a phone with a larger font size, the app bar's menu was pushed past the edge of the screen and the whole page could slide sideways, which looked like it had zoomed. The menu is gone, and the page no longer pans sideways whatever overflows.

Alerts in a browser open when you tap them, clear once they've expired, and sound again when the same thing happens twice.

### Highlights

- **Fixed:** Tapping an alert in a browser opens it
- **Fixed:** Expired alerts in a browser no longer get stuck
- **Fixed:** A repeat alert in a browser sounds again

### Alerts the browser lost track of

Each time an alert arrives, Kestrel also closes the ones that have expired. In Chrome and other browsers built on Chromium, doing both at once could make the browser lose track of the new alert. It still showed on screen, but tapping it did nothing, and it stayed there after it expired.

Kestrel now waits for new alerts to finish showing before it closes old ones, so they can be tapped and they clear as they should. As before, an expired alert goes when the next alert arrives or when you open Kestrel, not at the moment it expires.

An alert that was already stuck when you updated has to be dismissed by hand.

### Repeat alerts

When a camera sent another alert of the same kind while the last one was still showing, such as a second doorbell press, the browser swapped the text without a sound. It now alerts you again. Alerts Kestrel means to be quiet, such as the update when a person leaves the picture, stay quiet.

Both changes are for alerts in a browser. The Android app's alerts already worked this way.

### Other changes

- **Web app**, **Android app**, **Server** and **Docs**: dependency updates.

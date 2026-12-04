Fixes the server running out of memory with detection on, and lets alerts be limited to a camera's zones.

## Detection

- After a restart, detection could start before a camera's source listed its sub stream, fall back to the main stream and stay there. On a 5 MP camera the detector's ffmpeg then used several cores and grew by gigabytes a minute, until the system killed the server. Detection now moves to the sub stream as soon as it's known.

## Alerts

- In Settings, Notifications, a camera with detection zones has a choice of where its people, vehicles and animals alert from, such as vehicles from the Drive alone. A detection outside the chosen zone doesn't alert that device.
- The five-minute wait between a camera's alerts is now per zone too, so a car on the road doesn't hold back one on the drive.
- Alerts carry their zone, and `kestrel alerts` shows a kind's zones after `@`, such as `vehicle@Drive`.

## Home Assistant

- Diagnostics leave out each source's error text and each attention message, which can name a recorder's address.
- Removing the integration clears its "server too old" repair.

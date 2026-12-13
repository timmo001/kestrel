Two fixes for things that went wrong rarely but quietly: an alert that could arrive already expired, and the parcel look holding on to people after the camera stopped looking. Kestrel now also has model tests that drive alerts, detection and the protocols through long runs of events.

## Fixes

- An alert that started while another of its kind was live on the camera, just as that one reached its longest, could arrive already expired, so the phone dropped it straight away. Later alerts of that kind on the camera then arrived expired too, until the track ended. It now starts afresh with its own time.
- A live alert's longest now counts from when it started, not from when its picture was taken, so it ends on time rather than a few seconds late.
- When a camera stopped looking while the parcel look was still deciding about someone, the late answer brought back the visit the camera had just ended. That answer could then count towards the next visit's parcel. A late answer is now dropped.

## Web app and Android

- Groundwork 0.65.1, with one copy of CodeMirror's view and without Mermaid, so the app is smaller to load.
- Mediabunny 1.66.7 for recording playback.
- The Android app's QR scanner uses zxing-cpp 3.2.2.

## Detection

- OpenVINO 2026.5.1, and the detector runs on the bundled Node 26.15.0.

## Development

- `mise run test` now runs tear model tests for alerts, detection and the FTP receiver, and property tests for the tar, Raysharp and Baichuan readers. `mise run test:tear` runs just the models.

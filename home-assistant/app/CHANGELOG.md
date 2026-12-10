Kestrel is now the server, the web app, the Android app and the CLI: the desktop app is gone. New `kestrel watch` follows detections as they happen, so scripts can react to someone on the drive.

## CLI

- `kestrel watch` follows detector events, filtered by camera (`-c`), kind (`-k`) and zone (`-z`). It prints a line when something matching is detected and when it all clears, as text or JSON lines with `--json`. It reconnects by itself, and on every connect it starts from what's detected right now.
- `kestrel serve` no longer mentions a window.

## Server

- Detector events carry the detector's track id, and `GET /api/events/active` lists what's detected right now, one entry per track and zone.
- Open detections end when the detector stops, so nothing stays detected after a restart.

## Desktop app removed

- The desktop app, its menu entry and its Windows build are gone. The archive, .deb, .rpm, Arch package, container images and Home Assistant app are now built without it, with the same layout and names as before.
- The desktop app's window sign-in link is gone from the server. Devices the desktop app paired still load.
- The docs no longer ship inside the archive; the About card links to the docs site.

## Fixes

- Docs and the release steps no longer mention the desktop app or Windows.

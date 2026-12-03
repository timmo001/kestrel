Camera names and the time under a recording now stay off the picture, and you can hide them. In full screen, Recordings keeps its speed control. The Home Assistant integration gets alarm inputs, an Alert event for each source, device details, and a media browser that lists only the days a camera recorded.

## Recordings and Live

- **Captions clear of the picture:** on Recordings, the caption (camera, day, and from and to) moves into the empty space above, beside or below the picture when there's room for it, and goes over the picture only when the picture fills the screen. With several cameras, it keeps clear of all of them. When the controls sit over the picture, it keeps clear of them and their tab too.
- **Hide the caption:** press the caption, or press **D**, and it shrinks to a small subtitles button in the same spot. Press it again to bring the caption back. Live and Recordings each remember the setting. In full screen, the button hides along with the controls.
- **Speed in full screen:** when the controls are over the picture, speed sits in the first row beside the clock, so it's always there without opening the bar.

## Home Assistant integration

- **Alarm inputs:** an Alarm input sensor for each camera whose source reports one.
- **Alert:** an event entity for each source, fired on video loss, an alarm input, or a disk or recording report. It names the camera where there is one.
- **Device details:** each source's device shows its model, firmware and hardware version where the source reports them, and the server's device shows its Kestrel version and keeps it up to date.
- **Recordings:** the media browser lists only the days a camera actually recorded, not every day any camera on its source did.
- **Removing:** the docs now explain how to remove the integration and unpair Home Assistant in Kestrel.

## Server

- The recorded days list can now be filtered to one camera with `camera`, for Raysharp, Reolink and Bambu sources.
- Groundwork 0.56.0 for the web app, desktop app and server.

## Fixes

- Home Assistant's detections, Detection and Alert entities go unavailable while the server's live events are cut off, so a missed end can't leave one stuck on. They pick up from the server again once events come back.

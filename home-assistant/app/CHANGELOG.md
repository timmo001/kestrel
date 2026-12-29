Home Assistant can now start a camera's small stream before a smart display asks for it, so the picture is ready to open when someone rings the bell.

### Highlights

- **New:** Start a small stream early from a Home Assistant automation
- **Changed:** Small streams are less far behind on Cast displays

### Start a small stream early

Nothing reads a camera's small stream until a display asks for it, so the display waits while it starts. The new **Prepare small stream** action, `kestrel.prepare_stream`, starts it early, such as when a sensor sees someone walk up to the door. Call it about 20 seconds or more before the display asks.

The stream stops by itself. It stays ready for 60 seconds after the latest call, or for the `duration` you set, from 10 to 300 seconds. If something is playing it by then, it stops once that does. Calling the action again while it runs doesn't interrupt a display, and only moves the end later. Nothing runs until you call it.

While it runs, Home Assistant reads the camera all the time, so use a sensor that's on for minutes a day rather than hours, and leave it out for a camera that runs on a battery. It works on the Small stream entities only, which are off until you turn them on.

[Open it faster](https://kestrel.timmo.dev/home-assistant#open-it-faster) has an example automation.

### Less far behind on Cast displays

A Cast display starts a few pieces of video behind the camera, however long each piece is. Home Assistant now cuts a small stream into shorter pieces, so the display is closer to live, whether or not you start the stream early. Your other camera entities don't change.

Both changes are in the integration, so update it in Home Assistant to get them.

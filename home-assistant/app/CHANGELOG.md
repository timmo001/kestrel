Small streams no longer stutter when a Google Cast display opens them cold, and opening a page on Android no longer flashes the old one back.

### Highlights

- **New:** Prepare small stream can wait until the stream is ready
- **Fixed:** Small streams no longer stutter on a cold start
- **Fixed:** Opening a page on Android no longer flashes the old page

### Small streams start without stuttering

0.7.79 cut small streams into shorter pieces so displays would be less far behind. It also brought a stutter: a display that opened a stream that was only just starting kept stopping to wait for more.

- **Prepare small stream** (`kestrel.prepare_stream`) has a new option, **Wait until ready** (`wait`). The action then finishes once a display can play the stream without stopping, or after 30 seconds at most. Use it right before `camera.play_stream`, and a cold start no longer stutters.
- A small stream that wasn't prepared goes back to longer pieces, which fixes the stutter. It plays 17 to 20 seconds behind on a Google Cast display, or 12 to 16 when it's prepared.

Both need the Home Assistant integration's update, which takes effect once Home Assistant restarts. [Open it faster](https://kestrel.timmo.dev/home-assistant#open-it-faster) has an example automation.

### Pages open without the flash on Android

Opening a page in the Android app could show the page you came from again for a moment. It no longer does. Live can still flash in other cases, which is being worked on in timmo001/kestrel#33.

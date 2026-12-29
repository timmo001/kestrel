Home Assistant can now get a camera's small stream as an entity of its own, made for smart displays that can't play the main one.

### Highlights

- **New:** Small stream cameras in Home Assistant, for smart displays

### Small stream cameras

Most cameras' main stream is too large for a smart display to decode, and many mark their small stream as needing more than it does, so a display can turn that down too.

Each camera with a small H.264 stream now has a second camera entity in Home Assistant, **Small stream**. Kestrel corrects how the stream is marked and passes the video on as it is, without converting it. Your existing camera entities don't change, so recording in Home Assistant still uses the main stream.

It's off by default. To turn it on, update both the server and the integration, open the camera's device page in Home Assistant, and enable Small stream there. Then use the `camera.play_stream` action with that entity, your display and the `hls` format. [On a smart display](https://kestrel.timmo.dev/home-assistant#on-a-smart-display) has an example.

It has no sound. A camera whose small stream isn't H.264 doesn't get one.

### Other changes

- **Server**: `/api/cameras` names each picture's small stream in `small`, where it has one, to open over [RTSP](https://kestrel.timmo.dev/api#rtsp). Kestrel opens each camera's small stream once when it starts, to read its size.

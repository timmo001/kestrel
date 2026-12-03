Kestrel gets ready for its Home Assistant integration: Home Assistant can pair with the server as a device of its own, and paired devices can play every camera's live streams over RTSP. The integration itself follows in a later release ([#39](https://github.com/timmo001/kestrel/issues/39)).

## Server

- Live streams over RTSP: a server listening on the network now serves every camera's streams over RTSP on port 7382 (`KESTREL_RTSP_PORT`), such as `rtsp://<device id>:<token>@<server>:7382/swann_1`. The login is a paired device's id and token, so only paired devices can play them, and removing a device stops its streams too. go2rtc's own RTSP server still only listens on this machine.
- A new kind of device, **Home Assistant**, for the integration to pair as. It shows as Home Assistant in **Settings > Devices**.
- `GET /api/devices/server` now also says which port the server serves RTSP on, or `null` when it doesn't.

## Home Assistant app

- The app now offers the server to Home Assistant through the Supervisor's discovery, paired as Home Assistant without a code, ready for the integration to pick up. Remove that device in **Settings > Devices** and the app pairs it again the next time it starts.

## Updates

- Updates go2rtc to 1.10.0, Groundwork to 0.54.0, Effect, Electrobun 2.0.8, mediabunny, Node.js and other dependencies.

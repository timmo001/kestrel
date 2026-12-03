Kestrel's cameras come to Home Assistant: the new Kestrel integration, in the Marketplace from [timmo001/ha-integration-kestrel](https://github.com/timmo001/ha-integration-kestrel) ([#39](https://github.com/timmo001/kestrel/issues/39)). See [Home Assistant](https://kestrel.timmo.dev/home-assistant) in the docs.

## Home Assistant integration

- **Cameras:** each camera, or each lens of one with two, with live video over WebRTC straight from Kestrel's go2rtc, Home Assistant's own stream over RTSP for recording and the record action, stills, and on and off.
- **Detections:** motion, PIR, person, vehicle and animal sensors for each camera, live from Kestrel's events, and an event entity per camera for automations.
- **Controls:** presets, zoom, go home, stop and tracking for cameras that move, picture settings such as brightness, and a **Move camera** action that pans or tilts a camera for a while.
- **Switches:** a camera's Enabled switch, and Clip uploads for sources whose cameras send their clips to Kestrel.
- **Recordings:** every camera's recordings in the media browser, played from Kestrel, so they need no shared folder.
- **Diagnostics:** each camera's signal, each source's connection and storage, what needs you, and what Kestrel is doing and how much of the machine it uses.
- **Setting up:** Home Assistant finds Kestrel on the network, or takes its address, and pairs with a code from **Settings > Devices**. The Kestrel app offers itself and needs no code. When Kestrel is older than the integration needs, a repair says so.

It needs Home Assistant 2026.10 or later.

## Python connector

- `kestrel-connector` now accepts aiohttp 3.14.0 or later, so it installs alongside Home Assistant 2026.10's own aiohttp.

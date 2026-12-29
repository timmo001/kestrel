# Kestrel for Home Assistant

Brings your [Kestrel](https://kestrel.timmo.dev) server's cameras into Home Assistant: live video, what each camera sees, its controls, and its recordings.

- **Cameras:** each camera, or each lens of one with two, with live video over WebRTC straight from Kestrel, a stream Home Assistant can record, and stills.
- **Detections:** motion, PIR, person, vehicle, animal and alarm input sensors for each camera, as they happen, an event entity per camera for automations, and an alert event entity per source for video loss, alarm inputs and disk and recording reports.
- **Controls:** presets, zoom, home, stop and tracking for cameras that move, picture settings such as brightness, and a camera's light, such as a printer's.
- **Prints:** a printer's state, progress, time left and layer.
- **Switches:** turn a camera on or off in Kestrel, and turn on clips that cameras send to Kestrel themselves.
- **Recordings:** every camera's recordings in the media browser, played from Kestrel.
- **Diagnostics:** each camera's signal, each source's connection and storage, what needs you, and what Kestrel is doing and how much of the machine it uses.

It needs Kestrel 0.7.0 or later, and Home Assistant 2026.10 or later.

<!-- ha-marketplace:exclude-start -->

## Installing

[![Open your Home Assistant instance and open a repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=timmo001&repository=ha-integration-kestrel&category=integration)

Or, in Home Assistant, open the Marketplace, add `https://github.com/timmo001/ha-integration-kestrel` as a custom repository of the Integration type, then install Kestrel and restart Home Assistant.

This repository is published from [timmo001/kestrel](https://github.com/timmo001/kestrel), where the integration is written. Report issues and send changes there.

<!-- ha-marketplace:exclude-end -->

## Setting up

[![Open your Home Assistant instance and start setting up a new integration.](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=kestrel)

- **The Kestrel app:** when Kestrel runs as the Home Assistant app, it shows up under **Settings > Devices & services** as discovered. It has already paired Home Assistant, so select **Add**.
- **Another server:** Home Assistant finds Kestrel servers on your network, or enter the server's address. Then, in Kestrel, open **Settings > Devices**, select **Pair a device**, and enter the code it shows. Home Assistant shows up there as **Home Assistant**; remove it there and Home Assistant asks for a new code.

## Using it

Each camera is a device under its source, such as a recorder, and each source is under the Kestrel server. Live video plays over WebRTC. Home Assistant's stream, which recording and the record action use, comes over RTSP on port 7383 of the server, signed in as Home Assistant, so that port needs to be open to Home Assistant.

Motion appears for every camera that reports events. PIR, person, vehicle, animal and alarm input sensors appear the first time a camera reports one, and stay after a restart. While Kestrel's live events are cut off, the detections are unavailable, since the end of one may be missed.

The **Kestrel: Move camera** action turns a camera that pans or tilts for a number of seconds, then stops it. **Kestrel: Prepare small stream** starts a camera's small stream early, so a smart display opens it quickly, and stops it by itself.

Recordings are under **Media > Kestrel**, by camera and day, for the last three months.

When the server runs an older Kestrel than the integration needs, a repair says which version to update to, and the integration starts once it's updated.

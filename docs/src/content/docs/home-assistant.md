---
title: Home Assistant
description: The Kestrel integration for Home Assistant, its cameras, detections, controls and recordings, and how it pairs.
---

The Kestrel integration brings a Kestrel server's cameras into Home
Assistant. It's separate from the [Home Assistant app](/running#home-assistant),
which runs the server: the integration works with a server anywhere on
your network, and with the app, which offers itself to the integration.

It needs Kestrel 0.7.0 or later and Home Assistant 2026.10 or later.

## Installing

Install it from the Marketplace: add
`https://github.com/timmo001/ha-integration-kestrel` as a custom repository
of the Integration type, install Kestrel, then restart Home Assistant.

[![Open your Home Assistant instance and open a repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=timmo001&repository=ha-integration-kestrel&category=integration)

It's written in this repository, in `home-assistant/integration`, and each
release copies it there. Its code that talks to the server is
[`kestrel-connector`](https://pypi.org/project/kestrel-connector/), from
`connector/python`, published to PyPI with each release.

## Pairing

The integration pairs with the server as a device of the `home-assistant`
kind, and shows up as **Home Assistant** in **Settings > Devices**.

- With the Home Assistant app, the server pairs Home Assistant itself and
  offers it through the Supervisor, so the integration shows as discovered
  and adds with no code.
- Anywhere else, Home Assistant finds the server over mDNS, or you enter its
  address. Then open **Settings > Devices** in Kestrel, select **Pair a
  device**, and enter the code in Home Assistant.

Remove the device in Kestrel and Home Assistant asks for a new code. It
doesn't send its version, so it keeps working across releases, and raises a
repair when the server is older than it needs.

## What it adds

The server is a device, each source a device under it, and each camera a
device under its source. A source's device shows its model, firmware and
hardware version where the source says them, and the server's its Kestrel
version.

| Entity                                                       | What it is                                                                                           |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Camera                                                       | Each camera, or each lens of a camera with two, such as a TrackMix                                   |
| Motion, PIR, Person, Vehicle, Animal, Alarm input            | What a camera sees now, or its alarm input, from live events                                         |
| Detection                                                    | An event entity, fired as each detection starts                                                      |
| Alert                                                        | A source's event entity, fired as video loss, an alarm input, or a disk or recording report comes in |
| Signal                                                       | Whether a camera has a picture                                                                       |
| Connected                                                    | Whether the server is connected to a source                                                          |
| Storage                                                      | Whether a source's disks are all right, with each disk's state                                       |
| Needs attention                                              | On while anything needs you, with what                                                               |
| Preset, Zoom, Go home, Stop moving, Tracking                 | A moving camera's controls                                                                           |
| Hue, Brightness and the rest, Reset picture                  | A camera's picture settings                                                                          |
| Enabled                                                      | Whether a camera is on in Kestrel                                                                    |
| Clip uploads                                                 | Whether a source's cameras send their clips to Kestrel                                               |
| Memory used, CPU used, Recordings disk free, Recordings size | How much of the machine Kestrel uses                                                                 |
| A sensor per job                                             | What each of the server's jobs is doing, such as recording a camera                                  |

Motion shows for every camera with events. The other detections and the
alarm input show the first time a camera reports one, since a source
doesn't say which it has, and stay after a restart. Alert shows for each
source with a camera that has events, and names the camera in the event
where there is one; disk reports don't. While the server's live events are
cut off, the detections, Detection and Alert are unavailable, since an end
may be missed, and start again from what the server says once they're back.

The **Move camera** action, `kestrel.ptz_move`, turns a camera that pans or
tilts for a number of seconds, then stops it. It fails on a camera that
can't pan or tilt.

| Field   | What it is                                                    | Default |
| ------- | ------------------------------------------------------------- | ------- |
| Pan     | How fast to turn, from -1, left at full speed, to 1, right    | 0       |
| Tilt    | How fast to tilt, from -1, up at full speed, to 1, down       | 0       |
| Seconds | How long to move for, from 0.1 to 60, before the camera stops | 1       |

```yaml
action: kestrel.ptz_move
target:
  entity_id: camera.driveway
data:
  pan: 0.5
  seconds: 2
```

## Live video

Live video plays over WebRTC from the server's go2rtc, through its
`/go2rtc/` WebSocket, signed in as Home Assistant. Home Assistant's own
stream, which recording, the record action and other integrations use,
reads the camera over [RTSP](/api#rtsp) on port 7383, so that port needs to
reach the server from Home Assistant. Stills are the camera's own where it
has them, else a frame of its small stream.

## Recordings

Every camera's recordings are under **Media > Kestrel**, by camera and day,
for this month and the two before. They play from the server, through Home
Assistant, so they need no shared folder.

## Removing

Remove the integration in Home Assistant under **Settings > Devices &
services > Kestrel**: open the server's menu and select **Delete**. That
leaves Home Assistant paired in Kestrel, so remove it there too, under
**Settings > Devices** in Kestrel. With the Home Assistant app, the server
offers itself again until the app is removed. To remove the integration's
files, uninstall Kestrel in the Marketplace and restart Home Assistant.

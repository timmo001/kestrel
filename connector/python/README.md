# kestrel-connector

Talks to a [Kestrel](https://kestrel.timmo.dev) server as a paired device: its cameras and what they can do, live events, PTZ and picture controls, recordings, and live video over WebRTC or RTSP. The [Kestrel integration for Home Assistant](https://github.com/timmo001/ha-integration-kestrel) uses it.

```sh
pip install kestrel-connector
```

## Pairing

A device pairs once, with a one-time code from **Settings > Devices** in Kestrel, and keeps the token it gets back:

```python
from aiohttp import ClientSession
from kestrelconnector import KestrelClient

async with ClientSession() as session:
    client = KestrelClient("http://192.0.2.10:7380", session)
    paired = await client.pair("ABCD-EFGH", "Home Assistant")

    client = KestrelClient("http://192.0.2.10:7380", session, paired.token)
    for camera in await client.cameras():
        print(camera.id, camera.title)
```

## Live events

```python
from kestrelconnector import events

async for event in events(client):
    print(event.camera, event.kind, event.active)
```

The stream ends when the server closes it, such as when it restarts, so connect again to carry on.

## Versions

The client doesn't send its version, so a server of any version lets it in. Read `version` from `await client.server()` to check the server is new enough for what you use.

The [API docs](https://kestrel.timmo.dev/api) describe everything the server sends.

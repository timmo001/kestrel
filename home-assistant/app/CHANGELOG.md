Turn a Bambu Lab printer's light on and off from Live, the `kestrel` command and Home Assistant.

### Highlights

- **New:** Turn a Bambu Lab printer's light on and off

### A light for Bambu Lab printers

A Bambu Lab P1 or A1 printer's light now has a button in Live's control bar, orange while the light is on. When only one camera on the page has a light, the button works that one, whichever camera is picked. With several, it works the picked one.

- `kestrel light -c bambu/camera` says whether it's on, and `--on` or `--off` switches it.
- [Home Assistant](https://kestrel.timmo.dev/home-assistant) gets a light entity for it, once the integration is updated too. A change made elsewhere shows there within 30 seconds.
- [Agents](https://kestrel.timmo.dev/agents) can read and switch it. Over MCP they can only read it.
- A device paired for pictures only can't read or switch it.

It uses the access code the source already has, over port 8883 on the printer, and shouldn't need the printer's Developer Mode. If Kestrel can't connect there, only the light is unavailable, and the picture and recordings carry on. [Running it](https://kestrel.timmo.dev/running) has the details.

So far this has been tested against a stand-in for the printer, not a real one.

### Other changes

- **Web app**, **Android app** and **Docs**: dependency updates.

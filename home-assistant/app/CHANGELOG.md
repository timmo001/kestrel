See how a Bambu Lab printer's print is going, on its picture in Live, in the `kestrel` command and in Home Assistant.

### Highlights

- **New:** See how a print is going on the printer's picture
- **New:** Read a print's progress from `kestrel`, agents and Home Assistant
- **Changed:** A printer's picture updates about every 2 seconds

### How a print is going

A Bambu Lab P1 or A1 printer's picture on [Live](https://kestrel.timmo.dev/#what-it-does) now has a label in its bottom left corner. While it prints, the label says how far the print is and how long is left, such as `64% · 42 min left`, over a thin bar. A small picture shortens it to `64% · 42m`, and a printer on its own on a wide screen adds the layer.

Otherwise it says Preparing, Paused with how far the print is, Failed, or Finished for an hour or until the next print. There's no label while the printer is idle or can't be reached, or for a print you cancelled.

The same is available elsewhere:

- `kestrel camera-status -c bambu/camera` prints the state, progress, time left and layer.
- [Agents](https://kestrel.timmo.dev/agents) can read it with the `camera_status` tool.
- [Home Assistant](https://kestrel.timmo.dev/home-assistant) gets State, Progress, Time left and Layer sensors, once the integration is updated too. They're read every 30 seconds, so an automation can tell you when a print finishes or fails.

It uses the connection and access code the printer's light already does, so there's nothing to set up. A print that had already finished when Kestrel started shows as idle, and one cancelled while Kestrel wasn't connected shows as Failed. [Running it](https://kestrel.timmo.dev/running) has the details.

### A quicker picture

A printer's picture on Live now changes about every 2 seconds, as often as the printer sends one, instead of every 5. It's still a picture rather than video, as these printers don't send video over the network. Other cameras that only have stills stay at every 5 seconds.

([timmo001/kestrel#24](https://github.com/timmo001/kestrel/issues/24))

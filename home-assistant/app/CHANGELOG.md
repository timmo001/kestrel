Kestrel now shows packages and doorbell presses from Reolink cameras, though neither has been tried on a real camera yet.

### Highlights

- **New:** Packages from Reolink cameras show as parcels (untried)
- **New:** Doorbell presses, with their own sound and alert (untried)
- **Fixed:** One unexpected Reolink value no longer stops other detections

### Packages and doorbell presses from Reolink cameras

Kestrel read motion, people, vehicles and animals from Reolink cameras, but not the packages some of them spot or a press of a doorbell's button. It now reads both.

**Neither has been tried on a real camera.** They follow how reolink_aio, the library behind Home Assistant's Reolink integration, reads them, so they may need fixes once someone has a camera that sends them.

- A package shows as a parcel, once, as the camera first sees it. While Kestrel's own detector is running and looks for parcels on that camera, the camera's parcels still show as events but don't alert, so one delivery doesn't alert twice.
- A doorbell press shows as an event of its own, with its own sound and alert. A doorbell alerts at most once every 30 seconds, so the next visitor still rings.
- Doorbell alerts are on by default. A device that already has alert choices saved for a camera has the doorbell off there until you turn it on, in Settings, Notifications on that device.
- In Home Assistant, a camera's Detection event entity fires for both.

See [Running it](https://kestrel.timmo.dev/running) and [Home Assistant](https://kestrel.timmo.dev/home-assistant) for the details.

### Other changes

- **Server**: a value Kestrel doesn't expect in a Reolink camera's reply is now skipped, where it used to stop that camera's other detections.
- **Home Assistant**: updated syrupy, which only the connector's tests use.

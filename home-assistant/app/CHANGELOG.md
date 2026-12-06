Kestrel's detector can now tell you a parcel was left.

## Detection

- **Parcels.** Turn on Parcels for a camera in Settings, beside people, vehicles and animals. Kestrel then takes a second look at each person who comes close, asking a small image model (SigLIP, Apache 2.0) whether they're carrying something. Someone who carried something up and leaves without it, such as a courier handing over a box or a takeaway, is reported as a `parcel` as they go, with the zone they carried it surest in. It works at night in infrared too.
- The second look runs on the CPU, as Intel's integrated graphics ran it slower. Its model, about 190 MB, downloads with the detector's others the first time detection runs. It only loads once a camera has Parcels on, and then adds about 1 GB to the detector's memory.
- Parcels follows the people it finds even on a camera with People off, without reporting them.

## Alerts and events

- `parcel` is a new kind of event. It comes once rather than starting and ending, and alerts by default like people and vehicles, titled like `Parcel at Front Door` with the zone in the body. It shows on Live and the Recordings timeline, and can be limited to some zones in Notifications.

## Home Assistant

- A camera's Detection event entity fires a `parcel` event type. Being a one-off, it gets no on/off sensor.

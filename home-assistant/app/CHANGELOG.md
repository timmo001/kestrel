Louder alert sounds, a new sound for a person, and a live alert on Android that keeps showing the camera as it is now.

## Alerts

- Every alert sound is louder, and they're now matched by how loud they are from a phone's speaker rather than from headphones. The knock for a parcel and the horn for a vehicle had most of their sound in bass a phone can't play, so they came out much quieter than the rest; the knock is pitched higher so a phone plays it.
- A person now plays three marimba notes rising, in place of the doorbell's ding-dong. A person in view isn't always someone at the door.
- Alerts go out as urgent pushes, so a phone that's asleep gets them straight away. A phone that's switched off is tried for 10 minutes for a camera's alert, and for a day for a problem with the server, then the alert is dropped.
- `GET /api/cameras/:source/:camera/frame` gives a fresh frame from a camera's live stream, and each camera alert says where to fetch it in `data.frame`.

## Android app

- A live alert (a person, vehicle, animal or motion still in view) shows the camera's picture large, fresh every 2 seconds, with a timer, until it ends. It no longer shows as a Live Update chip. When it ends it turns into a normal alert saying how long it lasted, as before.

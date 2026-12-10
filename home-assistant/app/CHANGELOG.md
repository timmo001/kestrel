Alerts now know what matters most and clear themselves away. A person outranks a car on the same camera, an alert goes quiet once what set it off has gone, and every alert expires on its own. A bag carried in through the door no longer counts as a parcel.

## Alerts

- A camera's alerts are ranked: a person, then a vehicle, then an animal, then motion and PIR. When a higher one starts, the lower live alert on that camera turns quiet, and one that starts beneath a higher one arrives quiet. Parcels and server problems sit outside the ranking.
- An alert goes quiet when what set it off has gone, and disappears 5 minutes later. However long it lasts, a person's alert is gone 10 minutes after it started, a vehicle's or animal's after 5, and motion and PIR after 2. A parcel lasts 12 hours, or until it's opened, and a server problem until it clears, or 24 hours at most. When a problem clears, a quiet note says so for 5 minutes.
- A push is never delivered after its alert has expired.
- Each start is matched with its own end, by track and zone, so an alert can't stay live waiting for an end that already came.

## Android

- New notification channels: person, parcel and server problems pop up on screen; vehicle, animal, motion and PIR make their sound without popping up. Quiet alerts share a silent Ended and outranked alerts channel. The old channels are removed, so any changes made to them need making again.
- Every alert times itself out, a camera's alerts group together under it, and higher ranked alerts sort above lower ones.
- The live picture on an alert stops when the alert expires.

## Web app

- Expired alerts close as the next alert arrives and whenever a Kestrel page loads.
- The notification settings no longer mention the desktop app.

## Detection

- A parcel is reported only when someone from the visit walks away. A person who carries a bag in through the door, and so drops out of view close to the camera, no longer leaves a parcel behind.

## Server

- The live alerts stream the desktop app followed (`/api/alerts/live`) is gone, along with the app and sound fields it used.

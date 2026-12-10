Detections end when they should now. A car that parks on the drive stops counting as detected within seconds, and starts and ends always pair up, so sensors, live alerts and anything watching events no longer wait on an end that never comes.

## Detection

- A detection now ends in every zone it was reported in. Someone walking from one zone into another used to get a start for each zone but an end only for the last, so the earlier zone's detection never ended.
- A vehicle that sits still for 10 seconds now ends, even while the camera keeps looking because people are moving around it. Once it ends, it doesn't start again until it moves away.
- A person or animal that stands still for 2 minutes now ends, and it starts again once they move.
- Every detection now ends at a set limit, even if it never stops moving: 3 minutes for a vehicle, and 5 minutes for a person or animal.

## Fixes

- A detection that started outside every zone no longer stays open with no end.

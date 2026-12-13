Two more fixes found by the new model tests: a press on the timeline that jumped back on the join of two recordings, and `kestrel watch` losing a camera's own motion when it reconnected.

## Web app

- A press, hover or drag that lands exactly where one recording ends and the next begins now stays there. It used to jump back into the earlier recording's last 30 seconds, or to its start when it was short.

## CLI

- `kestrel watch` keeps showing a camera as detected after its connection drops and comes back, while motion, PIR or anything else the camera reports itself is still going. It used to show it clear until that thing started again.

## Server

- What's active (`GET /api/events/active`) now includes what sources report themselves, such as a camera's motion, as well as what the detector found. When the detector restarts it still ends only its own finds.

## Development

- More tear checks: recording retention and file names, the source cache, jobs, and the web timeline's snapping, sightings and tiling.

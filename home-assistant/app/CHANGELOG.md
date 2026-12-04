Kestrel now keeps every event for 30 days and shows what each camera sees: a chip on its Live tile while it sees something, and thin marks along its track on the Recordings timeline. The Events page filters by what happened, camera and day, and plays each event from when it happened. This is the first step towards Kestrel's own detection ([timmo001/kestrel#38](https://github.com/timmo001/kestrel/issues/38)).

## Events

- **Kept on disk:** events are kept for 30 days, up to 50 MB in all, filed by the day they happened, so they're still there after the server restarts. Backups take them too, and restoring a backup merges its days into those already here.
- **Filters in the API:** `GET /api/events/` takes `?date=` for a whole day's events, and `?camera=` and `?kind=` to narrow them. Without them it still gives the newest 200, so the Home Assistant integration works as before.
- **Events page:** the events table gets filters for what happened and the camera, and a day to pick, which reads that whole day from the server. Each event has a Play button that opens its camera on Recordings at the moment it happened.

## Live and Recordings

- **Chips on Live:** each tile shows a small chip at the bottom left for what its camera sees now: motion, PIR, person, vehicle or animal. It goes when the end arrives, or after 2 minutes if none comes. An embed can leave them out with `hide=events`.
- **Marks on the timeline:** each camera's track on Recordings shows thin coloured marks along its top for what it saw that day, a start and its end making one mark.
- **Events only** now also stops on something a camera saw during footage recorded all the time, not only on clips recorded for motion or PIR.

## CLI and agents

- `kestrel events` takes `--date`, `--camera` and `--kind`, and the `events` tool in MCP and Code Mode takes the same.

## Fixes

- On a Swann or other Raysharp recorder, motion or PIR on several cameras at once now shows on the cameras that saw it. The alarm report's status is read as a mask of channels, and whether it's motion or PIR comes from each camera's recording mode.
- The app opens one live events stream instead of one per page. Before, the Events page opened another each time a source reconnected, which listed each event more than once.
- Updated dependencies.

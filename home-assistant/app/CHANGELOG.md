Backups gain a small last-24-hours option, and one that won't fit on the server can't be started.

### Highlights

- **New:** Back up the last 24 hours of recordings
- **Changed:** Keep on the server turns off when a backup won't fit

### Back up the last 24 hours

A backup was either the settings alone, or recordings picked by camera and day. The form in Settings, Backups now opens on three choices: **Settings only**, **Last 24 hours**, which adds every camera's recordings from the last 24 hours, and **Choose**, for the camera and day pickers.

A recording that runs into the 24 hours goes in whole. In the CLI, `kestrel backups make --recordings --hours 24` does the same, for any number of hours, and the `backup_make` agent tool takes `hours`. See [Running it](https://kestrel.timmo.dev/running#backups).

### Know whether a backup fits before you start it

A backup too big for the server's disk was refused only after you pressed Keep on the server. That button now turns off when there's no room, with the backup's size and the room beside it. Download still works, as it writes nothing on the server.

### Other changes

- **Server**: `POST /api/backups/size` also returns the `room` for a kept backup and whether it `fits`.

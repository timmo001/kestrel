Backups leave recordings out unless you pick them, and Kestrel won't keep one on the server that doesn't fit the disk.

### Highlights

- **Changed:** Backups leave recordings out unless you pick them
- **Fixed:** A kept backup can no longer fill the recordings disk
- **New:** The backup form shows how big the backup will be

### Breaking

- `kestrel backups make` leaves recordings out by default and `--no-recordings` is gone. Add `--recordings` to include them; `--camera`, `--from` and `--to` now need `--recordings` too. The agent tool takes `recordings: true` the same way.

### Backups that fit

A backup with every recording kept on the server could fill the disk Kestrel records to. Once the disk was full, the clear-out deleted older recordings to win the room back.

Now, before anything is written, Kestrel adds up how big a backup kept on the server will be and checks it against the room the clear-out leaves. If it won't fit, it says how big it is and how much room there is, and suggests downloading it instead or leaving recordings out. In Settings, Backups starts with no recordings and shows about how big the backup is beside Download and Keep on the server. A backup that fails part way no longer leaves a half-written file behind. See [the CLI and agents](https://kestrel.timmo.dev/agents).

### Other changes

- **Server**: `POST /api/backups/size` says about how big a backup will be.

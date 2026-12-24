A restore that's cut off now cleans up after itself and says so, and the `kestrel` command shows how far an upload is.

### Highlights

- **Fixed:** A cut-off restore cleans up and is marked failed
- **New:** Restoring a file shows how far the upload is
- **Docs:** A way to restore large backups over poor connections

### Cut-off restores

When an upload stopped part way, the server kept the files it had read and left the `restore` job showing as running. It now removes them and marks the job as failed, saying how many files had arrived and that nothing was changed. The next restore starts straight away. Files left behind by a server that was killed are removed at its next start.

An upload that's cut off still starts again from the beginning. For a large backup over a slow or unreliable connection, [copy it to the server first](https://kestrel.timmo.dev/running#backups), then restore it by name. (timmo001/kestrel#36)

### Other changes

- **CLI**: `kestrel backups restore <file>` shows how much of the file has been sent when run in a terminal, and says plainly when an upload stops.
- **Docs**: stop the old server before you restore its backup on another machine.

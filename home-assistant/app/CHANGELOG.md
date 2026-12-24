A restore upload that goes silent now stops after 2 minutes, instead of blocking backups and restores until a restart.

### Highlights

- **Fixed:** Silent restore uploads no longer block backups

### Restore uploads that go silent

A connection that stopped sending without closing, such as a sleeping computer, a frozen command or a stuck proxy, left the restore running. Every later backup and restore was refused with "A backup or restore is already running" until the server restarted. An upload that sends nothing for 2 minutes now stops as a dropped one does: what was read is removed, the `restore` job says nothing arrived and how far it had got, and a new restore can start straight away. A slow upload that keeps moving isn't stopped. See [Running it](https://kestrel.timmo.dev/running).

---
name: kestrel
description: Read your cameras' status, recordings and motion or PIR events through the Kestrel server, from recorders, Reolink cameras and hubs, stream cameras, Bambu Lab printers and live web pages, say how a printer's print is going, turn a camera's light on or off, save recorded video as MP4, and see what the server is doing and how much of the machine it uses. Use when asked whether the recorder or a camera is working, what was recorded on a day, when motion or PIR was last seen, where to watch a camera live, how far a 3D print is or how long it has left, to check or switch a printer's or camera's light, to save footage from a time, or whether the server is copying recordings or using too much memory or CPU.
---

# Kestrel

Prefer the `kestrel` Code Mode namespace, then the MCP server
(`kestrel mcp`); fall back to the CLI with `--json`. They talk to the
server at `KESTREL_SERVER`, else the one `kestrel pair` saved, else
`http://127.0.0.1:7380`. Every operation but `light_set`, which turns a
camera's light on or off, only reads from the sources;
`download` writes a file here, `pair` saves a token,
`config copy` (`config_copy` in Code Mode) replaces another server's
settings, and the `backup_` tools make, download, delete or restore
backups, so they're the writes: Code Mode asks the person before each, and
MCP leaves them out. Only run `light_set`, `config copy`, `backup_make`,
`backup_remove` or `backup_restore` when the person asks for it.

A server only answers paired devices. When a call says this CLI needs
pairing, tell the person: they get a code from Settings, Devices on a
paired browser (or `kestrel pair` on the server), then run
`kestrel pair <code> --server <address>`. Never ask for or print a token.
`devices` lists what's paired, `alerts` what each device is alerted to
(changed only in Settings, Notifications on that device), and `servers`
lists the servers on the
network. The CLI and the server must run the same version: when a call says
they differ, pass on which side to update and how, as it says, and don't
work around it.

Cameras are named by id: their source's id and their own, such as `swann/3`
for the recorder's channel 3.

1. Start with `status`. If a source isn't connected, say why from its
   `connection.error` and stop: its cameras don't answer until it is. Its
   `details` give each connected source's clock, storage and each camera's
   state; `details` alone gives one source's, with its facts.
2. `cameras` lists each camera's id, name (or the `label` you gave it) and
   what it can do: `live`, `still`, `recordings` and `events`, and `signal`
   for whether it has a picture now (`null` when its source can't tell).
   `enabled` is `false` for a camera turned off in Settings, which has no
   live video or still but keeps its recordings.
   A camera with `still` has a picture at
   `<server>/api/cameras/<source>/<camera>/still`. One whose `controls` have
   `light` as `true`, such as a printer's, has a light: `light` says whether
   it's on, and `light_set` (`kestrel light -c <camera> --on` or `--off`)
   switches it, failing with why when the camera doesn't report the change.
   One with `status` as `true`, such as a printer's, says what it's busy with:
   `camera_status` (`kestrel camera-status -c <camera>`) gives its `state`,
   `progress` in percent, `time_left` in seconds and `layer`, each `null`
   while it doesn't apply, and fails with why when the camera can't be
   reached. That's one camera's own; `status` is the whole server's.
   `sources` gives each
   source's kind and settings, whether it's on, the names given to cameras
   and the cameras turned off, as the
   Settings page shows them; secrets are left out, and `secrets` says which
   are set. Changing them is done on the Settings page, not here.
3. For what was recorded, use `days` for a month, then `recordings` for a
   camera and a day. Each recording's `reasons` say why it was made: `PIR`
   and `motion` are events, `normal` is continuous recording.
4. `events` lists the newest 200 events, each with its source
   and camera, and its kind: `motion`, `PIR`, a camera's `person`,
   `vehicle` or `animal` detection, or a `parcel` someone left or a
   `doorbell` press, which each come once and neither start nor end, among
   others. The server keeps them for
   30 days: `--date` gives a whole day's, and `--camera` and `--kind`
   narrow them. They aren't confirmed on
   every firmware yet, so when it's empty, look for `PIR` and `motion`
   recordings instead. To react as they happen rather than look back, run
   `kestrel watch --json` (narrow it with `--camera`, `--kind` and
   `--zone`, each repeatable): it runs until stopped, printing a line for
   each matching event and one when a camera is `detected` or `clear`,
   each with the camera's `live` link. It's for scripts, not an agent
   tool, so run it in the background.
5. A camera's `live` gives its stream names. Live view is at
   `<server>/go2rtc/stream.html?src=<stream>`.
6. To save footage, find it with `recordings` first, then run
   `kestrel download --camera swann/1 --date 2026-11-11 --from 21:46 --to 21:48`
   (add `--json` for the file and its size, `--sub` for the small stream,
   `-o` for the file name). A range can run across recordings; gaps between
   them are closed up. The recorder sends far faster than real time, so a
   minute of 1080p takes a few seconds and about 35 MB. To watch instead,
   the page's Recordings section plays any row.
7. For what the server does by itself and how much of the machine it
   uses, such as when the person asks whether it's copying, why it's slow or
   whether it's using too much memory: `jobs` lists each job (`copy` from
   sources, `record:<camera>`, `clear-out`, `detect` while a camera has
   detection on, and `backup` or `restore` while one runs) with its `state`
   (`idle`,
   `running`, `waiting` or `failed`), what it's doing, progress, last run
   and last error, and `recent` for the recordings copied lately. `usage`
   gives the server's memory and CPU with go2rtc and ffmpeg against its
   `limits`, the machine's, the recordings' disk use by camera, and
   `holdUp`, why background work is waiting, if it is. Copying and clearing
   out wait while the server or the machine is past a limit; live view and
   recording never do. The limits are changed on the Settings page.
8. `backups` lists the backups kept on the server, each with its size, when
   it was made and whether it's locked. Only when the person asks:
   `backup_make` makes one, without recordings unless the person asks for
   them (`recordings`, with `hours`, such as 24, for only the last ones), and
   downloads it (`output` names the file) or keeps
   it on the server (`keep`), which is refused with its size where it won't
   fit the server's disk; `backup_get` downloads a kept one; `backup_remove`
   deletes one; `backup_restore` restores a kept one by name or a file
   here, keeping the recordings already there unless `replace` is asked
   for, and the server starts again. A locked backup's passphrase comes
   from `KESTREL_BACKUP_PASSPHRASE`; never ask for it in chat or print it,
   and when it isn't set, tell the person to run
   `kestrel backups make --lock` or `kestrel backups restore` in a terminal
   themselves.

Times are the recorder's own clock, with no time zone.

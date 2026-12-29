---
title: Agents
description: The kestrel CLI, its Code Mode manifest and MCP server, and the skill that tells an agent how to use them.
---

The `kestrel` CLI in `packages/cli` reads your cameras through the server's
[API](/api). Every command that prints takes `--json`. They only read from the sources,
apart from `light`, which can switch a camera's light;
`download` also writes the file it saves, and `pair` saves the CLI's token.

| Command                                                | Returns                                                     |
| ------------------------------------------------------ | ----------------------------------------------------------- |
| `kestrel status`                                       | What needs you, each source's connection and its state      |
| `kestrel details -s <source>`                          | A source's facts, clock, storage and each camera's state    |
| `kestrel sources`                                      | Each source's settings and camera names, with no secrets    |
| `kestrel cameras`                                      | Each camera's id, name and what it can do                   |
| `kestrel light -c bambu/camera`                        | Whether a camera's light is on                              |
| `kestrel light -c bambu/camera --on`                   | Turns it on, or off with `--off`                            |
| `kestrel camera-status -c bambu/camera`                | What one camera is busy with, such as a printer's print     |
| `kestrel recordings -c swann/1 -d <day>`               | A camera's recordings on one day, today by default          |
| `kestrel download -c swann/1 -d <day> --from … --to …` | Saves that stretch as an MP4, across recordings             |
| `kestrel days -m <month>`                              | The days with recordings in a month, this month by default  |
| `kestrel events -d <day> -c swann/1 -k <kind>`         | The newest events, or a day's, by camera and kind           |
| `kestrel watch -c swann/1 -k person -z Drive`          | Follows events live; see below                              |
| `kestrel devices`                                      | The devices paired with the server                          |
| `kestrel devices remove <id>`                          | Unpairs a device                                            |
| `kestrel alerts`                                       | What each device is alerted to                              |
| `kestrel jobs`                                         | What the server does by itself, and how each is getting on  |
| `kestrel usage`                                        | The server's memory, CPU and disk use against its limits    |
| `kestrel backups`                                      | The backups kept on the server                              |
| `kestrel backups make`                                 | Downloads a backup here, or keeps one on the server         |
| `kestrel backups get <name>`                           | Downloads a backup kept on the server                       |
| `kestrel backups remove <name>`                        | Deletes a backup kept on the server                         |
| `kestrel backups restore <file or name>`               | Restores a backup, and the server starts again              |
| `kestrel pair`                                         | A one-time code and QR code for another device              |
| `kestrel pair --remote`                                | The same, at the server's outside address                   |
| `kestrel pair <code> --server <address>`               | Pairs this CLI with a server                                |
| `kestrel config copy --server <address>`               | Copies this machine's sources to another server             |
| `kestrel servers`                                      | The Kestrel servers on this network, found over mDNS        |
| `kestrel serve`                                        | Runs the server; see [Running it](/running)                 |
| `kestrel agent tools --json`                           | The Code Mode manifest; see below                           |
| `kestrel agent call <tool>`                            | Runs one tool with its input as JSON on stdin               |
| `kestrel mcp`                                          | Serves the read-only tools over MCP on stdio                |

`-c` takes a camera's id, such as `swann/1`; while there's one source, its
camera's own id, such as `1`, is enough. `details` shows the only source
with details unless `-s` names one. `download` takes times of day on
`--date`, such as `21:46` or `21:46:30`, or full ones such as
`2026-11-11T21:46:30`. `--sub` saves the small sub stream, and `-o` names the
file; by default it's named after the camera and start.

`camera-status` is one camera's own, where `status` is the whole server's. It
prints a line for each value that applies, such as `Progress  64%` and
`Time left  42 min`; `--json` gives every one as the
[API](/api#camera-status) does, with the time left in seconds and `null` for
those that don't. It fails with why for a camera that has no status or can't
be reached. `cameras` lists `status` for those that have one.

`watch` follows events as they happen and runs until stopped, for a script
that reacts to them, such as showing a camera when someone comes up the
drive. `-c`, `-k` and `-z` (a detector zone, such as `Drive`) narrow what it
follows and can each be given more than once. It prints a line for each
matching event, and one when a camera has something detected or is clear
again; with `--json`, one JSON object a line, with a `type` of `event` or
`state` (with `state` of `detected` or `clear`), the camera, `kind`, `zone`,
`active`, `score`, `time`, `receivedAt`, `track`, and the camera's `live` and
`embed` links. A camera is `detected` while anything matching is active on
it, worked out from what the detector says is active now rather than from
one event; something that walks from the drive to the door stays active on
the drive until it ends there, which the detector does on its own after a
while still. It starts from what's active and carries on after the server
drops it, so a script needn't. It isn't a Code Mode tool or on MCP, since
they answer once rather than stream.

`backups make` downloads the backup to this folder, or with `--keep` makes
it in the server's backups folder, which refuses one that won't fit its
disk. Recordings are left out unless `--recordings` puts them in; then
`--camera`, given once for each, keeps to some cameras, and `--from` and
`--to` to some days, or `--hours`, such as `--hours 24`, to those with footage
from the last that many hours. `--lock` locks it with a passphrase. `backups restore`
takes a backup file here, or the name
of one kept on the server, and keeps the server's recordings beside the
backup's unless `--replace` deletes them first. A passphrase never goes on
the command line: it comes from `KESTREL_BACKUP_PASSPHRASE`, or is typed
in when that's not set. See [Backups](/running#backups) for what a backup
holds.

It talks to `KESTREL_SERVER` with the token in `KESTREL_TOKEN` where
they're set. Otherwise it uses the server and token `kestrel pair` saved
in `client.json` in the config folder, readable only by you. Otherwise it
talks to this machine's own server at `http://127.0.0.1:7380`, signing in
with the owner token in the state folder when it can read it. A server
answers only devices paired with it, so pair the CLI first: get a code
from Settings, Devices on a paired browser, then run
`kestrel pair <code> --server <address>`. Servers announce themselves on
the network, so `--server` can be left out while there's only one, and
`kestrel servers` lists them. When a paired server moves to a new address,
the CLI finds it again by its id and keeps the new address. With no code, `kestrel pair`
on the server shows a code and QR code for another device; for a server
running as its own user, run it as that user, such as
`sudo -u kestrel kestrel pair`.

Run it from the repository with `bun packages/cli/src/cli.ts`.

## Code Mode and MCP

`kestrel agent tools --json` prints the Code Mode manifest: every tool, its
input as JSON Schema and whether it reads or writes, and
`kestrel agent call <tool>` runs one with its input as JSON on stdin,
printing what the command prints with `--json`. `light_set`, `download`,
`pair`, `config_copy` and the `backup_` tools are the writes, since they
switch a camera's light, save a file, a token, another server's settings or a
backup, or restore one. `light` and `camera_status`, which is
`kestrel camera-status`, only read.
`kestrel mcp` serves the other operations over MCP on
stdio, as read-only tools, so `light` is there and `light_set` isn't; a video
file means nothing in an MCP reply, and pairing, copying and backups are for
a person to do, so those stay out of it, apart from `backups`, which lists them.

## OpenCode

The plugin in `opencode-plugin/` turns the manifest into the `kestrel` Code
Mode namespace, running each tool through the `kestrel` command on the
`PATH`, so its tools always match the installed version. Writes ask first:
`download` and `light_set` once for each camera, unless you always allow it,
and `pair`, `config_copy`, `backup_make`, `backup_remove` and `backup_restore` every
time. Add it to OpenCode's config:

```json
{
  "plugins": ["github:timmo001/kestrel#main::path:opencode-plugin"]
}
```

## The skill

`skills/kestrel/SKILL.md` tells an agent to use Code Mode first, then MCP,
then the CLI, and how to read what comes back: start from `status`, and look
for PIR and motion recordings when no events have come in.

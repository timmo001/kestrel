---
title: API
description: The server's HTTP API, which the web client reads.
---

The server's API is plain JSON over HTTP, for paired devices only (see
[Pairing](#pairing)). Its OpenAPI document is at `/api/openapi.json`. Recorder times have no time zone:
they're the recorder's own clock, as it keeps them, such as
`2026-11-11T22:24:31`.

It serves **sources**, such as the recorder, and their **cameras**. A
camera's id is its source's id and its own, such as `swann/3` for the
recorder's channel 3, and its routes take the two as path segments.

| Endpoint                                             | Returns                                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /api/sources`                                   | Each source: its kind, name and whether it's connected                                                  |
| `GET /api/sources/:source/details`                   | Its facts, clock, storage and each camera's state                                                       |
| `GET /api/sources/kinds`                             | Each kind of source the server runs and the settings it takes                                           |
| `GET /api/sources/settings`                          | Every source's settings and the camera labels, no secrets                                               |
| `PUT /api/sources/settings`                          | Saves them and restarts the sources that changed                                                        |
| `GET /api/sources/:source/uploads`                   | Whether its cameras send their clips to Kestrel now; see below                                          |
| `PUT /api/sources/:source/uploads`                   | Points its cameras at Kestrel, or stops them sending; see below                                         |
| `GET /api/attention`                                 | What needs you, each an `alert` or `passive`, with its source                                           |
| `GET /api/cameras`                                   | Each camera: its id, name and what it can do                                                            |
| `GET /api/cameras/:source/:camera/recordings?date=…` | A camera's recordings on one day, such as `2026-11-11`                                                  |
| `GET /api/cameras/:source/:camera/video?…`           | Recorded video as MP4; see below                                                                        |
| `GET /api/cameras/:source/:camera/still`             | A camera's still picture now, for one with `still`                                                      |
| `GET /api/cameras/:source/:camera/frame`             | A picture from a camera now, as a JPEG 1024 wide; see [Frames](#frames)                                 |
| `GET /api/cameras/:source/:camera/ptz`               | Where a camera that moves has its lens zoomed, its presets, home and tracking                           |
| `POST /api/cameras/:source/:camera/ptz`              | Moves it, zooms it, or changes its presets, home or tracking; see below                                 |
| `GET /api/cameras/:source/:camera/picture`           | Its hue, brightness, contrast, saturation and sharpness, each from 0 to 1                               |
| `POST /api/cameras/:source/:camera/picture`          | Changes them, or puts back its defaults; see below                                                      |
| `GET /api/cameras/:source/:camera/light`             | Whether its light is on, for one with `controls.light`                                                  |
| `POST /api/cameras/:source/:camera/light`            | Turns its light on or off; see below                                                                    |
| `GET /api/cameras/:source/:camera/status`            | What it's busy with, for one with `status`; see [Camera status](#camera-status)                         |
| `GET /api/recordings/days?month=…&camera=…`          | The days with recordings in a month, on any camera or on the one given                                  |
| `GET /api/events/`                                   | The newest 200 events, newest first; `?date=` for a whole day's, `?camera=` and `?kind=` to narrow them |
| `GET /api/events/live`                               | Events as server-sent events                                                                            |
| `GET /api/events/active`                             | What the detector has found and not yet seen end, in each zone, as the event that started it            |
| `GET /api/events/search?q=…`                         | The kept finds closest to a description, closest first; see below                                       |
| `GET /api/events/pictures/:id`                       | A kept find's picture, as a JPEG                                                                        |
| `GET /api/health`                                    | 204 while the server is up                                                                              |
| `GET /api/activity/jobs`                             | Each background job's state, progress, last run and last error                                          |
| `GET /api/activity/usage`                            | Memory, CPU and disk use against the limits, and the last hour's readings                               |
| `GET /api/activity/log?…`                            | The activity log, newest first: jobs' errors and finished runs                                          |
| `GET /api/devices/server`                            | The server's lasting `id` and its `name`                                                                |
| `POST /api/devices/pair`                             | Pairs a device with a one-time code; see below                                                          |
| `POST /api/devices/code`                             | A new one-time code, and the link a QR code carries                                                     |
| `GET /api/devices/`                                  | The paired devices, each with its kind, its `scope` and when it was last used                           |
| `DELETE /api/devices/:id`                            | Unpairs a device; 204                                                                                   |

A camera in `/api/cameras` says what it can do: `live` has its go2rtc stream
names, or is `null` for a camera with no live view; `still` says whether it
has a still picture, which the page shows in place of video for a camera with
no live view; `recordings` and `events` say whether it has them; `signal` is whether it has a picture now, or `null`
when its source can't tell. `views` lists its pictures where it has more
than one, such as a TrackMix's `Wide` and `Telephoto` lenses, each with its
`key`, `name`, `live` streams and whether the lens `zoom` changes it; it's
empty for a camera with one. `controls.ptz` says whether it can `pan`,
`tilt`, `zoom` its lens, has `presets`, has a `home` it goes back to and
follows what it sees (`tracking`), or is `null` for a camera that
can't move. `controls.picture` says which of `hue`, `brightness`,
`contrast`, `saturation` and `sharpness` it lets you change and whether it
can `reset` them to its defaults, or is `null` for a camera without picture
settings. `controls.light` is `true` for a camera with a light to turn on and
off. `status` is `true` for a camera that says what it's busy with, such as a
printer. A source that isn't connected yet leaves its
cameras out until it knows them.

The settings read back carry a `revision`. A save sends back the one it read,
and is refused with `InvalidSettings` when the settings have changed since,
such as from another tab, so a page left open can't undo a newer save.

A camera's `name` is its source's name for it, such as `Channel 3`, and its
`label` the name you gave it on the Settings page, or `null`. `enabled` is
`false` for a camera you've turned off there: it has no `live` streams or
`still`, but keeps its `recordings`. `stillEvery` is how often, in seconds, a
camera sends a new still by itself, so asking that often is no more work for
it, or `null` for one that's asked each time; Live asks those every 5 seconds.

The settings are what `sources.json` keeps: each source's `id`, `kind`,
`name`, whether it's `enabled`, and `settings`, its `cameras` for a kind you
list cameras for yourself, the camera `label`s, their `order`, and the
cameras that are `off`. Each kind in `/api/sources/kinds` lists
its fields, each `text`, `number`, `secret` or `address`. Reading them back
leaves secret fields out, naming the ones that are set in `secrets`, and
hides the password in an address as `********`. A save keeps each secret it
leaves out and each hidden password, checks the settings, and returns 400
with `InvalidSettings` saying what's wrong, such as two sources with one id.

A source's details are general, so any source can fill them in: `facts` are
labelled values, such as the recorder's name, firmware and channel count;
`clock` is its own time, where it keeps one; `storage` lists each disk or
card with its state; and `cameras` gives each camera's signal, what it's
recording and whether there's motion now. A source with nothing to show
returns 404 with `NotSupported`.

`/api/attention` is the status source the CLI's `status`, the page and
alerts read. Each source works out its own. Alerts are what needs you: a source
can't be reached, a disk is bad or unformatted, or a camera that had a signal
while the server ran has lost it. A full disk is passive, since the recorder
records over its oldest recordings; the page shows it in the source's
Storage card.

An event in `/api/events` has its source, its camera where it's about one,
its kind (such as `motion`, `PIR`, or a camera's own `person`, `vehicle` or
`animal` detection), whether it started or ended, the
source's own time for it, and when the server received it. What Kestrel's
own detector found has `by` set to `kestrel`, with `score`, how sure it was
from 0 to 1, and `zone`, the zone it's in, where there is one; something
that walks into another zone starts again there, and ends in each zone it
started in. Its `track` is the detector's number for what it followed, the
same on its start, on each zone it moves into and on its end in each of them,
so two people at once stay apart; it starts again from 1 when the detector
does. `/api/events/active` gives what the detector has found and not yet seen
end, in each zone, as the event that started it: follow `/api/events/live`
after reading it to know what's on now, as `kestrel watch` does. The server
ends what's open when the detector stops. A `parcel` is something a
person carried up and left without, from Kestrel's detector, and neither
starts nor ends: it comes once, as they leave. A Reolink camera that spots
packages reports its own `parcel`, once as it first sees one, and a Reolink
doorbell a `doorbell` for each press of its button, which comes once too.
Neither has been tried on a real camera yet.
The server keeps
them for 30 days, up to 50 MB in all, filed by the day they happened, and
they go in backups.

With [search by description](/running#search-by-description) on,
`/api/events/search?q=a%20red%20car` returns up to 12 kept finds, the closest
first, each with its `id`, `camera`, `kind` (`person`, `vehicle`, `animal` or
`parcel`), `zone` or `null`, `time`, when its picture was taken, and `score`,
how close its picture is to the words. `score` only orders them: it isn't a
percentage, and the closest may still not be what was asked for. It returns
`[]` while nothing is kept. Its picture is at `/api/events/pictures/:id`.
Errors carry a `message` fit to show: `BadSearch` (400, no words or more than
200 characters), `SearchOff` (409), and `SearchDownloading`, `SearchNoMemory`
or `SearchUnavailable` (503). A picture that's gone is a 404, `NoPicture`.
Both need full access, so a device paired for pictures only gets 403.

## Pairing

Everything under `/api/`, `/go2rtc/` and `/push/` needs a paired device,
apart from `/api/health`, `/api/devices/server` and `/api/devices/pair`.
Without one it returns 401 with `Unpaired`. The page's own files stay open,
so a browser that isn't paired can load the pairing page. A server that
only listens on this machine (`KESTREL_HOST=127.0.0.1`) lets this machine
in without pairing; once it listens on the network, this machine needs a
token too.

A device pairs once with a code from `POST /api/devices/code`, such as
`ABCDEFGH`, which works once, for five minutes. Ten wrong codes in five
minutes cancel every open one. `POST /api/devices/pair` takes
`{ code, name, kind }`, where `kind` is `browser`, `cli`, `android` or
`home-assistant`. A browser gets an `HttpOnly` cookie, `kestrel_session`; every
other kind gets its `token` in the reply, once, and sends it as
`Authorization: Bearer <token>`. A wrong, used or late code returns 403
with `PairingRefused`. The code's `link` is the page that pairs with it,
`<server>/pair#pair=…`, Groundwork's pairing link with the code in the
fragment, for a QR code; it's missing when the
server has no address other devices can reach (set `KESTREL_URL` to name
one). `remoteLink` is the same page at `KESTREL_REMOTE_URL`, the address
devices outside the network reach, and is missing without one.

The server keeps only a SHA-256 hash of each token, in `devices.json` in
the state folder, and an owner token in `owner.token` beside it: whoever can
read that folder owns the server.

In the Home Assistant app, the server pairs a `home-assistant` device for
itself, keeps its token in `home-assistant.token` in the state folder, and
offers it to Home Assistant through the Supervisor's discovery, so the
Kestrel integration sets up without a code. Remove that device and the
app's next start pairs a new one.

### Devices that only see pictures

`POST /api/devices/pair` also takes a `scope`, `full` or `pictures`, and each
device in the list has it. Left out, it's `full`. A `pictures` device, such as
a widget on a phone that can be lost, can change nothing. A browser can't ask
for `pictures`, which is refused with `PairingRefused`.

With a `pictures` token, only `GET` and `HEAD` of these answer:

- `/api/cameras`
- `/api/cameras/:source/:camera/frame`
- `/api/cameras/:source/:camera/still`

Everything else that needs a paired device answers 403 with `PicturesOnly`,
and [RTSP](#rtsp) refuses the login. Paths have to be written exactly, with no
doubled or trailing slash and nothing percent-encoded.

## Finding servers

A server listening beyond this machine announces itself on the home
network over mDNS as `_kestrel._tcp`, named after the machine (or
`KESTREL_NAME`), with its `id` and `version` in the TXT record.
`KESTREL_ANNOUNCE=false` keeps it quiet. `GET /api/devices/server` gives
the same `id`, `name` and `version`, and `rtsp`, the port it serves
[RTSP](#rtsp) on, or `null` when it doesn't.

## Versions

A client only works with a server of its own version, so the two never
disagree on the API. A client says its version in `X-Kestrel-Version`, and
a server of another version answers 426 with `VersionMismatch`, giving both
versions and how to update whichever is behind.
`GET /api/devices/server` and `/api/health` answer any version, so a client
can always learn the server's. Only released versions are packaged, so each
release's server and clients match. The page reloads once when it finds
the server was updated, and otherwise asks you to.

## Errors

Every endpoint that needs a source returns 503 with a `SourceUnavailable`
error while it isn't connected. An id that names no source or camera returns
404 with `UnknownSource` or `UnknownCamera`, and asking for something a
source can't do, such as a stream's recordings, returns 404 with
`NotSupported`.

## Recorded video

Each recording in a camera's day has its `begin`, `end`, `reasons` and
`bytes`. `remote: true` marks one that's only on its source so far, and
`sub: true` one its source can also send as the sub stream: a Swann recorder
does, and a Reolink hub always sends the main one. One the server's own
footage covers plays from that, so it has no `sub`.

`GET /api/cameras/swann/1/video?begin=2026-11-11T21:46:00&end=2026-11-11T21:48:00`
sends what a camera recorded between two recorder times as fragmented MP4,
H.264 with no audio, which plays as it arrives. Add `stream=sub` for the small
sub stream, and `download=true` to have a browser save it as a file rather
than play it. `speedUp=2`, up to 4, shortens each frame so it plays that many
times faster: browsers play no faster than 16 times.

`every=1`, up to 60, sends key frames only, one per that many seconds of
recording, from the recorder's own fast forward. The whole main stream only
downloads at about 17 times real time, so it can't keep up past 16, but its
key frames come at about 58. So the page plays 32 times as `every=1` with
`speedUp=2`, at 16 times, in full resolution. The recorder runs one playback
or download at a time; the server waits up to 15 seconds for it to let go of
the last one.

- It runs across recordings, one after another, with the gaps between them
  closed up, so a range over a run of motion clips plays them back to back.
- It starts at the first key frame in the second at `begin`, and runs to the
  end of the key frame group at `end`, so about a second either side.
- It comes faster than real time, around 17 times on the main stream, so a
  minute of 1080p takes a few seconds. Nothing is kept on the server.
- A range with nothing recorded in it returns 404 with a `NoRecordings` error.
  Once video has started, a failure can only cut the response short.

The page plays it through Media Source Extensions. It sets the length from
the range, asks for video from a new `begin` when you seek past what has
loaded, and keeps only a few minutes around the playhead, as a full recording
is about 250 MB.

## Frames

`GET /api/cameras/:source/:camera/frame` is a picture from the camera now.
Unlike `still`, it works for every camera that plays live.

- `width`, from 160 to 1920, is how wide it is: 1024 when left out.
- `view` is the key of one of the camera's `views`, such as `telephoto`: its
  main view when left out.

A camera Kestrel is recording gives its main view from the recording stream,
so the camera is asked for nothing more. A camera with only still pictures,
such as a printer's, answers with its still at the size and type it comes in.
A camera that's turned off, unknown or has neither, and a view the camera
doesn't have, answer 404 with `NoPicture`.

With `width` or `view`, the same picture asked for again within 3 seconds is
given again. At most two pictures are taken at once from one source, and the
rest wait their turn.

## Live video

The server serves go2rtc under `/go2rtc/`, its WebSocket included, so live
video plays from the same address as the page, through a proxy or over HTTPS.
Each camera's `live` in `/api/cameras` names its streams, from its id: such
as `swann_1` for the main stream and `swann_1_sub` for the sub stream. Play
one with `/go2rtc/stream.html?src=swann_1_sub`. `subRatio` is the width over
height to draw the sub stream at when its frames squeeze the picture into
another shape, as the DVR8-4575's 352×288 sub stream does with a 16:9
picture, and `null` when it's drawn at its own shape. `slowStart` says the
streams take seconds to start, as a web page's do while yt-dlp looks them up,
so the page starts those two at a time, in the cameras' order.

`small` names a copy of the sub stream, such as `reolink-hub_1_sub_small`, for
players that refuse what they think they can't decode. A Google Nest Hub takes
H.264 up to level 4.1, and some cameras, Reolink's among them, mark every
stream 5.1 however small it is. The copy is marked at the level its size and
rate need, or keeps its own where that's right already, with the video as the
camera sent it and no sound. ffmpeg makes it only while something plays it,
from the connection the sub stream already has. It's left out for a camera
without a sub stream, for one that isn't H.264, and until the server has first
reached it: the server reads each sub stream for a moment after it starts to
find out.

A camera's other views have streams named after them, such as
`reolink-hub_1_telephoto` for a TrackMix's telephoto lens on a Reolink hub.
It has no sub stream, so it plays its main stream in every layout.

`sound` says whether the streams carry the camera's sound, as a Reolink
camera's do. The DVR8-4575 offers an audio track on every stream but sends
nothing on it, and an MSE player that asks for audio waits for it forever, so
its `sound` is `false`. The page uses go2rtc's own `video-rtc.js` player,
with `media` set to `video,audio` where `sound` is `true` and to `video`
otherwise, so do the same in other players.

### RTSP

A server listening on the network also serves every stream over RTSP, for
players that read a stream address, such as Home Assistant's, on
`KESTREL_RTSP_PORT` (7383 by default):
`rtsp://<device id>:<token>@<server>:7383/swann_1`. The login is a paired
device's id and token, sent with Basic authentication, so removing the
device stops its streams too. Without a working login, each request is
answered 401. RTSP sends the login as plain text, as plain HTTP sends a
bearer token, so it's only as private as your network. Use TCP: the streams
come over the same connection.

## Moving a camera

A camera with `controls.ptz` takes a command as JSON at
`POST /api/cameras/:source/:camera/ptz`, and answers 204:

- `{"_tag": "Move", "pan": 0.5, "tilt": 0}` starts it moving, each from -1
  to 1 with right and down positive, faster the further from 0. It only
  moves eight ways, so a mostly sideways move goes straight sideways. It
  stops by itself a second after the last `Move`, so send it again about
  twice a second for as long as it should keep going.
- `{"_tag": "Stop"}` stops it.
- `{"_tag": "Zoom", "level": 0.5}` zooms its lens, from 0 widest to 1
  furthest across its range. On a TrackMix it only changes the telephoto
  picture.
- `{"_tag": "Preset", "id": 0}` turns it to a preset.
- `{"_tag": "SavePreset", "name": "Gate"}` saves where it points now as a
  preset, in the first free slot. `RenamePreset` takes an `id` and a new
  `name`, and `ClearPreset` an `id`. Names are 1 to 32 characters.
- `{"_tag": "Home"}` sends it home, and `{"_tag": "SetHome"}` makes where it
  points now its home. `KeepHome` sets whether it goes home once it's left
  alone (`on`) and after how many seconds (`backAfter`).
- `{"_tag": "Track", "on": true}` turns following what it sees on or off.
  `Track` also takes what it `follows` (a list of `people`, `vehicles` and
  `animals`), its `method` (`digital` zooms the picture only,
  `digital-first` zooms then turns, `turn-first` turns first), and
  `backAfterLeaving` and `backAfterStopping`, the seconds after its subject
  leaves or stops before it goes home.

`KeepHome` and `Track` change only the fields they're sent.

`GET` on the same route gives its `zoom` now, from 0 to 1 or `null` for a
lens that doesn't zoom, its `presets`, each with its `id` and `name`, its
`home` (`on`, whether one's `set`, and `backAfter` in seconds) and its
`tracking`: `on`, what it `follows` of the `targets` it can, its `method`
of the `methods` it can, `backAfterLeaving` and `backAfterStopping`, and
the `backChoices` it takes for those. `home` and `tracking` are `null` on a
camera without them. A command a camera can't do, such as a preset on one
with none, returns 404 with `NotSupported`.

## Picture settings

A camera with `controls.picture` takes a change as JSON at
`POST /api/cameras/:source/:camera/picture`, and answers with its settings
now, as `GET` on the same route does: `hue`, `brightness`, `contrast`,
`saturation` and `sharpness`, each a share of its own range from 0 to 1, or
`null` for one it doesn't have.

- `{"_tag": "Set", "brightness": 0.6}` changes the settings it's sent and
  leaves the rest. The camera rounds each to the nearest step it has.
- `{"_tag": "Reset"}` puts them all back to the camera's defaults, for one
  with `reset`.

A change takes effect on the live picture at once and stays, as one made on
the camera or recorder itself would. Raysharp recorders and Reolink cameras
have picture settings, each Reolink camera where it says it has them.

## Lights

A camera with `controls.light` says whether its light is on at
`GET /api/cameras/:source/:camera/light`, as `{"on": true}`. The server
keeps what the camera last reported, so it's cheap to ask often. `POST` on
the same route takes `{"on": false}` and answers with the light's state once
the camera reports the change.

A light that can't be reached answers 503 with `SourceUnavailable` and why,
as does one the camera turns down or doesn't report within 5 seconds, while
the camera's picture and recordings carry on. `controls.light` stays `true`
meanwhile. A camera with no light returns 404 with `NotSupported`. A device
paired for pictures only can't read or switch a light. Bambu Lab printers
have one.

## Camera status

A camera with `status` says what it's busy with at
`GET /api/cameras/:source/:camera/status`, such as how a printer's print is
going. The server keeps what the camera last reported, so it's cheap to ask
often. This is one camera's own, apart from what needs you across the server
at `/api/attention`.

```json
{
  "values": [
    { "key": "state", "name": "State", "kind": "state", "value": "running" },
    { "key": "progress", "name": "Progress", "kind": "percent", "value": 64 },
    {
      "key": "time_left",
      "name": "Time left",
      "kind": "duration",
      "value": 2520
    },
    { "key": "layer", "name": "Layer", "kind": "text", "value": "84 of 130" }
  ]
}
```

A camera always lists the same values, each with a `key` that stays the same
and a `name` for people. A `value` is `null` while it doesn't apply, such as
the time left once a print has finished. The `kind` says how to read it:

| Kind       | Value                                                             |
| ---------- | ----------------------------------------------------------------- |
| `state`    | `idle`, `preparing`, `running`, `paused`, `finished` or `failed`  |
| `percent`  | From 0 to 100                                                     |
| `duration` | Seconds; a printer counts in minutes, so 0 is under a minute      |
| `text`     | Words that read on from the name, such as `84 of 130` for `Layer` |

A printer is `finished` for an hour or until its next print, then `idle`, and
`idle` rather than `failed` after a print someone cancelled. A camera that's out of touch answers 503 with `SourceUnavailable` and why,
rather than its old values, while `status` stays `true`. One with no status
returns 404 with `NotSupported`, and a device paired for pictures only gets 403.

## Clips cameras send

A source whose cameras can send their clips to Kestrel themselves, such as
a Reolink camera on its own, has them on or off at
`/api/sources/:source/uploads`. `GET` gives `{ on, last }`: whether the
camera sends to this server now, and when its last clip came, as an ISO
time, or `null` when none has since the server started. `PUT` takes
`{ "on": true }` or `{ "on": false }` and answers with how it went:
`on`, `tested`, the camera's own test of the connection (`true`, `false`,
or `null` for a camera without one) and a `message` to show. A source that
can't send clips returns 404 with `NotSupported`, and one that isn't
connected 503 with `SourceUnavailable`. Where the server couldn't open its
FTP port, such as when another program has it, `GET` says `on` is `false`
and turning it on returns 503 saying so.

Turning it on gives the camera the server's FTP receiver, on
`KESTREL_FTP_PORT` (7381 by default) with data on the ten ports from 7390,
and a login the server makes for that source and keeps in `uploads.json`
in the state folder. The camera is given the server by its DNS name where
the network has one, so it finds the server again after its address
changes. Each clip it sends is kept in the recordings folder as a motion
clip, from the time in its name, and anything else is read and dropped.

## Activity

`/api/activity/jobs` lists what the server does by itself. Each job has its
`id` (`copy`, `clear-out`, `record:<camera>`, such as `record:swann/3`,
`backup`, `restore` or `detect`), its `kind` (`copy`, `record`,
`clear-out`, `backup`, `restore` or `detect`), its `name`, and its `state`:
`idle` until it's next due, `running`, `waiting` for the machine to have
room, or `failed`. `detail` says what it's doing in a few words, and
`since` when it went into its state. `progress` gives how far through this
pass it is (`done`, `total` and `bytes`). A copy also has its `sources`,
each with how many it has `copied`, how many are `left` and the `bytes`,
and `recent`, the recordings it copied most lately, newest first. `lastRun`
and `lastError` give when and what, where there's been one.

`/api/activity/usage` gives the `limits` background work keeps to, `holdUp`
saying why it's waiting where it is, the reading `now`, each of Kestrel's
`processes` (the server, go2rtc and each ffmpeg) with its memory and CPU,
the `disk` the recordings folder is on, and the last hour's readings in
`history`, oldest first. A reading has the machine's `memory`,
`memoryFree`, `swapUsed`, `cores` and `load`, `memoryPressure` and
`diskPressure`, the share of the last 10 seconds something waited for
memory or the disks (0 off Linux), and `kestrelMemory` and `kestrelCpu`,
what the server, go2rtc and ffmpeg use together. Memory is in bytes and
CPU a percentage of one core. The disk has its `folder`, `total` and
`free`, what `recordings` take, what they're `allowed` (the `diskShare`, less
what the free floor, and on btrfs the unallocated reserve, rule out), the `diskShare`
from Settings, and each camera's `files` and `bytes`.

`/api/activity/log` is the activity log, newest first: each job's errors
and finished runs, each with when it was (`at`), the `job` and its `name`,
its `level`, `info` or `error`, and the `message`. `job` and `level` pick
one job or level, and `limit` how many come back, from 1 to 5000, 200 by
default. The server keeps the last 7 days, up to 5 MB, in `activity.jsonl`
in the state folder, so it outlasts a restart.

## Releases

`/api/releases` answers the server's `version`, up to 10 of the newest
stable releases in `releases`, newest first, and `more`, the page listing
every release. Each release has its `version`, the `date` it was published,
its page's `url` and its whole `notes` in Markdown. The server reads them
from GitHub when asked, and keeps the answer for 6 hours. When GitHub can't
be reached or refuses, it answers the last list it had, and with none it
fails with 503. A device that only sees pictures is refused.

## Backups

[Backups](/running#backups) are made, kept and restored under
`/api/backups`. One backup or restore runs at a time, as the `backup` or
`restore` job; starting another while one runs fails with 400.

| Endpoint                                 | Does                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| `GET /api/backups/`                      | The backups kept on the server, newest first                                  |
| `POST /api/backups/size`                 | About how big a new backup comes out, and whether it can be kept              |
| `POST /api/backups/`                     | Starts making one in the backups folder, and returns its `name`               |
| `POST /api/backups/download`             | A one-time `path` that downloads a new backup as it's made, for 5 minutes     |
| `GET /api/backups/download/:code`        | The backup, streamed as it's made                                             |
| `GET /api/backups/files/:name`           | A kept backup, as a file to save                                              |
| `DELETE /api/backups/files/:name`        | Deletes a kept backup; 204                                                    |
| `POST /api/backups/files/:name/restore`  | Restores a kept backup; 204, then the server starts again                     |
| `POST /api/backups/restore?recordings=…` | Restores the backup the request's body carries; 204, then the server restarts |

Each kept backup has its `name`, its size in `bytes`, when it was
`modified` and whether it's `locked`. Making one takes `recordings`, `false`
to leave them out, `cameras` to keep to some, by id, `from` and `to` to
keep to some days, or `hours`, a whole number of 1 or more, to keep to those
with footage from the last that many hours, each in whole, and a `passphrase`
to lock it. `hours` with `from` or `to` fails with 400. `size` takes the same
and answers with the size in `bytes`, the `room` there is to keep one on the
server, and whether it `fits`. Keeping one that
[won't fit the disk](/running#backups) fails with 400 before anything is
written, saying its size and the room there is. Restoring takes
`recordings`, `merge` (the default) to keep the recordings here beside the
backup's or `replace` to delete them first, and a locked backup's
`passphrase`. An uploaded backup sends its passphrase in the
`x-kestrel-passphrase` header, encoded as a URI component, so it stays out
of the address. A wrong passphrase or a damaged backup fails with 400 and
changes nothing. A download link is a path under the server's address, so a
browser can save the backup without holding it in memory, and works once.

## Alerts and push

The server sends alerts to each device by the rules that device saved, in
the Notifications section of its Settings page: what needs you from
`/api/attention`, once as each starts, and each camera's kinds of event. By
default those are PIR, people, vehicles, animals, parcels and the doorbell,
with motion off. A camera's own parcels don't alert while Kestrel's detector
is running and looks for parcels on it, so one delivery doesn't alert twice.
A camera sends each kind at most once every five minutes from each of its
zones, so a car on the road doesn't hold back one on the drive, and the
doorbell at most once every 30 seconds, so the next visitor rings. An alert's
title is like `Person at Front Door`, its body names the zone, such as `In
Drive`, and it opens the camera on Live. Its two buttons are Live, and
Recording, which opens Recordings at the camera 5 seconds before the event,
the alert's `recording`. Some browsers, such as Safari, show no buttons.

A camera's alert carries its picture as it alerted, in `image`: a frame from
the camera's live stream, at most 1024 pixels wide, kept for a day at
`/api/alerts/pictures/<id>` behind the same sign-in as the rest of the API.
The alert goes out first, and asking for a picture still being taken waits
for it. Its `data.frame` is where to fetch a fresh frame from the camera,
`api/cameras/<source>/<camera>/frame`.

Alerts go out as urgent pushes, so a sleeping phone gets them at once. A
phone that's off is tried until the alert expires, and for 10 minutes at
most for a camera's alert, or a day for a problem with the server, then the
alert is dropped, so it never arrives stale.

A person, vehicle, animal or motion stays live while what set it off is
still in view: its push is ongoing work, started as the alert went out,
which the Android app shows with a timer and the camera's frame, fresh every
2 seconds. Each of what set it off, by the detector's track and its zone,
pairs with its own end, and once each has gone, a quiet alert with the same
tag takes its place, saying how long it lasted, such as `In Drive, ended
after 1 min 23 s`.

Each alert expires: 5 minutes after it ended, but never later than its
kind's longest from when it started, 10 minutes for a person, 5 for a
vehicle or an animal and 2 for motion or PIR. A live one still going then
ends as still going, and goes at once. A parcel or a doorbell press stays 12
hours, or until it's opened. What needs you stays a day, or until it clears, when a quiet
alert saying so takes its place for 5 minutes.

A camera has one live alert at a time, ranked person, then vehicle, then
animal, then motion and PIR. A higher kind takes over: the lower one live on
the camera turns quiet, keeping its expiry. A lower kind starting while a
higher one is live comes quiet, without a sound, and doesn't take over. A
parcel, a doorbell press and what needs you aren't ranked.

| Endpoint                         | Does                                                             |
| -------------------------------- | ---------------------------------------------------------------- |
| `GET /api/alerts`                | Every device's rules, with the paired device that saved them     |
| `GET /api/alerts/rules?client=…` | One push client's rules, and the cameras they can cover          |
| `PUT /api/alerts/rules`          | Saves a client's rules, `{ client, attention, cameras, sounds }` |
| `POST /api/alerts/test`          | Sends one client a test alert, `{ client, camera, kind }`        |
| `GET /api/alerts/pictures/<id>`  | A camera's picture as it alerted, as a JPEG                      |

A test alert is built as the camera would send one now, with the camera's
name and picture, the Live and Recording buttons and the client's own sound
pick. A kind that stays live does for 20 seconds, then ends. It goes to that
client's push subscription alone, whatever its rules alert it to, with its
own tag so it doesn't replace a real alert. Settings, Notifications' Test
alert sends one.

A camera a client hasn't set uses the defaults, so a camera added later
alerts it too. Each of a client's cameras can limit a kind to some of the
zones drawn for its detection, as `zones: [{ kind, zones }]`, such as
vehicles from the Drive alone; the cameras listed with the rules give each
camera's zone names. A detection outside those zones, or in none, doesn't
alert that client. Unpairing a device drops its rules and push
subscriptions with it.

`sounds` lists the kinds whose alerts play a sound while Kestrel is open on
the device, `attention` among them for what needs you. Without it, a person,
a parcel and the doorbell do. The sounds are the app's own, at
`/sounds/<kind>.wav`, such as `/sounds/person.wav`.

Browsers and the [Android app](/running#android-app) get them pushed. Each
push's `data` holds the alert's `kind`, its `camera`, `sound`, `"true"`
when the device it goes to plays the kind's sound, which the Android app
reads to pick the kind's notification channel, and `expires`, when the
alert expires, in milliseconds since 1970. The Android app times each alert
out then. A browser can't time a notification out, so the web app's worker
closes those that have expired as each push arrives and as Kestrel's pages
load, at most once a minute. The server follows
Groundwork's push contract, outside `/api`:

| Endpoint                     | Does                                                       |
| ---------------------------- | ---------------------------------------------------------- |
| `GET /push/vapid-key`        | The VAPID public key, as `{ publicKey }`                   |
| `POST /push/subscriptions`   | Keeps a subscription, replacing the client's last one; 204 |
| `DELETE /push/subscriptions` | Drops the subscription with `{ endpoint }`; 204            |

Settings, Notifications' Notify me button subscribes, and Stop notifying
drops it. The keys and subscriptions are kept in `push.json`, and the rules
in `alerts.json`, readable only by you, under `KESTREL_STATE`, else
`$XDG_STATE_HOME/kestrel`, else `%LOCALAPPDATA%\kestrel` on Windows, else
`~/.local/state/kestrel`.

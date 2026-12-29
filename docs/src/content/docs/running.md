---
title: Running it
description: Run a Kestrel server, pair your devices with it, and set up its sources.
---

One Kestrel server keeps your sources, recordings and events, and every
other device uses it: a browser, a phone or the `kestrel`
command. Run it somewhere that stays on, such as Home Assistant or a box on
your network, and pair each device with it once. [Install](/install) has
every package.

## Ways to run a server

### Home Assistant

The [Home Assistant app](/install) runs the server on Home
Assistant OS. Open **Kestrel** from the sidebar: Home Assistant has already
signed you in, so it needs no pairing. It hides Home Assistant's sidebar to
give Kestrel the whole screen; the menu button at the start of the app bar,
or in its menu on a phone, shows it again, and the app's `hide_sidebar`
option keeps it. Other devices pair with it at
`http://homeassistant.local:7380`. The app shares the host's network, so it
announces itself where devices can find it, and runs go2rtc on port 11984,
out of the way of another go2rtc, such as Frigate's. Recordings go in Home
Assistant's media folder, under `kestrel`, and settings and paired devices
in the app's own data.

### Docker

The [container image](/install) runs as its own `kestrel` user and keeps its
config, state and recordings in `/data`, with `ffmpeg` built in. On the
host's network it announces itself so devices find it; with `-p 7380:7380`
instead, pair them by its address. Cameras can only send it their clips on
the host's network. `docker exec kestrel kestrel pair` shows a
code for the first device.

### Linux services

The `.deb`, `.rpm` and Arch packages have two services, both off until you
turn one on:

```sh
# As you, with your own folders, while you're logged in
systemctl --user enable --now kestrel-nvr

# As its own kestrel user, with nobody logged in
sudo systemctl enable --now kestrel-nvr
sudo -u kestrel -H kestrel pair
```

The system service keeps everything in `/var/lib/kestrel-nvr`. For the user
service to run while you're logged out, run `loginctl enable-linger`.

### By hand

`kestrel serve` runs the server. It listens on every address
on port 7380, so pair each device with it.

## Pairing a device

A server answers only devices paired with it, apart from its page and what
pairing needs. A device pairs once with a one-time code, good for five
minutes. Get one from Settings, Devices on a paired browser, which shows a
QR code for a phone too, or with `kestrel pair` on the server's own machine,
as the user the server runs as. Then:

- In a browser, open the server's address and type the code, or scan the QR
  code with a phone.
- With the CLI, run `kestrel pair <code>`.

Servers announce themselves on the network over mDNS, as `_kestrel._tcp`, so
`kestrel servers` lists them, and finds a paired one again
when its address changes. Remove a device in Settings, Devices, or with
`kestrel devices remove <id>`, and it's signed out at once. A server that
listens on `127.0.0.1` alone trusts this computer, so it needs no pairing
from it.

Everything travels over plain HTTP, so keep the server on your own network.
To reach it from outside, put it behind a reverse proxy with HTTPS, and set
`KESTREL_REMOTE_URL` to that address. Then `kestrel pair --remote` shows the
link and QR code at that address instead, for a device away from home.

## Installing the app

Over HTTPS, or on `localhost`, the page installs as an app: it opens in its
own window, starts without a connection, and its icon's menu goes straight to
Recordings, Events or Sources. A browser that offers installs to the page,
such as Chrome or Edge, gets a banner offering it once. Not now puts the
banner away for good in that browser, and Install stays in Settings, About for as
long as the browser can install it. Other browsers install from their own
menu, such as Safari's Add to Home Screen.

## What's new

What's new, from Settings, About or the command bar, shows the notes of
Kestrel's newest releases. After an update, a dot on Settings stays until
you've opened it on that device. The server asks GitHub for the notes only
when the page is opened, and keeps them for 6 hours.

## Android app

The Android app opens the server's own pages, so it has everything the web
app has, with alerts that arrive and play their sounds while the app is
closed. It needs Android 14 or later. A release that changes the app attaches
the APK, and adds it to the F-Droid repository at
`https://android.timmo.dev/repo`; other releases leave the app as it is. Add
that repository in an F-Droid client such as F-Droid or Droid-ify, or add
`timmo001/kestrel` to Obtainium, for updates.

On first start the app asks for the server's address, as you'd open it in a
browser, or scans a pairing code from Settings, Devices on another device,
which opens the server and pairs the phone in one go. Anything in front of
the server that signs you in, such as a reverse proxy's login page, shows
in the app as it does in a browser, and your password manager can fill it.
Then pair the phone with the server as you would a browser. A server on
your home network needs the app to be allowed to reach it on Android 17 and
later. Settings, About, Kestrel's address, Change goes back to the address page.
A long press on the app's icon opens Recordings, Events or Sources, once
the app has opened the server.

Passkeys work in the app, and password managers match your saved login to
it, once the site that signs you in says the app may use its logins. Serve
this as `/.well-known/assetlinks.json` from that site, the one whose
address shows while you sign in, with the type `application/json`:

```json
[
  {
    "relation": [
      "delegate_permission/common.handle_all_urls",
      "delegate_permission/common.get_login_creds"
    ],
    "target": {
      "namespace": "android_app",
      "package_name": "dev.timmo.kestrel",
      "sha256_cert_fingerprints": [
        "05:17:61:D7:05:4F:13:47:18:0D:D8:CB:4B:82:D4:53:E3:13:EE:34:72:9D:03:C3:A0:40:4F:FB:C1:C1:DB:07"
      ]
    }
  }
]
```

Notify me in Settings, Notifications gets this phone alerts. Each kind of
alert has a channel of its own in the phone's notification settings, with
Kestrel's sound for that kind, and the kinds you pick in Settings,
Notifications play it.
The rest come with the phone's usual notification sound. Tapping an alert
opens its camera on Live, and its Recording button opens Recordings from
just before. Each alert gains the camera's picture a moment after it
arrives. A person, vehicle, animal or motion stays live while it's still in
view, with a timer and the camera's picture, fresh every 2 seconds, then
turns into a quiet alert saying how long it lasted, without another sound,
which goes 5 minutes later. A camera's alerts group together, and a person
outranks a vehicle, then an animal, then motion and PIR: a lower one turns
quiet as a higher one starts, and one that starts beneath a higher one comes
quiet. Quiet alerts share the Ended and outranked alerts channel. Every
alert goes by itself in time, a person's after 10 minutes at most, a
parcel's or a doorbell press's after 12 hours, and a problem with the server once it clears.
The app sends its
subscription again each time it opens, in case Android changed it while the
app was closed. Test alert, at the end of Settings, Notifications, sends
this device an alert from a camera and kind you pick, to check the picture,
sound and buttons without waiting for a real one.

### Widgets

The app has two widgets for the home screen: Camera shows one camera's
picture, and Cameras shows a grid of them, either all your cameras or the ones
you pick. Add one from your home screen's widget picker, then pick what it
shows. Setup needs the app signed in: if it says you're signed out, open the
app, sign in, and add the widget again.

A widget set to all cameras follows your list: new cameras appear, and ones
you turn off with Show leave it. A camera you picked keeps its place when
it's turned off or its source is down, with its last picture marked offline.

To set the order in Cameras, drag a camera by the handle at the end of its
row under Choose what to show, then press Add widget, or Save on a widget you
already have. Cameras you haven't ticked can be moved too. Until you move one,
the widget keeps to your list's order. After that, new cameras come after the
ones you've ordered.

Pictures aren't live. A widget fetches new ones about every 15 minutes, or
later while the phone is idle, and shows the time it last did. It also fetches
them when you add or change it, when you tap its refresh button and after you
sign in. Tapping a picture opens that camera in the app. When the tiles are
too small to press one at a time, a tap opens them all.

The widgets sign in as a device of their own, named Widgets on your phone's
model, which [only sees pictures](/api#devices-that-only-see-pictures): it can
list your cameras and fetch their pictures, but can't open recordings or
events, watch live or change anything. A server too old to pair such a device
leaves the widgets signed out.

To sign the widgets out, remove that device in Settings, Devices. They say
you're signed out from their next refresh, and pair a new one the next time
you open the app. Removing a widget from your home screen leaves the device
paired, so to be rid of both, remove the widgets first, then the device.

## Your sources

The server's sources, such as a recorder, and the names you give cameras are
kept in `sources.json` in its config folder: `~/.config/kestrel` (or
`$XDG_CONFIG_HOME/kestrel`) on Linux and macOS, `%APPDATA%\kestrel` on
Windows, or the folder `KESTREL_CONFIG` names. The server writes it when you
save from the Settings page, readable only by you, and you can edit it by
hand too; restart the server after a hand edit.

The Settings page, in the app bar, has Sources, which lists each source
beside the settings its kind takes, one at a time. Add
source picks a kind, Remove takes one out, and a `stream` source lists its
cameras with their addresses. The Run box on a source turns it off
without removing it: the server keeps its settings but doesn't start it.
Cameras, the next section, sets the order first: drag a camera by its
handle, or focus the handle and move it with the arrow keys, Home and End,
to set the order cameras show in across the app. Cameras left out of the
order, such as a new source's, follow in the order their sources give them.
Below it, Names and which are shown names them: the name
shows across the app in place of the source's own name for it, such as
"Garden", or "Ch 3" for a recorder's numbered channel. The Show box beside a
camera's name turns that camera off: it keeps its name and recordings, but
has no live video and isn't recorded.
Save, at the top of each of these sections, restarts only
the sources whose settings changed. If the settings changed since the page
loaded them, such as from another tab, the save is refused: reload the page
and make the change again.

```json
{
  "sources": [
    {
      "id": "swann",
      "kind": "raysharp",
      "name": "Swann recorder",
      "settings": { "host": "192.0.2.10", "username": "admin", "password": "…" }
    },
    {
      "id": "garden",
      "kind": "stream",
      "name": "Garden cameras",
      "settings": {},
      "cameras": [
        {
          "id": "porch",
          "name": "Porch",
          "main": "rtsp://user:…@192.0.2.20:554/stream1",
          "sub": "rtsp://user:…@192.0.2.20:554/stream2"
        },
        {
          "id": "shed",
          "name": "Shed",
          "still": "http://192.0.2.21/snapshot.jpg"
        }
      ]
    }
  ],
  "cameras": [{ "camera": "swann/1", "label": "Front door" }],
  "order": ["garden/porch", "swann/1"],
  "off": ["garden/shed"]
}
```

A source that's off has `"enabled": false`, and `off` lists the cameras
that are off; the file leaves both out while everything's on.

A `raysharp` source is a Raysharp-made recorder, such as a Swann DVR, with
live view, recordings, events and its disks; each channel is a camera. A
`stream` source is cameras you list yourself, each with an `id`, a `name`
and a `main` stream address, any that go2rtc plays (RTSP, RTMP, HLS, MJPEG
and more), with an optional `sub` stream for small tiles. A camera with only
a `still` address shows that picture on the Live page, a new one every few
seconds. Streams have live view only: no recordings or events.

A `reolink` source is a Reolink camera, or a Reolink Home Hub or recorder
with a camera on each channel, from its `host`, `username` and `password`.
Start the host with `https://` where its HTTP port is off. It has live view
from each camera's RTSP main and sub streams, so turn RTSP on in the
camera's network settings, and stills, motion and person, vehicle and animal
detections, read every couple of seconds, and its disks or SD card. A
package it spots is a parcel, and a press of a doorbell's button is an event
of its own; both follow what reolink_aio reads, and are untried on a real
camera. The
server records its cameras over port 9000, Reolink's own protocol, since
some cameras' RTSP main stream weaves in frames from the sub stream, and
falls back to RTSP where that fails; the source's page on Settings says
which it's using. A standalone camera's sub stream is read over port 9000
too, for live view and detection, with sound from its RTSP main stream, since
some cameras send several copies of the RTSP sub stream down one connection.
It too falls back to RTSP. A hub
or recorder's recordings are copied into the recordings folder like a
recorder's: each file is replayed over port 9000, Reolink's own protocol,
and put in an MP4 with ffmpeg as it was recorded, H.265 included, so
nothing is converted. Browsers that can't play H.265 say so on the
Recordings page; download the clip to play it in another player. A
camera's own SD card recordings are listed beside the server's, marked as
on the source only and faded on the timeline, but not copied or played: it
cuts a download short, and older firmware won't replay a file.
Record the camera on the server for footage you can play, or turn on
**Send clips to Kestrel** on its source in Settings. That points the
camera's FTP uploads at the server's own receiver, on port 7381 with data
on ports 7390 to 7399, with a login the server makes for it, and runs the
camera's own test where it has one. Each clip it sends when it sees motion
is kept as a motion clip, for the clip hours, and plays like any other.
Turning it off stops the camera sending.

A `bambu` source is a Bambu Lab P1 or A1 printer's camera, from its `host`
and the LAN `accessCode` on its network settings screen. These printers
have no video stream on the network, only a picture about every 2 seconds on
port 6000, so the camera shows on the Live page as a still that changes as
often. Turn on its LAN mode, or LAN-only liveview, for the feed to
answer.

The printer's recordings come from its storage over FTPS on port 990, with
the same access code: what its camera records during prints, as the
camera's continuous footage, and the timelapse of each print, as a second
camera, such as `bambu/timelapse`. They're MJPEG, so each is converted to
H.264 with ffmpeg as it's copied or played, one at a time. Set
`KESTREL_FFMPEG` for an ffmpeg that isn't on the path; it needs `libx264`.

The printer's light turns on and off from the Live page, the CLI and Home
Assistant, over MQTT on port 8883 with the same access code. It needs no
Developer Mode. Kestrel reads the printer's serial number from its
certificate; fill in `serial` only if the light says it didn't get one.

The same connection says how a print is going: whether it's preparing,
printing, paused, finished or failed, how far it is, how long is left and
the layer. It shows on the printer's picture on the [Live page](/#what-it-does),
in `kestrel camera-status` and as sensors in
[Home Assistant](/home-assistant). A finished print shows for an hour, or
until the next one, and one that had already finished when Kestrel started
shows as idle. A print you cancel shows as idle too, rather than failed,
unless Kestrel wasn't connected when you cancelled it: the printer only says
so for a couple of seconds. After the connection drops, a print's progress comes back
once the printer next reports it, which can take up to 5 minutes for a
paused one.

When that connection is down, only the light and the print's progress are
unavailable.

A `web` source is live streams from web pages you list, each with an `id`,
a `name` and a `page`: a Twitch channel, a YouTube live stream, or any other
page [yt-dlp](https://github.com/yt-dlp/yt-dlp) reads, from an `http://` or
`https://` address. A page's stream address carries a token that soon runs
out, so go2rtc runs yt-dlp each time a stream starts, or starts again after
it drops, for the address that works then. That makes a web camera slower
to start than one on your network, a few seconds or more. They have live
view only: no recordings, events or stills.

The release archives, the Linux packages, the container image and the Home
Assistant app have their own yt-dlp, and Node.js for the sites yt-dlp reads
with JavaScript, such as YouTube; elsewhere, set `KESTREL_YT_DLP` and
`KESTREL_NODE` for ones that aren't on the path. go2rtc copies each stream's
picture through ffmpeg, the one `KESTREL_FFMPEG` names or the one on the
path, and makes its sound again as AAC. Sites change, and yt-dlp catches up
in its releases, so a page that stops playing may need a newer one.

Keep to each site's terms. Some don't allow their streams to be shown
elsewhere, and Twitch's ads play in the stream as they would on its page.

A source's `id` names its cameras, such as `swann/3`, so links and labels
keep working as long as it stays the same. It holds logins, so keep it to
yourself. The API never sends a password back: the page shows which are set,
and a save keeps each one you didn't change.

## The recorder's details from the environment

Before there's a sources file, the server runs one Raysharp recorder, `swann`,
from the environment. A Raysharp source whose settings leave its address or
login out falls back to the same variables, so the login can stay out of the
file. Copy `.env.example` to `.env.local`, which git ignores, and fill it in:

| Variable                         | What it is                                          |
| -------------------------------- | --------------------------------------------------- |
| `KESTREL_RAYSHARP_HOST`          | The recorder's address on your network              |
| `KESTREL_RAYSHARP_PORT`          | The control port, 9000 unless it was changed        |
| `KESTREL_RAYSHARP_RTSP_PORT`     | The RTSP port, from the recorder's network settings |
| `KESTREL_RAYSHARP_USERNAME`      | A user on the recorder                              |
| `KESTREL_RAYSHARP_PASSWORD`      | That user's password                                |
| `KESTREL_RAYSHARP_RTSP_USERNAME` | The RTSP user, when it isn't the one above          |
| `KESTREL_RAYSHARP_RTSP_PASSWORD` | The RTSP password, when it isn't the one above      |

Live video logs in to the RTSP port with the RTSP user and password when
they're set. Some recorders keep a separate RTSP password: if live players
show `wrong user/pass`, set it there.

`mise run serve:server` reads the file through 1Password's `op run`, so the
login can be `op://vault/item/field` references rather than the values
themselves. A field whose name has spaces can be referenced by its ID.

So 1Password doesn't ask each time the server starts, run `mise run auth:save`
once. It fills in the references and saves the result to
`~/.config/kestrel/recorder.env`, which only you can read, and the server
uses that file while it's there. After changing the login, run it again;
`mise run auth:forget` removes the file.

## Copying your setup to another server

To move to a server on another machine, such as the Home Assistant app,
pair the CLI with it (see [Agents](/agents)), then run:

```sh
kestrel config copy --server http://<server>:7380
```

It sends this machine's sources, their logins, the camera names and order,
and what's recorded and for how long, through the other server's API, so
there's no SSH or Docker involved. A field your `sources.json` leaves empty
is filled in from the environment or `~/.config/kestrel/recorder.env`,
such as `KESTREL_RAYSHARP_PASSWORD`. The recordings folder is left to the
other server, since it's a path on this machine. Where the other server
has sources this machine doesn't, it stops and says which; `--replace`
drops them. The logins travel over plain HTTP, so copy over your own
network, not across the internet.

## Starting the server

```sh
mise run serve:server
```

It runs in the background through Pitchfork, at
<https://server.kestrel.localhost>, and serves the web client and its API.
It starts each source as it starts, and a recorder logs in again, waiting
longer each time, whenever the connection drops. A source that can't start,
such as one with no address, shows as not connected with the reason. `mise
run serve:server:logs` follows its log.

`serve:server` listens on `127.0.0.1:7380`, so it trusts this machine and
needs no pairing. go2rtc only listens on `127.0.0.1:1984`, and the server
passes it through under `/go2rtc/`; it starts go2rtc again whenever the
cameras' streams change. go2rtc's RTSP server stays on `127.0.0.1:1985`,
since its ffmpeg sources hand their output back through it. Set
`KESTREL_HOST` to listen on another address, such as `::` to use it from a
phone, where every device [pairs](#pairing-a-device) first, and
`KESTREL_PORT`, `KESTREL_GO2RTC_PORT` and `KESTREL_GO2RTC_RTSP_PORT` for
other ports. A server listening on the network also serves the live streams
over [RTSP](/api#rtsp) to paired devices, on `KESTREL_RTSP_PORT`.

## Recordings

Recordings are local first: the web client and CLI play from the
recordings folder on the server wherever it has a copy. The server writes
its own recordings there, and copies each source's in beside them, with
why each was made, such as motion, in the file's name:
`<day>/<time>.motion.mp4`. What a source has that isn't copied yet, such
as footage older than the hours kept, is listed too, marked as on the
source, and plays from it. A source that can't hand its recordings over,
such as a Reolink camera's SD card, has them listed as on the source only,
faded on the timeline, with no Play or Download, unless the camera sends
its clips to the server itself.

### Copying from sources

Every 10 minutes the server looks at what each source with recordings of
its own, such as a recorder, has from within the hours kept, and copies
what the folder doesn't have yet. It copies one file at a time, at full
quality: clips first, then continuous footage, newest first, and reads no
faster than the copy rate under [Background work](#background-work). A file
is written beside its final name and moved into place once whole. Past the
disk share, a file is only copied when an older one would be cleared out
to make room for it.

### Recording cameras

The server can record cameras itself, for those whose source keeps no
recordings of its own, such as a Reolink camera or a stream. It needs
`ffmpeg` installed. Each picked camera's main stream is read from go2rtc,
so the camera serves one connection however many watch or record it, and
saved unchanged, video only, as 5-minute MP4 files in
`recordings/<source>/<camera>/<day>/` in the state folder, or a folder you
choose, such as a share on a NAS.

### Keeping recordings

Each hour the server clears out old recordings, its own and those copied
from sources alike:

| Setting           | Default       | What it keeps                                                       |
| ----------------- | ------------- | ------------------------------------------------------------------- |
| `continuousHours` | 168 (7 days)  | Footage recorded all the time, in files with no reason or `normal`  |
| `clipHours`       | 720 (30 days) | Clips recorded for a reason, such as motion or PIR                  |
| `diskShare`       | 10            | The most of its disk the recordings folder may use, as a percentage |

Past the share, whatever is furthest through its own hours goes first: a
clip a week into its 30 days goes before continuous footage an hour into
its 7, and footage 4 days into its 7 goes before that clip. 5% of the disk
is always left free, and on btrfs, where free space can hide that every
chunk is allocated and metadata can't grow, 8 GiB of it is also kept
unallocated, which is read from `/sys/fs/btrfs`. Copying from sources follows the same order, so it
never copies an old clip only to clear out newer footage for it. A file
written to in the last two minutes is left alone. Only folders with the
server's marker are touched, so a shared folder is safe.

Pick the cameras, folder and how long they're kept in Settings, Recording.
They're saved in `sources.json` under `recording`,
beside the rest of the settings, so every client sees the same ones, and
the server picks up a change without restarting.

### Background work

Copying from sources and clearing out old recordings keep to limits, so
the server can share a small machine, such as a Home Assistant Green, with
everything else on it. Before each file, and while it copies, background
work waits while any of these is past its limit, and carries on after.
Clearing out waits at most 10 minutes, then runs anyway, as it frees the
disk. Live view and the server's own recording never wait.

| Setting       | Default | What it limits                                                                  |
| ------------- | ------- | ------------------------------------------------------------------------------- |
| `copyRate`    | 2       | How fast a copy reads from a source, in MB a second                             |
| `memoryFree`  | 15      | The share of the machine's memory kept free, as a percentage                    |
| `memoryLimit` | 512     | The most memory the server, go2rtc and ffmpeg may use together, in MB           |
| `cpuShare`    | 50      | The most of the machine's CPU they may use, as a percentage, over half a minute |

The detector's own memory, about 450 MB with its model on the GPU, stays
the same while detection is on, so it's left out of `memoryLimit`; it still
counts towards the memory kept free. A camera with Parcels on adds about
1 GB more, for the second look at each person, which runs on the CPU and
only loads once a camera wants it.

It also waits while the machine is short of memory or its disks are busy,
from Linux's pressure figures: something waiting for memory over 5% of the
time, which means it's swapping, or for the disks over 30%. Set the limits
in the Background work group of Settings, Recording; they're saved under
`recording.limits`.

The Activity page shows each job, such as the copy and each camera's
recording, with what it's doing, how far through it is, its last run and
last error, the recordings copied lately, and what each camera's
recordings take on disk. It also shows the server's memory and CPU against
these limits and the machine's, with the last hour of each, and says why
background work is waiting when it is. `kestrel jobs` and `kestrel usage`
print the same.

After changing the server, restart it with `mise run serve:server:restart`.
If it doesn't come up without a saved login, `op run` may be waiting for
1Password to be unlocked.

## Search by description

Turn it on in Settings, Detection, to find things on Events by describing
them, such as "a red car" or "someone with a dog". While it's on, Kestrel
keeps a small picture of each person, vehicle, animal and parcel found, for 30
days and up to 1 GB, the oldest going first, in `search` in the state folder.
Only paired devices with full access can see them. They stay out of Kestrel's
backups. Turning it off stops adding to them, and what's kept goes as it
reaches 30 days.

It needs detection on for at least one camera, as the detector reads each
picture. What a camera finds itself is kept too, from a picture taken as it
reports it. It starts empty and fills as things are found, and nothing is read
from older recordings.

Turning it on downloads the text model, 221 MB, first. A search then starts a
process of its own, which takes about 1.2 GB of memory and goes after a minute
without a search, so it only starts with 1.5 GB free. The first search takes a
few seconds. The detector also holds about 1 GB more to read the pictures, from
the first find for as long as it runs. A camera with Parcels on already takes
that memory, and the two share it. What you type isn't logged or kept.

The closest matches are guesses. Colours at night, in infrared, and small or
far things are the hardest.

## Backups

A backup holds everything a server needs to come back as it was: the
sources and their logins (`sources.json`, and `recorder.env` where there's
one), the server's id, its paired devices and owner token, push
subscriptions and alert rules, the uploads it's been sent and the activity log.
Make one in Settings, Backups, or with `kestrel backups make` (see
[Agents](/agents)). Recordings are left out by default: take Last 24 hours
for the settings with every camera's last 24 hours of recordings, or Choose
for every camera's or some cameras' recordings, from every day or some days.
The last 24 hours go by when each file started and how long it ran, so one
that runs into them goes in whole. This machine's own CLI connections, and
files the server makes again, such as go2rtc's config, stay out.

A backup is a `.kestrel-backup` file: a tar archive with
`kestrel-backup.json`, saying what's in it, first. It's made as it's read,
so a download starts at once, however large. It holds the sources' logins,
so lock it with a passphrase unless it's kept somewhere only you can read.
A locked one is encrypted with AES-256-GCM, from a key scrypt makes of the
passphrase, and can't be opened, or cut short without it showing, without
it. There's no way to get a passphrase back.

Download it, or keep it in `backups` in the server's state folder, where
the Backups section lists it to download, restore or delete. Copy the ones
you keep somewhere else too, so they outlast the machine. Kestrel doesn't
make backups by itself.

A backup is only kept on the server where it fits in the room that
[clearing out](#keeping-recordings) leaves: the disk's free space above the 5% it
always keeps free, and on btrfs no more than can be written before its
unallocated space runs low. Settings, Backups shows about how big the backup
is as you choose what goes in, and where it won't fit, turns off Keep on the
server and says the size and the room there is. The server checks again before
anything is written. Download it instead, or put fewer recordings in.

Restore one kept on the server, or upload a file, in Settings, Backups or
with `kestrel backups restore`. The settings, the server's id and its paired
devices become the backup's, so devices it knew stay paired, and a browser
it didn't has to pair again. Recordings already here are kept beside the
backup's by default, keeping the one here where both have a file;
replacing them deletes Kestrel's camera folders first, never anything else
in the recordings folder. The backup is read and checked in full before
anything changes, so a wrong passphrase or a damaged file leaves the
server as it was. The server then starts again and puts it in place before
it reads anything, and the page loads again once it's back. Recordings go
in the recordings folder the backup's settings name, or this server's own
where that folder isn't on this machine. One backup or restore runs at a
time, as the `backup` or `restore` job on the Activity page.

An upload that's cut off changes nothing: the server removes what it had
read, marks the `restore` job as failed, and the next upload starts from the
beginning. One that sends nothing for 2 minutes counts as cut off; a slow one
that keeps moving is never stopped. So for a large backup over a slow or
unreliable connection, copy the file into `backups` in the server's state
folder with a tool that can
carry on where it stopped, then restore it by name. With `rsync`, run this
again after a dropped connection until it finishes, where `server` is how you
reach the server's machine over SSH and `<state>` is its state folder
(`KESTREL_STATE` in [Settings](#settings)):

```sh
rsync --partial-dir=.rsync-partial --progress \
  kestrel-2026-11-13.kestrel-backup server:<state>/backups/
```

The name has to start `kestrel-`, go on with only letters, digits, `-` and
`_`, and end `.kestrel-backup`, and the server's user has to be able to read
the file, so copy it as that user where you can. What's still on its way
isn't listed as a backup. Then restore it in Settings, Backups, or with
`kestrel backups restore` and its name, run from a folder without a copy of
it, which would be uploaded instead. The server needs room for the file and
the files unpacked from it at once; delete it once it's restored.

When you move to another machine, stop the old server before you restore.
Both would announce the same id, so Home Assistant could switch between them.

On Home Assistant, a Home Assistant backup of the app takes its settings
and paired devices, but its recordings are in the media folder, which a
Home Assistant backup only takes when it includes Media. A Kestrel backup
takes both. Kestrel backups kept on the server are left out of Home
Assistant's backups of the app, as they're copies already.

## Settings

| Variable                   | Default                          | What it sets                                                       |
| -------------------------- | -------------------------------- | ------------------------------------------------------------------ |
| `KESTREL_HOST`             | `::`                             | The address the server listens on; `serve:server` sets `127.0.0.1` |
| `KESTREL_PORT`             | `7380`                           | The server's port (`PORT` too, for Pitchfork)                      |
| `KESTREL_FTP_PORT`         | `7381`                           | The port cameras send their clips to, with data on 7390 to 7399    |
| `KESTREL_RTSP_PORT`        | `7383`                           | The port paired devices play live streams from over RTSP           |
| `KESTREL_GO2RTC_PORT`      | `1984`                           | go2rtc's port                                                      |
| `KESTREL_GO2RTC_RTSP_PORT` | `1985`                           | go2rtc's RTSP port, on 127.0.0.1 only                              |
| `KESTREL_GO2RTC`           | `go2rtc`                         | The go2rtc binary; the packages use their own                      |
| `KESTREL_FFMPEG`           | `ffmpeg`                         | The ffmpeg binary, for recording, web pages and detection          |
| `KESTREL_YT_DLP`           | `yt-dlp`                         | The yt-dlp binary, for web pages; the packages use their own       |
| `KESTREL_NODE`             | `node`                           | Node.js, for yt-dlp and the detector; the packages use their own   |
| `KESTREL_DETECT`           | `packages/detect/src/main.ts`    | The detector's script; the packages use their own                  |
| `KESTREL_WEB`              | `packages/web/dist`              | The built web client; the packages use their own                   |
| `KESTREL_CONFIG`           | `~/.config/kestrel`              | Where `sources.json` is kept                                       |
| `KESTREL_STATE`            | `~/.local/state/kestrel`         | Where paired devices, push subscriptions and recordings go         |
| `KESTREL_RECORDINGS`       | `recordings` in the state folder | Where the server's own recordings go                               |
| `KESTREL_NAME`             | The machine's name               | The name devices see the server by                                 |
| `KESTREL_URL`              | Its address on the network       | The address other devices reach it at, for pairing links           |
| `KESTREL_REMOTE_URL`       | None                             | Its address from outside, for `kestrel pair --remote`              |
| `KESTREL_ANNOUNCE`         | `true`                           | Whether it announces itself over mDNS; `false` keeps it quiet      |
| `KESTREL_INGRESS_PORT`     | None                             | A port for Home Assistant's ingress, which the app sets            |
| `KESTREL_INGRESS_FROM`     | The Supervisor's address         | The only address the ingress port answers                          |
| `KESTREL_APP_OPTIONS`      | None                             | The Home Assistant app's options file, which the app sets          |

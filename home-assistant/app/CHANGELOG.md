You can now pick the picture quality on Live and Recordings, and a camera whose picture stops comes back by itself.

### Highlights

- **New:** Pick Automatic, Clear or Fluent quality
- **Fixed:** Two cameras at high speed no longer lose quality needlessly
- **New:** Frozen live pictures and silent detection streams restart themselves
- **Changed:** Standalone Reolink cameras' small stream uses Reolink's protocol

### Pick the quality

Live and Recordings each have a Quality menu, also on Q. It's there on a phone on its side and in full screen, with speed beside it on Recordings.

- **Automatic** is the default and lets Kestrel choose.
- **Clear** always plays the full picture. At high speeds, with several cameras on one recorder, it shows fewer pictures a second to keep it.
- **Fluent** plays the small stream where the camera or recorder has one. On other recordings it shows fewer pictures from 4x up.

Live and Recordings each remember their own choice on that device. Downloads and stills keep their full quality. Live hides the menu when none of the cameras showing has a small stream, and an embed can hide it with `?hide=quality`. The [docs](https://kestrel.timmo.dev) have the details.

### Full quality with several cameras at speed

Playing two cameras together at 8x could drop a recorder's camera to its small, blurry stream, even when the other camera was playing from Kestrel's own files and asked nothing of the recorder. Automatic now counts only the cameras really playing from that recorder.

### Pictures that stop come back

A camera that dropped out could leave Live frozen, or leave detection connected with no pictures and nothing saying so. Live now starts a picture again after about 10 seconds without a new frame, holding the last one meanwhile, and waits longer each time that doesn't help, up to a minute. Detection opens a camera's stream again after 20 seconds without a picture and reports it. A stream that's slow to start gets a minute for its first picture.

### Reolink's small stream

Some Reolink cameras send several copies of their small stream at once over RTSP, which could freeze Live and damage some of the pictures detection looks at. For a camera connected directly, not through a hub or recorder, Kestrel now reads that stream over Reolink's own protocol, as it already does for recording. If the camera refuses, Kestrel goes back to RTSP. This adds a second connection to the camera.

### Other changes

- **Server**: Detection asks cameras for video only.
- **Web app**: On narrow phones, the zoom, quality and Next camera buttons stay inside their bars. Speed keeps its icon on a phone on its side. On an upright phone, Stop in Recordings is under More.

Kestrel can now look for people, vehicles and animals itself, on cameras that only report motion, such as older Reolink cameras and Swann recorders. It's off until you turn it on for a camera.

## Detection

- Settings has a new **Detection** card. Each camera with live video gets a switch. Turned on, you pick the stream to read (Small, the default, or Main) and what to look for: people, vehicles and animals.
- Draw **masks** over parts of the picture to leave out, such as a busy road or a tree, and **zones**, such as Drive or Door, to say where something was found. Tap **Add mask** or **Add zone**, tap each corner on the picture, then **Keep**. Shapes are kept as fractions of the picture, so they still fit if you change streams.
- Detection only looks while something happens: for 10 seconds after the camera's own motion or PIR, 5 pictures a second. It uses YOLOX-Tiny through OpenVINO, on an Intel GPU where there is one and on the CPU otherwise.
- Something has to be seen 3 times and has to move before it counts, so a car parked in view isn't reported every time someone walks past.
- What it finds shows like the cameras' own detections: a chip on Live, a mark on Recordings, and an event on the Events page and in `/api/events`, where it has `by: "kestrel"`, how sure it was (`score`), and the zone it was first seen in. The Home Assistant integration picks them up as it does a camera's own.
- The model (20 MB) and OpenVINO (about 170 MB) aren't in the package. The server downloads them to its state folder the first time detection is turned on, and checks each against a pinned checksum.
- Activity shows the detector as **Detect people, vehicles and animals**, with any problem it has. If it stops, the server starts it again after 5 seconds, waiting longer each time, up to 5 minutes.
- The detector's own memory, about 450 MB with its model on the GPU, stays the same while detection is on, so it's left out of the memory limit for background work. It still counts towards the memory kept free.

## Running it

- `KESTREL_DETECT` sets the detector's script. The desktop app, the packages and the container image use the one built into them.
- `KESTREL_FFMPEG` and `KESTREL_NODE` are used by detection too.
- The API, CLI and Kestrel skill know the new `detect` job kind.

## Docs

- The protocol docs say where a Raysharp recorder's PIR comes from: the recording it files for the alarm, as the status it reports says motion even during a PIR recording.

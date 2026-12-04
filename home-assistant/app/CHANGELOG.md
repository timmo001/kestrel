Hardens detection against a camera stream that jumps or stalls.

## Fixes

- The detector's ffmpeg stamps each picture as it arrives, rather than trusting the stream's own times. A stream whose times jump, such as when go2rtc starts again, could make it build thousands of pictures to fill the gap, using several cores and gigabytes of memory until the system stopped the server.
- It decodes with two threads, so a camera set to detect on its main stream stays at a few hundred MB. On a 5 MP camera's main stream that's about 125 MB and a quarter of a core, still keeping up with five pictures a second.

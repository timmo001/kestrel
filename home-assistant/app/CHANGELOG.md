Fewer repeat alerts about the server, and paired devices and phones' push subscriptions saved safely.

## Alerts

- A source that's down now alerts once until it's back, however its error reads as it tries again. Before, each new wording, such as "refused" then "timed out", alerted the phone again.
- Each source's problem has its own notification, so two sources down at once both show, and one coming back clears its own rather than waiting for the other.

## Server

- Paired devices, push subscriptions, alert rules and cameras' upload logins are saved one at a time, written beside the file and moved into place. Two devices pairing at once could leave one out of the file, so it was gone after a restart, and a save cut off by a crash or power cut could leave a broken file. A broken push file meant new push keys, so every phone stopped getting alerts until it subscribed again.
- Unpairing a device while another pairs no longer loses the new one, and a pairing code can only ever be used once, even by two devices at the same moment.
- A camera asking for its upload login twice at once gets the same one both times.

## Development

- More tear checks: MP4 writing and reading, mixed-stream repair, MPEG-TS, Raysharp messages and recorded video, Raysharp download stretches, Reolink clip names, RTSP, copying recordings from sources, pairing, and server problem alerts. `mise run test:tear` runs each model 50 times.

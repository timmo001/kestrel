A fix for Swann and other Raysharp recorders: PIR now shows as PIR.

## Fixes

- On a Swann or other Raysharp recorder, a camera's PIR now shows as PIR on Live, Recordings and Events, and to Home Assistant. Some firmware sends PIR as plain motion and names the camera's recording mode as motion too, so 0.7.8's fix still showed every one as motion. Kestrel now looks at the recording the recorder makes for the alarm, which it files as PIR, and the event's end takes the same kind as its start.

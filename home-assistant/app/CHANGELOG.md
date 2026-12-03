Moves live streams over RTSP to port 7383, so they no longer clash with a server that uses 7382 for Home Assistant's ingress.

## Server

- RTSP is now on port 7383 by default (`KESTREL_RTSP_PORT`). 0.7.0 used 7382, which a server can already be using as its ingress port (`KESTREL_INGRESS_PORT`), and then the server couldn't start.
- When `KESTREL_RTSP_PORT` is set to the server's own port or its ingress port, the server now leaves RTSP off and says so in its log, rather than failing to start.

## Python connector

- `kestrel-connector`, the Python library the coming Home Assistant integration talks to the server with, is now built with each release, ready for PyPI.

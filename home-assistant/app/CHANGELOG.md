Smoother starts and stops for the server.

## Server

- go2rtc waits up to 8 seconds, the first time, for sources that are still connecting, so it starts with every camera's streams. It used to start with the sources ready so far and start again about 5 seconds later, cutting off recording, Live and detection, and logging a few 404s for the camera that was late.

## Linux packages

- Stopping the server through systemd counts as a clean stop. The server exits with 130 when it's interrupted, which systemd took as a failure, so each stop or restart was logged as failed.

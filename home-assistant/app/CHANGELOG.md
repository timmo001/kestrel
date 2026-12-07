Reolink cameras that send clips to Kestrel now get an FTP server they can actually find, and the bundled yt-dlp is up to date.

## Reolink

- Turning on **Send clips to Kestrel** no longer gives a camera a host name only the server knows. On a server using systemd-resolved, such as Arch, the server's own DNS made up a name for itself that the camera couldn't look up, so nothing arrived while uploads still read as on. Now a camera with its own FTP test is given the name first, and the address if it can't reach Kestrel by the name. A camera without the test is given the address. Cameras already set up either way keep reading as on (timmo001/kestrel#37).

## Web streams

- The bundled yt-dlp is now 2026.12.06.

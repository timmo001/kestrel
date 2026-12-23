A maintenance release: the Home Assistant integration's tests move to patched libraries, and the Android app's shell is updated.

### Other changes

- **Home Assistant**: Only what the integration's tests use has changed, not the integration itself. They now run on patched copies of orjson and Pillow, as Home Assistant 2026.12 does, in place of versions with known vulnerabilities. Neither library was ever part of what Kestrel installs.
- **Android app**: The shell the app is built on is updated to Groundwork 0.96.0, with nothing new to see in Kestrel.

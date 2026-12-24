Kestrel now shows what changed in each release, with a dot on Settings after an update.

### Highlights

- **New:** What's new page with the latest release notes
- **New:** A dot on Settings after an update

### What's new

Seeing what an update changed meant going to GitHub. There's now a What's new page, reached from Settings, About or by searching for it, showing the newest releases and which one you have. After an update, a dot shows on Settings until you open it. The server reads the notes from GitHub, so a device needs no internet access of its own for them. See [Running it](https://kestrel.timmo.dev/running#whats-new). ([timmo001/kestrel#29](https://github.com/timmo001/kestrel/issues/29))

### Other changes

- **Server**: `/api/releases` serves the newest releases, read from GitHub and kept for six hours. See [API](https://kestrel.timmo.dev/api#releases).
- **Android app**: Groundwork's app shell updated to 0.107.0.

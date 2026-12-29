Widgets work after typing a whole pairing link in the Android app, Back in full screen closes an open menu first, and the `kestrel` command keeps its errors apart from its output.

### Highlights

- **Fixed:** Android widgets load after typing a whole pairing link
- **Changed:** Back in full screen closes an open menu first
- **Changed:** Command line errors go to standard error

### Pairing links in the Android app

Typing or pasting a whole pairing link, such as `https://kestrel.example.com/pair#pair=…`, as the app's address used to save the Pair page as Kestrel's address. The app then opened on Pair each time, and widgets couldn't load.

The app now reads a typed link as it reads a scanned one: it saves Kestrel's own address and opens the link to pair. Links with a slash after `pair` work too, typed or scanned, and so does Kestrel served under a path. If the app already saved the Pair page, enter the address again under Settings, About, Kestrel's address, Change.

### Command line errors

When a `kestrel` command failed, its error was printed to standard output, mixed in with the data a script reads. Errors now go to standard error, and so does the help shown for a mistyped command. A script that looks for the error text in the output needs to read standard error instead, such as with `2>&1`. What a command prints when it works hasn't moved, and `kestrel serve` still logs to standard output.

### Other changes

- **Android app**: Back in full screen closes an open menu before it leaves full screen.

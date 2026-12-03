The Home Assistant integration now meets the quality scale rules it already said it met: its devices no longer name the wrong maker, camera views and the Storage sensor follow Home Assistant's rules, and pairing again checks it's the same server.

## Home Assistant integration

- Source and camera devices no longer say Kestrel made them, so a Reolink camera or a Swann recorder doesn't show Kestrel as its maker. Devices added by earlier versions lose it too.
- A source that doesn't say its model no longer shows its kind, such as `stream` or `raysharp`, as its model.
- A camera with more than one lens names its Main, Wide and Telephoto pictures in your language. Views Home Assistant doesn't know keep the name Kestrel gives them.
- The Storage sensor is an enum sensor with `ok` and `problem` as its states, so automations and the UI can offer them.
- Camera entities no longer carry Kestrel as their brand.

## Fixes

- Pairing again after a lost sign-in now checks the server at the entry's address is the same Kestrel server. A different one stops the flow with a message to add it as a new server, rather than swapping the entry over to it.
- Pairing again when the server doesn't answer now says it can't reach it, instead of trying to pair.

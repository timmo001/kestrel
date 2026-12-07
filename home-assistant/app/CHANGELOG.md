The web app gets a command bar: press Ctrl+K or Cmd+K, or the button in the app bar, to jump to any camera, source, day of recordings or event.

## Web app

- **Command bar.** A button in the app bar shows the page you're on, with a small chip counting what needs you, red when any of it is an alert. It and Ctrl+K or Cmd+K open a search over:
  - every page;
  - each camera's live view, marked when it has no signal;
  - each source, with its connection and any problems;
  - the last 7 days of recordings;
  - the 20 newest motion and PIR events, each opening Recordings at that moment.
- What the page you're on shows ranks higher, the camera you're watching highest, and sources that are offline or have a storage, clock or signal problem rank higher too. What you pick is remembered, so the places you go often come first.
- Chips under the search narrow it to one kind, such as Cameras or Events. When they don't fit, drag the row or use the buttons at its ends.
- Actions: open a camera full screen, jump to today's recordings, play back a camera's recordings from today, and switch theme or mode.
- Paste a camera's ID, a source's ID or a Kestrel link with `camera=` in it, and the menu offers to watch it live, play it back or show the source's health.
- On a narrow screen, where the nav links fold away, the button takes their place. The embedded live view leaves the shortcut off.

## Dependencies

- Groundwork is now 0.58.1, which adds the command menu's chips.

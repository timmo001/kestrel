Cameras no longer blink black as Live opens on Android, and bottom sheets can be swiped closed and resized.

### Highlights

- **New:** Bottom sheets resize and close with a swipe
- **Fixed:** Cameras no longer blink black as Live opens on Android
- **Fixed:** Cameras in Recordings stay grey while they load
- **Fixed:** Camera setup asks before discarding an unsaved preset name

### Cameras load without the black blink

On Android, each camera could turn black for a moment as Live opened, between its loading grey and its picture. The grey now stays until the picture is there.

In Recordings, cameras now stay grey while they load instead of turning black first. A short moment of black is left as the page opens.

Part of the work in timmo001/kestrel#33.

### Bottom sheets swipe and resize

On a phone, bottom sheets open at their content's height, or at half the screen when it's longer. Drag one to make it bigger or smaller, or swipe it down to close it. The bar at the top works with a mouse and the keyboard too.

This comes with [Groundwork 0.116.0](https://github.com/timmo001/groundwork/releases/tag/0.116.0).

### Unsaved preset names are kept

The camera setup sheet now asks before it discards a new preset's name you haven't saved. If saving the preset fails, the name stays so you can try again.

### Other changes

- **Home Assistant**: the integration hasn't changed since 0.7.81, so this release needs no Home Assistant update.

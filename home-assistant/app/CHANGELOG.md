The Android app now has home screen widgets for your cameras, one for a single camera and one for all of them or the ones you pick.

### Highlights

- **New:** Android widgets show your cameras on the home screen
- **Fixed:** Pages no longer hang after several loads on localhost

### Camera widgets on Android

Add either from your home screen's widget picker, then pick what it shows:

- **Camera** shows one camera.
- **Cameras** shows all your cameras or only the ones you pick, up to a full page. Set to all, it includes cameras you add later.

Pictures show whole, never cropped, and aren't live. They're fetched when you add or change a widget, when you tap its refresh button and after you sign in. Tap a camera to open it in the app. Where the tiles are too small to press one at a time, a tap opens them all. A camera you picked that goes offline keeps its last picture, with the time it's from.

The widgets sign in as a device of their own that only sees pictures: it can't open recordings or events, watch live or change anything. To sign them out, remove that device in Settings, Devices. They need the server on 0.7.55 or later.

See [Widgets](https://kestrel.timmo.dev/running#widgets) for the details.

### Pages that hung on localhost

With Kestrel open over plain HTTP at `localhost`, a page you left or closed could keep its connection to the server until the next camera event. A browser allows only six, so after about six loads the next page waited with nothing playing and no error. Pages now let go of it as they close.

### Other changes

- **Web app**: Live's More layouts menu closes on Escape. In the light theme on a phone, the picked layout is marked in the right place.
- **Android app**: Alert links open through the app's shared shell. Dependencies are updated, including Groundwork 0.103.1.

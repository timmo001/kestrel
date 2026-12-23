This closes a last small gap in Kestrel's sign-in, and lets an app pair to see pictures and nothing else.

### Highlights

- **Security:** One page still opened without a paired device
- **New:** Apps can pair to see only cameras and pictures
- **New:** Ask for a camera's picture at the size you need

### The last page behind the sign-in

After 0.7.54, one page still opened without a paired device: the front page of go2rtc, which Kestrel uses for live video. It showed nothing about your cameras and led no further, but it now needs a paired device like the rest. If you're still on 0.7.53 or earlier, read [0.7.54's notes](https://github.com/timmo001/kestrel/releases/tag/0.7.54) too, as that update matters more.

### Pair an app that only sees pictures

An app can now pair for pictures only. It can list your cameras and get a picture from each, and is refused everything else: live video, recordings, settings and pairing. It suits something like a widget on a phone that could be lost. Settings, Devices shows "Can only see pictures" beside these devices.

An app can also ask for a camera's picture at the width it needs, and pick a view on a camera with two lenses. Several devices asking for the same picture at once share it, so your cameras aren't asked again. The [API page](https://kestrel.timmo.dev/api#devices-that-only-see-pictures) has the details.

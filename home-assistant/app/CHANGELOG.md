Alerts show the camera's picture, and on Android a person, vehicle, animal or motion stays live while it's still in view.

## Notifications

- Each camera's alert carries its picture as it alerted: a frame from the camera's live stream, kept for a day behind the same sign-in as the rest of Kestrel. The alert arrives straight away and the picture follows a moment later, without another sound. Browsers that show notification pictures, such as Chrome on Android, show it too. The API serves it at `GET /api/alerts/pictures/<id>`, named in the alert's `image`.
- A person, vehicle, animal or motion alert stays live while anything that set it off is still in view. Once the last one has gone, a quiet alert takes its place saying how long it lasted, such as "In Drive, ended after 1 min 23 s". One that's still going after 5 minutes ends the same way, saying so.
- Test alert sends the picture too, and for those four kinds stays live for 20 seconds, then ends, so you can try both from Settings.

## Android app

- A live alert is a Live Update on Android 16, with a timer from when it started and the kind in the status bar, and an ongoing notification on older Android. It shows the picture small while it's live and large once it ends.

Kestrel has an Android app. It opens your server's own pages, so it has everything the web app has, and its alerts arrive and play Kestrel's sounds even while the app is closed.

## Android app

- New Android app, for Android 14 and later, built on Groundwork's Android shell. On first start it asks for your server's address, or scans a pairing code from Settings, Devices on another device.
- Anything in front of your server that signs you in, such as a reverse proxy's login page, works in the app as it does in a browser, and your password manager can fill it.
- Notify me in Settings, Notifications gets the phone alerts. Each kind of alert has its own channel in the phone's notification settings, with Kestrel's sound for that kind. The kinds you pick under Sounds play it, and the rest come with the phone's usual sound.
- Tapping an alert opens its camera on Live, and its Recording button opens Recordings from 5 seconds before the event.
- Settings has Kestrel's address, with Change to point the app somewhere else.
- The app sends its push subscription again each time it opens, in case Android changed it while the app was closed.
- Each release attaches the APK and, once signing is set up, adds it to the F-Droid repository at https://android.timmo.dev/repo. See [the Android app](https://kestrel.timmo.dev/running#android-app) in the docs.

## Alerts

- Each push now says whether the device it goes to plays its kind's sound, so an app can play it with the app closed. See [Alerts and push](https://kestrel.timmo.dev/api#alerts-and-push).

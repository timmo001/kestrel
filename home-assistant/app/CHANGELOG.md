The Android app gets passkeys, the web app's shortcuts and an icon in F-Droid.

## Android app

- Passkeys work in the app. When a login page in front of your server offers one, such as Authelia's, the phone's passkey providers, password managers included, can answer it. The site that signs you in has to list the app in its `/.well-known/assetlinks.json` first; [the Android app](https://kestrel.timmo.dev/running#android-app) in the docs has the file to serve. The same file lets password managers match your saved login to the app.
- A long press on the app's icon opens Recordings, Events or Sources, the same shortcuts the installed web app has, once the app has opened your server.
- The F-Droid listing shows Kestrel's icon. F-Droid can't read the app's own adaptive icon, so the build now renders the logo for it.

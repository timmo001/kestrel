A fix for the Android app's Notifications panel.

## Fixes

- In the Android app, Settings, Notifications offered Notify me again after the app was reopened, even though alerts were still coming to the phone. The app sends its subscription to the server again each time it opens, and it briefly forgot it was subscribed while it did. It now keeps showing Stop notifying throughout.

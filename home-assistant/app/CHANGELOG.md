Alerts now play a sound that fits what happened, in the desktop app and in the web app while it's open.

## Alert sounds

- Each kind of alert has its own sound: a doorbell for a person, three knocks for a parcel, two soft horn beeps for a vehicle, bird chirps for an animal, rustling leaves for motion, a sonar ping for PIR, and a machine winding down for a problem with the server. They're made by Kestrel itself rather than recorded, and all play at the same loudness.
- Notifications in Settings has a new Sounds group for each device: a box for each kind's sound and a button to hear it. Out of the box only People and Parcels play a sound.
- The desktop app plays the sound as it shows an alert, even with its window closed to the tray.
- In a browser that gets pushed alerts, the open Kestrel page plays the sound. Browsers only allow sound once you've clicked or typed in the page, and the phone or computer still makes its own notification sound too.
- The alerts API keeps each device's picks in `sounds`, and each alert on `/api/alerts/live` says in `sound` whether the device plays it.

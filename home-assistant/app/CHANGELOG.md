Browser alerts now show at once and get their picture afterwards, and tapping one opens its page even while another is loading.

### Highlights

- **Fixed:** Browser alerts no longer wait for their picture
- **Fixed:** Tapping an alert opens its page while another loads
- **Fixed:** Pages you've left no longer hold a connection to Kestrel

### Alerts in a browser

A browser holds a notification back until its picture has loaded, for up to 90 seconds. When the picture was slow, or several Kestrel pages were open, a doorbell or person alert could come that late.

The alert now shows straight away, and its picture is added without a second sound if it loads within 10 seconds. If the picture doesn't load in time, the alert stays without one. That can still happen with six or more Kestrel pages open over plain HTTP, as the browser has no connection left to fetch it with.

An alert that has expired isn't shown again when its picture arrives.

Alerts in the Android app haven't changed, as it already showed them first.

### Tapping an alert

A tap while the browser was already loading another page did nothing. It now opens the alert's page. An app window in the background comes forward too.

### Other changes

- **Web app**: a page closes its stream of events as you leave it. If you go back to it, it opens the stream again and reads the events it missed. Groundwork is updated to 0.115.3.

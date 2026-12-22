Vehicle alerts no longer stop for good once a car has sat in front of a camera for a while.

### Highlights

- **Fixed:** Vehicle alerts no longer stop after a car parks

### Vehicle alerts stopping

Kestrel remembers places where something sat still, such as a parked car, so it doesn't alert on it again every time the picture changes. Those places only ever grew, and once one covered most of the picture, every vehicle arriving or leaving inside it counted as parked, so that camera stopped sending vehicle alerts at all.

A place is now forgotten 12 hours after anything was last seen sitting in it, and nothing larger than 40% of the picture is remembered as a place. Cameras that see a road may alert on passing traffic again where no zone limits their vehicle alerts.

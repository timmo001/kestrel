"""Constants for the Kestrel integration."""

from datetime import timedelta
import logging

DOMAIN = "kestrel"
LOGGER = logging.getLogger(__package__)

CONF_DEVICE = "device"
"""The id of the device Home Assistant paired as, which its RTSP login names."""

CONF_CODE = "code"

PAIRED_NAME = "Home Assistant"
"""What Home Assistant is called in Kestrel's Devices."""

MIN_SERVER_VERSION = "0.7.0"
"""The oldest server with what the integration uses: the Home Assistant device and RTSP."""

SCAN_INTERVAL = timedelta(seconds=30)
CONTROLS_INTERVAL = timedelta(minutes=5)
ACTIVITY_INTERVAL = timedelta(seconds=60)

EVENTS_RETRY = (1, 2, 5, 10, 30)
"""Seconds to wait before following live events again after they drop, longer each time."""

MANUFACTURER = "Kestrel"

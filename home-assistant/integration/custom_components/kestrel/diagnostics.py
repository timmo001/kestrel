"""Diagnostics for a Kestrel server, without its address or token.

A source's error and an attention item's message are the server's own words,
such as a connection refused at the recorder's address, so they're left out too.
"""

from dataclasses import asdict
from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.const import CONF_TOKEN, CONF_URL
from homeassistant.core import HomeAssistant

from . import KestrelConfigEntry
from .const import CONF_DEVICE

TO_REDACT = {CONF_TOKEN, CONF_URL, CONF_DEVICE}
REPORTS_TO_REDACT = {"error", "message"}


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, entry: KestrelConfigEntry
) -> dict[str, Any]:
    """Return what the integration last read from the server."""
    data = entry.runtime_data
    state = data.coordinator.data
    return {
        "entry": async_redact_data(dict(entry.data), TO_REDACT),
        "server": {
            "version": state.server.version,
            "rtsp": state.server.rtsp is not None,
        },
        "sources": [
            async_redact_data(asdict(source), REPORTS_TO_REDACT)
            for source in state.sources.values()
        ],
        "cameras": [asdict(camera) for camera in state.cameras.values()],
        "attention": [
            async_redact_data(asdict(each), REPORTS_TO_REDACT)
            for each in state.attention
        ],
        "detections": {
            camera: sorted(kinds) for camera, kinds in data.detections.kinds.items()
        },
    }

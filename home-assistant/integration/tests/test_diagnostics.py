"""Tests for the Kestrel diagnostics."""

import asyncio
from dataclasses import replace
from unittest.mock import MagicMock

from homeassistant.core import HomeAssistant
from kestrelconnector import CameraEvent
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.kestrel.diagnostics import async_get_config_entry_diagnostics

from .conftest import PERSON, SERVER, SOURCE, settle, setup_integration


async def test_diagnostics(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    kestrel: MagicMock,
    live_events: asyncio.Queue[CameraEvent | Exception],
) -> None:
    """Diagnostics say what was read from the server, without its address or token."""
    kestrel.sources.return_value = [
        replace(SOURCE, error="connect ECONNREFUSED 192.0.2.10:9000")
    ]
    await setup_integration(hass, config_entry)
    live_events.put_nowait(PERSON)
    await settle(hass)

    data = await async_get_config_entry_diagnostics(hass, config_entry)
    assert data["entry"] == {
        "url": "**REDACTED**",
        "token": "**REDACTED**",
        "device": "**REDACTED**",
    }
    assert data["server"] == {"version": SERVER.version, "rtsp": True}
    assert [camera["id"] for camera in data["cameras"]] == ["hub/1", "hub/2"]
    # The server's own words can name the recorder's address
    assert [source["error"] for source in data["sources"]] == ["**REDACTED**"]
    assert data["detections"] == {"hub/1": ["person"]}

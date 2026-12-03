"""Tests for the Kestrel diagnostics."""

import asyncio

from homeassistant.core import HomeAssistant
from kestrelconnector import CameraEvent
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.kestrel.diagnostics import async_get_config_entry_diagnostics

from .conftest import PERSON, SERVER, settle, setup_integration


@pytest.mark.usefixtures("kestrel")
async def test_diagnostics(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    live_events: asyncio.Queue[CameraEvent | Exception],
) -> None:
    """Diagnostics say what was read from the server, without its address or token."""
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
    assert data["detections"] == {"hub/1": ["person"]}

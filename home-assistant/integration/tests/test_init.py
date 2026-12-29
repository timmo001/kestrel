"""Tests for setting up a Kestrel server: what stops it, and the devices it makes."""

from dataclasses import replace
from unittest.mock import MagicMock

from homeassistant.config_entries import SOURCE_REAUTH, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr, issue_registry as ir
from kestrelconnector import AuthenticationError, KestrelConnectionError
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.kestrel import async_remove_config_entry_device
from custom_components.kestrel.const import DOMAIN

from .conftest import CAMERA, SERVER, SOURCE, setup_integration

pytestmark = pytest.mark.usefixtures("kestrel")


async def test_setup_and_unload(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    """A reachable server sets up, and unloads."""
    await setup_integration(hass, config_entry)
    assert config_entry.state is ConfigEntryState.LOADED

    await hass.config_entries.async_unload(config_entry.entry_id)
    await hass.async_block_till_done()
    assert config_entry.state is ConfigEntryState.NOT_LOADED


async def test_unreachable_server_retries(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """A server that can't be reached is tried again later."""
    kestrel.server.side_effect = KestrelConnectionError("refused")
    await setup_integration(hass, config_entry)
    assert config_entry.state is ConfigEntryState.SETUP_RETRY


async def test_too_old_server_raises_an_issue(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    kestrel: MagicMock,
    issue_registry: ir.IssueRegistry,
) -> None:
    """A server older than the integration needs waits, with a repair saying to update it."""
    kestrel.server.return_value = replace(SERVER, version="0.6.9")
    await setup_integration(hass, config_entry)
    assert config_entry.state is ConfigEntryState.SETUP_RETRY
    assert issue_registry.async_get_issue(
        DOMAIN, f"server_too_old_{config_entry.entry_id}"
    )

    # Removing the server takes its repair with it
    await hass.config_entries.async_remove(config_entry.entry_id)
    await hass.async_block_till_done()
    assert not issue_registry.async_get_issue(
        DOMAIN, f"server_too_old_{config_entry.entry_id}"
    )


async def test_lost_sign_in_starts_reauth(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """A server that no longer takes the token asks to pair again."""
    kestrel.sources.side_effect = AuthenticationError("unpaired")
    await setup_integration(hass, config_entry)
    assert config_entry.state is ConfigEntryState.SETUP_ERROR
    flows = hass.config_entries.flow.async_progress_by_handler(DOMAIN)
    assert [flow["context"]["source"] for flow in flows] == [SOURCE_REAUTH]


async def test_devices(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    device_registry: dr.DeviceRegistry,
) -> None:
    """The server, the source under it with its model and firmware, and the camera under the source."""
    await setup_integration(hass, config_entry)

    def device(key: str) -> dr.DeviceEntry:
        found = device_registry.async_get_device_by_identifier(
            (DOMAIN, key), config_entry.entry_id
        )
        assert found is not None
        return found

    server = device(SERVER.id)
    source = device(f"{SERVER.id}_hub")
    camera = device(f"{SERVER.id}_hub/1")
    assert server.sw_version == SERVER.version
    assert (source.model, source.sw_version, source.hw_version) == (
        "Home Hub",
        "v3.3",
        "H1",
    )
    assert source.via_device_id == server.id
    assert camera.via_device_id == source.id
    assert server.manufacturer == "Kestrel"
    assert source.manufacturer is None
    assert camera.manufacturer is None


async def test_devices_from_earlier_versions_lose_kestrel_as_maker(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    device_registry: dr.DeviceRegistry,
) -> None:
    """Sources and cameras that earlier versions said Kestrel made, with a source's kind as its model, lose both."""
    config_entry.add_to_hass(hass)
    for key in ("hub", "hub/1"):
        device_registry.async_get_or_create(
            config_entry_id=config_entry.entry_id,
            identifiers={(DOMAIN, f"{SERVER.id}_{key}")},
            manufacturer="Kestrel",
            model="reolink",
        )
    await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()

    source = device_registry.async_get_device_by_identifier(
        (DOMAIN, f"{SERVER.id}_hub"), config_entry.entry_id
    )
    camera = device_registry.async_get_device_by_identifier(
        (DOMAIN, f"{SERVER.id}_hub/1"), config_entry.entry_id
    )
    assert source is not None
    assert camera is not None
    assert (source.manufacturer, source.model) == (None, "Home Hub")
    assert camera.manufacturer is None


async def test_parts_that_fail_dont_stop_setup(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """Details, clip uploads, controls and activity that can't be read are left out, and setup goes on."""
    for method in (
        "details",
        "uploads",
        "light",
        "camera_status",
        "ptz",
        "picture",
        "jobs",
    ):
        getattr(kestrel, method).side_effect = KestrelConnectionError("down")
    await setup_integration(hass, config_entry)
    assert config_entry.state is ConfigEntryState.LOADED
    data = config_entry.runtime_data
    assert data.coordinator.data.details == {}
    assert data.coordinator.data.uploads == {}
    assert data.coordinator.data.lights == {}
    assert data.coordinator.data.statuses == {}
    assert data.controls.data.ptz == {}
    assert not data.activity.last_update_success


async def test_disconnected_source_isnt_asked(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """A source that's down isn't asked for its details."""
    kestrel.sources.return_value = [replace(SOURCE, connected=False)]
    await setup_integration(hass, config_entry)
    kestrel.details.assert_not_awaited()


async def test_lost_sign_in_on_controls_starts_reauth(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """A server that stops taking the token while the controls are read asks to pair again."""
    kestrel.ptz.side_effect = AuthenticationError("unpaired")
    await setup_integration(hass, config_entry)
    assert config_entry.state is ConfigEntryState.SETUP_ERROR


async def test_removed_camera(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    kestrel: MagicMock,
    device_registry: dr.DeviceRegistry,
) -> None:
    """A camera the source no longer lists loses its device; one on a source that's down keeps it."""
    await setup_integration(hass, config_entry)
    coordinator = config_entry.runtime_data.coordinator
    key = f"{SERVER.id}_hub/2"

    def mover() -> dr.DeviceEntry | None:
        return device_registry.async_get_device_by_identifier(
            (DOMAIN, key), config_entry.entry_id
        )

    kestrel.cameras.return_value = [CAMERA]
    kestrel.sources.return_value = [replace(SOURCE, connected=False)]
    await coordinator.async_refresh()
    await hass.async_block_till_done()
    assert mover() is not None

    kestrel.sources.return_value = [SOURCE]
    await coordinator.async_refresh()
    await hass.async_block_till_done()
    assert mover() is None


async def test_remove_device(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    device_registry: dr.DeviceRegistry,
) -> None:
    """Only a device Kestrel no longer has can be removed."""
    await setup_integration(hass, config_entry)

    def device(key: str) -> dr.DeviceEntry:
        return device_registry.async_get_or_create(
            config_entry_id=config_entry.entry_id, identifiers={(DOMAIN, key)}
        )

    for key, removable in (
        (SERVER.id, False),
        (f"{SERVER.id}_hub", False),
        (f"{SERVER.id}_hub/1", False),
        (f"{SERVER.id}_hub/9", True),
    ):
        assert (
            await async_remove_config_entry_device(hass, config_entry, device(key))
            is removable
        )

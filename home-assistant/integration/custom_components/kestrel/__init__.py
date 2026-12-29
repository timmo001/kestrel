"""The Kestrel integration: cameras, detections, controls and recordings from a Kestrel server."""

from dataclasses import dataclass

from awesomeversion import AwesomeVersion
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_TOKEN, CONF_URL, Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ConfigEntryAuthFailed, ConfigEntryNotReady
from homeassistant.helpers import (
    config_validation as cv,
    device_registry as dr,
    issue_registry as ir,
)
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.typing import ConfigType
from kestrelconnector import KestrelClient, KestrelError

from .const import CONF_DEVICE, DOMAIN, MANUFACTURER, MIN_SERVER_VERSION
from .coordinator import (
    KestrelActivityCoordinator,
    KestrelControlsCoordinator,
    KestrelCoordinator,
)
from .detections import Detections, follow
from .entity import source_facts
from .services import async_setup_services
from .views import KestrelVideoView

PLATFORMS = (
    Platform.BINARY_SENSOR,
    Platform.BUTTON,
    Platform.CAMERA,
    Platform.EVENT,
    Platform.LIGHT,
    Platform.NUMBER,
    Platform.SELECT,
    Platform.SENSOR,
    Platform.SWITCH,
)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


@dataclass(slots=True)
class KestrelData:
    """The client, the coordinators and the live detections."""

    client: KestrelClient
    device: str
    coordinator: KestrelCoordinator
    controls: KestrelControlsCoordinator
    activity: KestrelActivityCoordinator
    detections: Detections


type KestrelConfigEntry = ConfigEntry[KestrelData]


def new_enough(version: str) -> bool:
    """Whether a server's version has what the integration uses. A development server, 0.0.0, counts."""
    found = AwesomeVersion(version)
    return found == "0.0.0" or found >= MIN_SERVER_VERSION


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Serve recordings and register the services, once for every entry."""
    hass.http.register_view(KestrelVideoView(hass))
    async_setup_services(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: KestrelConfigEntry) -> bool:
    """Set up a Kestrel server."""
    client = KestrelClient(
        entry.data[CONF_URL], async_get_clientsession(hass), entry.data[CONF_TOKEN]
    )

    try:
        server = await client.server()
    except KestrelError as error:
        raise ConfigEntryNotReady(
            translation_domain=DOMAIN,
            translation_key="cannot_connect",
            translation_placeholders={"error": str(error)},
        ) from error

    issue = f"server_too_old_{entry.entry_id}"
    if not new_enough(server.version):
        ir.async_create_issue(
            hass,
            DOMAIN,
            issue,
            is_fixable=False,
            severity=ir.IssueSeverity.ERROR,
            translation_key="server_too_old",
            translation_placeholders={
                "name": server.name,
                "version": server.version,
                "needed": MIN_SERVER_VERSION,
            },
        )
        raise ConfigEntryNotReady(
            translation_domain=DOMAIN,
            translation_key="server_too_old",
            translation_placeholders={
                "name": server.name,
                "version": server.version,
                "needed": MIN_SERVER_VERSION,
            },
        )
    ir.async_delete_issue(hass, DOMAIN, issue)

    coordinator = KestrelCoordinator(hass, entry, client)
    await coordinator.async_config_entry_first_refresh()

    controls = KestrelControlsCoordinator(hass, entry, client, coordinator)
    activity = KestrelActivityCoordinator(hass, entry, client)
    detections = Detections(hass, entry.entry_id)
    await detections.async_load()

    # The rest come in as they can, so a camera slow to answer holds nothing up
    try:
        await controls.async_config_entry_first_refresh()
        await activity.async_config_entry_first_refresh()
    except ConfigEntryAuthFailed:
        raise
    except ConfigEntryNotReady:
        pass

    entry.runtime_data = KestrelData(
        client=client,
        device=entry.data[CONF_DEVICE],
        coordinator=coordinator,
        controls=controls,
        activity=activity,
        detections=detections,
    )

    dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={(DOMAIN, server.id)},
        manufacturer=MANUFACTURER,
        name=server.name,
        sw_version=server.version,
        configuration_url=entry.data[CONF_URL],
    )

    @callback
    def refresh_motion() -> None:
        """Take each camera's motion from the details, in case events were missed while away."""
        for details in coordinator.data.details.values():
            for camera in details.cameras:
                if camera.motion is not None:
                    detections.set_motion(camera.camera, camera.motion)

    @callback
    def connected() -> None:
        hass.async_create_task(coordinator.async_request_refresh())

    @callback
    def tidy_devices() -> None:
        _remove_stale(hass, entry)
        _link_devices(hass, entry)

    entry.async_on_unload(coordinator.async_add_listener(refresh_motion))
    entry.async_on_unload(coordinator.async_add_listener(tidy_devices))
    entry.async_create_background_task(
        hass,
        follow(client, detections, connected, lambda: entry.async_start_reauth(hass)),
        f"{DOMAIN} live events",
    )

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    _link_devices(hass, entry)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: KestrelConfigEntry) -> bool:
    """Unload a Kestrel server."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: KestrelConfigEntry) -> None:
    """Remove a Kestrel server's repair, which only setting it up clears otherwise."""
    ir.async_delete_issue(hass, DOMAIN, f"server_too_old_{entry.entry_id}")


@callback
def _remove_stale(hass: HomeAssistant, entry: KestrelConfigEntry) -> None:
    """Remove the devices of sources and cameras removed in Kestrel.

    A source that isn't connected leaves its cameras out of the list, so only
    a connected source's missing cameras are removed.
    """
    state = entry.runtime_data.coordinator.data
    server = state.server.id
    keep = {server}
    for source in state.sources.values():
        keep.add(f"{server}_{source.id}")
    for camera in state.cameras.values():
        keep.add(f"{server}_{camera.id}")

    registry = dr.async_get(hass)
    for device in dr.async_entries_for_config_entry(registry, entry.entry_id):
        keys = [key for domain, key in device.identifiers if domain == DOMAIN]
        if not keys or keep.intersection(keys):
            continue
        own = keys[0].removeprefix(f"{server}_")
        source_id, _, camera_id = own.partition("/")
        # A camera is only gone once its source is connected and doesn't list it
        if camera_id and not (
            source_id in state.sources and state.sources[source_id].connected
        ):
            continue
        registry.async_update_device(device.id, remove_config_entry_id=entry.entry_id)


@callback
def _link_devices(hass: HomeAssistant, entry: KestrelConfigEntry) -> None:
    """Put each source's device under the server's, and each camera's under its source's.

    By registry id, which every supported Home Assistant takes, rather than
    `via_device` in the device info, which newer ones are phasing out. It also
    keeps the server's version, and each source's model, firmware and
    hardware, up to date.
    """
    coordinator = entry.runtime_data.coordinator
    state = coordinator.data
    server = state.server.id
    registry = dr.async_get(hass)
    devices = {
        key: device
        for device in dr.async_entries_for_config_entry(registry, entry.entry_id)
        for domain, key in device.identifiers
        if domain == DOMAIN
    }

    def device_of(key: str) -> dr.DeviceEntry | None:
        return devices.get(key)

    links = [(f"{server}_{source}", server) for source in state.sources]
    links += [
        (f"{server}_{camera.id}", f"{server}_{camera.source}")
        for camera in state.cameras.values()
    ]
    for child_key, parent_key in links:
        child = device_of(child_key)
        parent = device_of(parent_key)
        if (
            child is not None
            and parent is not None
            and child.via_device_id != parent.id
        ):
            registry.async_update_device(child.id, via_device_id=parent.id)

    if (device := device_of(server)) is not None:
        registry.async_update_device(device.id, sw_version=state.server.version)
    # Earlier versions named Kestrel as the maker of every source and camera
    for source in state.sources.values():
        if (device := device_of(f"{server}_{source.id}")) is not None:
            registry.async_update_device(
                device.id, manufacturer=None, **source_facts(coordinator, source)
            )
    for camera in state.cameras.values():
        if (device := device_of(f"{server}_{camera.id}")) is not None:
            registry.async_update_device(device.id, manufacturer=None)


async def async_remove_config_entry_device(
    hass: HomeAssistant, entry: KestrelConfigEntry, device: dr.DeviceEntry
) -> bool:
    """Let a device be removed once Kestrel no longer has it."""
    state = entry.runtime_data.coordinator.data
    server = state.server.id
    for domain, key in device.identifiers:
        if domain != DOMAIN:
            continue
        if key == server:
            return False
        own = key.removeprefix(f"{server}_")
        if own in state.sources or own in state.cameras:
            return False
    return True

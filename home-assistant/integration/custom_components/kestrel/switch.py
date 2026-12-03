"""Turning a camera on or off, a moving camera's tracking, and a source's clip uploads."""

from typing import Any, override

from homeassistant.components.switch import SwitchEntity
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from kestrelconnector import Camera, KestrelError, SourceInfo

from . import KestrelConfigEntry
from .const import DOMAIN
from .controls import ControlEntity
from .coordinator import KestrelControlsCoordinator, KestrelCoordinator
from .entity import (
    KestrelCameraEntity,
    KestrelSourceEntity,
    add_per_camera,
    add_per_source,
)

PARALLEL_UPDATES = 1


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KestrelConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the switches."""
    data = entry.runtime_data
    main = data.coordinator

    def per_camera(camera: Camera) -> list[SwitchEntity]:
        switches: list[SwitchEntity] = [EnabledSwitch(main, camera)]
        if camera.ptz is not None and camera.ptz.tracking:
            switches.append(TrackingSwitch(data.controls, main, camera))
        return switches

    def per_source(source: SourceInfo) -> list[SwitchEntity]:
        return [UploadsSwitch(main, source)] if source.uploads else []

    entry.async_on_unload(add_per_camera(main, async_add_entities, per_camera))
    entry.async_on_unload(add_per_source(main, async_add_entities, per_source))


def _failed(error: KestrelError) -> HomeAssistantError:
    return HomeAssistantError(
        translation_domain=DOMAIN,
        translation_key="command_failed",
        translation_placeholders={"error": str(error)},
    )


class EnabledSwitch(KestrelCameraEntity[KestrelCoordinator], SwitchEntity):
    """Whether a camera is on in Kestrel. One that's off has no live video and isn't recorded."""

    _attr_entity_category = EntityCategory.CONFIG
    _attr_translation_key = "enabled"

    def __init__(self, coordinator: KestrelCoordinator, camera: Camera) -> None:
        """Follow whether a camera is on."""
        super().__init__(coordinator, coordinator, camera, "enabled")

    @property
    @override
    def is_on(self) -> bool | None:
        """Whether the camera is on."""
        camera = self.camera
        return None if camera is None else camera.enabled

    async def _set(self, enabled: bool) -> None:
        try:
            await self.coordinator.client.set_enabled(self.camera_id, enabled)
        except KestrelError as error:
            raise _failed(error) from error
        await self.coordinator.async_request_refresh()

    @override
    async def async_turn_on(self, **kwargs: Any) -> None:
        """Turn the camera on."""
        await self._set(True)

    @override
    async def async_turn_off(self, **kwargs: Any) -> None:
        """Turn the camera off."""
        await self._set(False)


class TrackingSwitch(ControlEntity, SwitchEntity):
    """Whether a moving camera follows what it sees."""

    _attr_translation_key = "tracking"

    def __init__(
        self,
        coordinator: KestrelControlsCoordinator,
        main: KestrelCoordinator,
        camera: Camera,
    ) -> None:
        """Follow a camera's tracking."""
        super().__init__(coordinator, main, camera, "tracking")

    @property
    @override
    def is_on(self) -> bool | None:
        """Whether it's tracking."""
        ptz = (
            self.coordinator.data.ptz.get(self.camera_id)
            if self.coordinator.data
            else None
        )
        return None if ptz is None else ptz.tracking

    @override
    async def async_turn_on(self, **kwargs: Any) -> None:
        """Start tracking."""
        await self.send(
            self.coordinator.client.steer(self.camera_id, {"_tag": "Track", "on": True})
        )

    @override
    async def async_turn_off(self, **kwargs: Any) -> None:
        """Stop tracking."""
        await self.send(
            self.coordinator.client.steer(
                self.camera_id, {"_tag": "Track", "on": False}
            )
        )


class UploadsSwitch(KestrelSourceEntity[KestrelCoordinator], SwitchEntity):
    """Whether a source's cameras send their clips to Kestrel."""

    _attr_entity_category = EntityCategory.CONFIG
    _attr_translation_key = "uploads"

    def __init__(self, coordinator: KestrelCoordinator, source: SourceInfo) -> None:
        """Follow a source's clip uploads."""
        super().__init__(coordinator, coordinator, source, "uploads")

    @property
    @override
    def is_on(self) -> bool | None:
        """Whether its cameras send their clips now."""
        uploads = self.coordinator.data.uploads.get(self.source_id)
        return None if uploads is None else uploads.on

    @property
    @override
    def extra_state_attributes(self) -> dict[str, str | None]:
        """When the last clip came."""
        uploads = self.coordinator.data.uploads.get(self.source_id)
        return {"last_clip": None if uploads is None else uploads.last}

    async def _set(self, on: bool) -> None:
        try:
            check = await self.coordinator.client.set_uploads(self.source_id, on)
        except KestrelError as error:
            raise _failed(error) from error
        if check.on != on:
            raise HomeAssistantError(
                translation_domain=DOMAIN,
                translation_key="command_failed",
                translation_placeholders={"error": check.message},
            )
        await self.coordinator.async_request_refresh()

    @override
    async def async_turn_on(self, **kwargs: Any) -> None:
        """Point the source's cameras at Kestrel."""
        await self._set(True)

    @override
    async def async_turn_off(self, **kwargs: Any) -> None:
        """Stop the source's cameras sending."""
        await self._set(False)

"""A camera's light, such as the one in a printer."""

from typing import Any, override

from homeassistant.components.light import ColorMode, LightEntity
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from kestrelconnector import Camera, KestrelError

from . import KestrelConfigEntry
from .const import DOMAIN
from .coordinator import KestrelCoordinator
from .entity import KestrelCameraEntity, add_per_camera

PARALLEL_UPDATES = 1


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KestrelConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add a light for each camera with one."""
    main = entry.runtime_data.coordinator

    def per_camera(camera: Camera) -> list[LightEntity]:
        return [CameraLight(main, camera)] if camera.light else []

    entry.async_on_unload(add_per_camera(main, async_add_entities, per_camera))


class CameraLight(KestrelCameraEntity[KestrelCoordinator], LightEntity):
    """A camera's light, which is only on or off."""

    _attr_color_mode = ColorMode.ONOFF
    _attr_translation_key = "light"

    def __init__(self, coordinator: KestrelCoordinator, camera: Camera) -> None:
        """Follow a camera's light."""
        super().__init__(coordinator, coordinator, camera, "light")
        self._attr_supported_color_modes = {ColorMode.ONOFF}

    @property
    @override
    def available(self) -> bool:
        """Whether the light can be reached, which the camera's picture can do without."""
        return super().available and self.camera_id in self.coordinator.data.lights

    @property
    @override
    def is_on(self) -> bool | None:
        """Whether it's on."""
        light = self.coordinator.data.lights.get(self.camera_id)
        return None if light is None else light.on

    async def _set(self, on: bool) -> None:
        try:
            light = await self.coordinator.client.set_light(self.camera_id, on)
        except KestrelError as error:
            raise HomeAssistantError(
                translation_domain=DOMAIN,
                translation_key="command_failed",
                translation_placeholders={"error": str(error)},
            ) from error
        # The server answers once the camera reports it, so there's nothing to ask again
        self.coordinator.data.lights[self.camera_id] = light
        self.async_write_ha_state()

    @override
    async def async_turn_on(self, **kwargs: Any) -> None:
        """Turn it on."""
        await self._set(True)

    @override
    async def async_turn_off(self, **kwargs: Any) -> None:
        """Turn it off."""
        await self._set(False)

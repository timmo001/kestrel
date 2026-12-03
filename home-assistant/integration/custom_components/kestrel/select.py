"""A moving camera's presets, to send it to one."""

from typing import override

from homeassistant.components.select import SelectEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from kestrelconnector import Camera, PtzPreset

from . import KestrelConfigEntry
from .controls import ControlEntity
from .coordinator import KestrelControlsCoordinator, KestrelCoordinator
from .entity import add_per_camera

PARALLEL_UPDATES = 1


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KestrelConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add a preset select for each camera with presets."""
    data = entry.runtime_data

    def build(camera: Camera) -> list[PresetSelect]:
        if camera.ptz is None or not camera.ptz.presets:
            return []
        return [PresetSelect(data.controls, data.coordinator, camera)]

    entry.async_on_unload(add_per_camera(data.coordinator, async_add_entities, build))


class PresetSelect(ControlEntity, SelectEntity):
    """Sends a camera to one of its presets."""

    _attr_translation_key = "preset"

    def __init__(
        self,
        coordinator: KestrelControlsCoordinator,
        main: KestrelCoordinator,
        camera: Camera,
    ) -> None:
        """Follow a camera's presets."""
        super().__init__(coordinator, main, camera, "preset")

    @property
    def _presets(self) -> tuple[PtzPreset, ...]:
        ptz = (
            self.coordinator.data.ptz.get(self.camera_id)
            if self.coordinator.data
            else None
        )
        return () if ptz is None else ptz.presets

    @property
    @override
    def options(self) -> list[str]:
        """Each preset's name."""
        return [preset.name for preset in self._presets]

    @property
    @override
    def current_option(self) -> str | None:
        """None: a camera doesn't say which preset it's at, and it may have moved since."""
        return None

    @override
    async def async_select_option(self, option: str) -> None:
        """Send the camera to the preset."""
        preset = next(each for each in self._presets if each.name == option)
        await self.send(
            self.coordinator.client.steer(
                self.camera_id, {"_tag": "Preset", "id": preset.id}
            )
        )

"""A camera's lens zoom and its picture settings, each as a share of its range."""

from typing import override

from homeassistant.components.number import NumberEntity, NumberMode
from homeassistant.const import PERCENTAGE, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from kestrelconnector import Camera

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
    """Add the zoom and picture settings of each camera that has them."""
    data = entry.runtime_data

    def build(camera: Camera) -> list[NumberEntity]:
        entities: list[NumberEntity] = []
        if camera.ptz is not None and camera.ptz.zoom:
            entities.append(ZoomNumber(data.controls, data.coordinator, camera))
        if camera.picture is not None:
            entities.extend(
                PictureNumber(data.controls, data.coordinator, camera, setting)
                for setting in camera.picture.settings
            )
        return entities

    entry.async_on_unload(add_per_camera(data.coordinator, async_add_entities, build))


class ShareNumber(ControlEntity, NumberEntity):
    """A setting from 0 to 100 %, sent to the camera as a share from 0 to 1."""

    _attr_native_min_value = 0
    _attr_native_max_value = 100
    _attr_native_step = 1
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_mode = NumberMode.SLIDER

    def share(self) -> float | None:
        """Return the setting now, from 0 to 1, or none when it isn't known."""
        raise NotImplementedError

    @property
    @override
    def native_value(self) -> float | None:
        """The setting now, as a percentage."""
        share = self.share()
        return None if share is None else round(share * 100)


class ZoomNumber(ShareNumber):
    """How far a camera's lens is zoomed in, from widest to furthest."""

    _attr_translation_key = "zoom"

    def __init__(
        self,
        coordinator: KestrelControlsCoordinator,
        main: KestrelCoordinator,
        camera: Camera,
    ) -> None:
        """Follow a camera's zoom."""
        super().__init__(coordinator, main, camera, "zoom")

    @override
    def share(self) -> float | None:
        """Return the zoom now."""
        ptz = (
            self.coordinator.data.ptz.get(self.camera_id)
            if self.coordinator.data
            else None
        )
        return None if ptz is None else ptz.zoom

    @override
    async def async_set_native_value(self, value: float) -> None:
        """Zoom the lens."""
        await self.send(
            self.coordinator.client.steer(
                self.camera_id, {"_tag": "Zoom", "level": value / 100}
            )
        )


class PictureNumber(ShareNumber):
    """One of a camera's picture settings, such as its brightness."""

    _attr_entity_category = EntityCategory.CONFIG
    _attr_entity_registry_enabled_default = False

    def __init__(
        self,
        coordinator: KestrelControlsCoordinator,
        main: KestrelCoordinator,
        camera: Camera,
        setting: str,
    ) -> None:
        """Follow one picture setting."""
        super().__init__(coordinator, main, camera, setting)
        self._setting = setting
        self._attr_translation_key = setting

    @override
    def share(self) -> float | None:
        """Return the setting now."""
        picture = (
            self.coordinator.data.picture.get(self.camera_id)
            if self.coordinator.data
            else None
        )
        return None if picture is None else picture.values.get(self._setting)

    @override
    async def async_set_native_value(self, value: float) -> None:
        """Change the setting, leaving the others."""
        await self.send(
            self.coordinator.client.adjust(
                self.camera_id, {"_tag": "Set", self._setting: value / 100}
            )
        )

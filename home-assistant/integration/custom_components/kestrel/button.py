"""Sending a moving camera home or stopping it, and putting a camera's picture back to its defaults."""

from typing import Any, override

from homeassistant.components.button import ButtonEntity
from homeassistant.const import EntityCategory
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
    """Add the buttons of each camera that moves or has picture settings."""
    data = entry.runtime_data

    def build(camera: Camera) -> list[CommandButton]:
        buttons: list[CommandButton] = []
        ptz = camera.ptz
        if ptz is not None and ptz.home:
            buttons.append(
                CommandButton(
                    data.controls, data.coordinator, camera, "home", {"_tag": "Home"}
                )
            )
        if ptz is not None and (ptz.pan or ptz.tilt or ptz.zoom):
            buttons.append(
                CommandButton(
                    data.controls, data.coordinator, camera, "stop", {"_tag": "Stop"}
                )
            )
        if camera.picture is not None and camera.picture.reset:
            buttons.append(
                CommandButton(
                    data.controls,
                    data.coordinator,
                    camera,
                    "reset_picture",
                    {"_tag": "Reset"},
                    picture=True,
                )
            )
        return buttons

    entry.async_on_unload(add_per_camera(data.coordinator, async_add_entities, build))


class CommandButton(ControlEntity, ButtonEntity):
    """Sends one command to a camera."""

    def __init__(
        self,
        coordinator: KestrelControlsCoordinator,
        main: KestrelCoordinator,
        camera: Camera,
        key: str,
        command: dict[str, Any],
        *,
        picture: bool = False,
    ) -> None:
        """Make a button that sends `command`."""
        super().__init__(coordinator, main, camera, key)
        self._command = command
        self._picture = picture
        self._attr_translation_key = key
        if picture:
            self._attr_entity_category = EntityCategory.CONFIG

    @override
    async def async_press(self) -> None:
        """Send the command."""
        client = self.coordinator.client
        if self._picture:
            await self.send(client.adjust(self.camera_id, self._command))
        else:
            await self.send(client.steer(self.camera_id, self._command))

"""What the control entities share: sending a command to a camera, then reading its controls again."""

from collections.abc import Awaitable

from homeassistant.exceptions import HomeAssistantError
from kestrelconnector import Camera, KestrelError

from .const import DOMAIN
from .coordinator import KestrelControlsCoordinator, KestrelCoordinator
from .entity import KestrelCameraEntity


class ControlEntity(KestrelCameraEntity[KestrelControlsCoordinator]):
    """An entity that changes a camera, such as its zoom or a preset."""

    def __init__(
        self,
        coordinator: KestrelControlsCoordinator,
        main: KestrelCoordinator,
        camera: Camera,
        key: str,
    ) -> None:
        """Make a control of `camera`."""
        super().__init__(coordinator, main, camera, key)

    async def send(self, command: Awaitable[object]) -> None:
        """Wait for a command, then read the controls again, raising a translated error if it fails."""
        try:
            await command
        except KestrelError as error:
            raise HomeAssistantError(
                translation_domain=DOMAIN,
                translation_key="command_failed",
                translation_placeholders={"error": str(error)},
            ) from error
        await self.coordinator.async_request_refresh()

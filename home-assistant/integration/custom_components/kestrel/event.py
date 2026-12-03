"""An event entity per camera, fired as each detection starts, for automations."""

from homeassistant.components.event import EventDeviceClass, EventEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from kestrelconnector import DETECTIONS, Camera, CameraEvent

from . import KestrelConfigEntry
from .coordinator import KestrelCoordinator
from .detections import Detections, signal_event
from .entity import KestrelCameraEntity, add_per_camera

PARALLEL_UPDATES = 0


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KestrelConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add an event entity for each camera with events."""
    data = entry.runtime_data
    main = data.coordinator

    def build(camera: Camera) -> list[DetectionEvent]:
        return [DetectionEvent(main, camera, data.detections)] if camera.events else []

    entry.async_on_unload(add_per_camera(main, async_add_entities, build))


class DetectionEvent(KestrelCameraEntity[KestrelCoordinator], EventEntity):
    """What a camera has seen start: motion, PIR, a person, a vehicle or an animal."""

    _attr_device_class = EventDeviceClass.MOTION
    _attr_translation_key = "detection"

    def __init__(
        self, coordinator: KestrelCoordinator, camera: Camera, detections: Detections
    ) -> None:
        """Follow a camera's detections."""
        super().__init__(coordinator, coordinator, camera, "detection")
        self._detections = detections
        self._attr_event_types = [kind.lower() for kind in DETECTIONS]

    @property
    def available(self) -> bool:
        """Whether the camera is there and live events are coming in."""
        return super().available and self._detections.connected

    async def async_added_to_hass(self) -> None:
        """Follow live events."""
        await super().async_added_to_hass()

        @callback
        def happened(event: CameraEvent | None) -> None:
            if event is None:
                self.async_write_ha_state()
                return
            if event.camera != self.camera_id or event.active is False:
                return
            self._trigger_event(
                event.kind.lower(),
                {"time": event.time, "received_at": event.received_at},
            )
            self.async_write_ha_state()

        self.async_on_remove(
            async_dispatcher_connect(
                self.hass,
                signal_event(self.coordinator.config_entry.entry_id),
                happened,
            )
        )

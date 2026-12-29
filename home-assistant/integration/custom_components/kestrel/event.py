"""Event entities for automations: one per camera, fired as each detection starts, as a parcel is left and as a doorbell is pressed, and one per source for its other events, such as video loss or a disk alarm."""

from typing import override

from homeassistant.components.event import EventDeviceClass, EventEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from kestrelconnector import (
    DETECTIONS,
    EVENT_KINDS,
    SIGHTINGS,
    Camera,
    CameraEvent,
    SourceInfo,
)

from . import KestrelConfigEntry
from .coordinator import KestrelCoordinator
from .detections import Detections, signal_event
from .entity import (
    KestrelCameraEntity,
    KestrelEntity,
    KestrelSourceEntity,
    add_per_camera,
    add_per_source,
)

PARALLEL_UPDATES = 0

SEEN = (*DETECTIONS, *SIGHTINGS)
"""The kinds a camera's detection entity fires: what it saw start, and what it saw once."""

ALERTS = [kind for kind in EVENT_KINDS if kind not in SEEN]
"""The kinds a source's alert entity fires: everything else."""


def _event_type(kind: str) -> str:
    """Return an event kind as an event type, such as `video_loss`."""
    return kind.lower().replace(" ", "_")


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KestrelConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add an event entity for each camera with events, and each source with such a camera."""
    data = entry.runtime_data
    main = data.coordinator

    def per_camera(camera: Camera) -> list[EventEntity]:
        return [DetectionEvent(main, camera, data.detections)] if camera.events else []

    def per_source(source: SourceInfo) -> list[EventEntity]:
        cameras = main.data.cameras.values()
        if not any(camera.source == source.id and camera.events for camera in cameras):
            return []
        return [AlertEvent(main, source, data.detections)]

    entry.async_on_unload(add_per_camera(main, async_add_entities, per_camera))
    entry.async_on_unload(add_per_source(main, async_add_entities, per_source))


class _LiveEvent(KestrelEntity[KestrelCoordinator], EventEntity):
    """An event entity fed by live events, unavailable while they're cut off."""

    _detections: Detections

    @property
    @override
    def available(self) -> bool:
        """Whether its camera or source is there and live events are coming in."""
        return super().available and self._detections.connected

    def _matches(self, event: CameraEvent) -> bool:
        raise NotImplementedError

    @override
    async def async_added_to_hass(self) -> None:
        """Follow live events."""
        await super().async_added_to_hass()

        @callback
        def happened(event: CameraEvent | None) -> None:
            if event is None:
                self.async_write_ha_state()
                return
            if event.active is False or not self._matches(event):
                return
            self._trigger_event(
                _event_type(event.kind),
                {
                    "camera": event.camera,
                    "time": event.time,
                    "received_at": event.received_at,
                },
            )
            self.async_write_ha_state()

        self.async_on_remove(
            async_dispatcher_connect(
                self.hass,
                signal_event(self.coordinator.config_entry.entry_id),
                happened,
            )
        )


class DetectionEvent(KestrelCameraEntity[KestrelCoordinator], _LiveEvent):
    """What a camera has seen start, motion, PIR, a person, a vehicle or an animal, a parcel left, or its doorbell pressed."""

    _attr_device_class = EventDeviceClass.MOTION
    _attr_translation_key = "detection"

    def __init__(
        self, coordinator: KestrelCoordinator, camera: Camera, detections: Detections
    ) -> None:
        """Follow a camera's detections."""
        super().__init__(coordinator, coordinator, camera, "detection")
        self._detections = detections
        self._attr_event_types = [_event_type(kind) for kind in SEEN]

    @override
    def _matches(self, event: CameraEvent) -> bool:
        return event.camera == self.camera_id and event.kind in SEEN


class AlertEvent(KestrelSourceEntity[KestrelCoordinator], _LiveEvent):
    """A source's other events as they start: video loss, an alarm input, disk and recording reports."""

    _attr_translation_key = "alert"

    def __init__(
        self,
        coordinator: KestrelCoordinator,
        source: SourceInfo,
        detections: Detections,
    ) -> None:
        """Follow a source's other events."""
        super().__init__(coordinator, coordinator, source, "alert")
        self._detections = detections
        self._attr_event_types = [_event_type(kind) for kind in ALERTS]

    @override
    def _matches(self, event: CameraEvent) -> bool:
        return event.source == self.source_id and event.kind in ALERTS

"""Detections on each camera, live, and whether cameras, sources and the server are all right."""

from typing import override

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
)
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from kestrelconnector import Camera, CameraEvent, SourceInfo

from . import KestrelConfigEntry
from .coordinator import KestrelCoordinator
from .detections import Detections, signal_event, signal_new_kind
from .entity import (
    KestrelCameraEntity,
    KestrelServerEntity,
    KestrelSourceEntity,
    add_per_camera,
    add_per_source,
)

PARALLEL_UPDATES = 0

DEVICE_CLASSES = {
    "motion": BinarySensorDeviceClass.MOTION,
    "PIR": BinarySensorDeviceClass.MOTION,
    "person": BinarySensorDeviceClass.OCCUPANCY,
    "vehicle": BinarySensorDeviceClass.OCCUPANCY,
    "animal": BinarySensorDeviceClass.OCCUPANCY,
    "alarm input": BinarySensorDeviceClass.SAFETY,
}

TRANSLATION_KEYS = {
    "motion": "motion",
    "PIR": "pir",
    "person": "person",
    "vehicle": "vehicle",
    "animal": "animal",
    "alarm input": "alarm_input",
}


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KestrelConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the detection and diagnostic sensors."""
    data = entry.runtime_data
    main = data.coordinator
    detections = data.detections

    def per_camera(camera: Camera) -> list[BinarySensorEntity]:
        entities: list[BinarySensorEntity] = []
        if camera.events:
            entities.extend(
                DetectionSensor(main, camera, detections, kind)
                for kind in detections.kinds_of(camera.id)
            )
        if camera.signal is not None:
            entities.append(SignalSensor(main, camera))
        return entities

    def per_source(source: SourceInfo) -> list[BinarySensorEntity]:
        return [ConnectedSensor(main, source)]

    @callback
    def new_kind(camera_id: str, kind: str) -> None:
        if (camera := main.data.cameras.get(camera_id)) is not None:
            async_add_entities([DetectionSensor(main, camera, detections, kind)])

    async_add_entities([ProblemSensor(main)])
    entry.async_on_unload(add_per_camera(main, async_add_entities, per_camera))
    entry.async_on_unload(add_per_source(main, async_add_entities, per_source))
    entry.async_on_unload(
        async_dispatcher_connect(hass, signal_new_kind(entry.entry_id), new_kind)
    )


class DetectionSensor(KestrelCameraEntity[KestrelCoordinator], BinarySensorEntity):
    """Whether a camera sees something of one kind now, such as motion or a person, or its alarm input is on."""

    def __init__(
        self,
        coordinator: KestrelCoordinator,
        camera: Camera,
        detections: Detections,
        kind: str,
    ) -> None:
        """Follow one kind of detection on one camera."""
        super().__init__(coordinator, coordinator, camera, TRANSLATION_KEYS[kind])
        self._detections = detections
        self._kind = kind
        self._attr_device_class = DEVICE_CLASSES[kind]
        self._attr_translation_key = TRANSLATION_KEYS[kind]

    @property
    @override
    def available(self) -> bool:
        """Whether the camera is there and live events are coming in."""
        return super().available and self._detections.connected

    @property
    @override
    def is_on(self) -> bool | None:
        """Whether the camera sees it now, or none until it says."""
        return self._detections.active.get((self.camera_id, self._kind))

    @override
    async def async_added_to_hass(self) -> None:
        """Follow live events."""
        await super().async_added_to_hass()

        @callback
        def changed(event: CameraEvent | None) -> None:
            if event is None or (
                event.camera == self.camera_id and event.kind == self._kind
            ):
                self.async_write_ha_state()

        self.async_on_remove(
            async_dispatcher_connect(
                self.hass, signal_event(self.coordinator.config_entry.entry_id), changed
            )
        )


class SignalSensor(KestrelCameraEntity[KestrelCoordinator], BinarySensorEntity):
    """Whether a camera has a picture now."""

    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_translation_key = "signal"

    def __init__(self, coordinator: KestrelCoordinator, camera: Camera) -> None:
        """Follow a camera's signal."""
        super().__init__(coordinator, coordinator, camera, "signal")

    @property
    @override
    def is_on(self) -> bool | None:
        """Whether it has a picture, or none when its source can't tell."""
        camera = self.camera
        return None if camera is None else camera.signal


class ConnectedSensor(KestrelSourceEntity[KestrelCoordinator], BinarySensorEntity):
    """Whether the server is connected to a source."""

    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_translation_key = "connected"

    def __init__(self, coordinator: KestrelCoordinator, source: SourceInfo) -> None:
        """Follow a source's connection."""
        super().__init__(coordinator, coordinator, source, "connected")

    @property
    @override
    def is_on(self) -> bool | None:
        """Whether it's connected."""
        source = self.source
        return None if source is None else source.connected

    @property
    @override
    def extra_state_attributes(self) -> dict[str, str | None]:
        """Why it isn't connected, when it isn't."""
        source = self.source
        return {"error": None if source is None else source.error}


class ProblemSensor(KestrelServerEntity[KestrelCoordinator], BinarySensorEntity):
    """Whether something needs you, such as a source that can't be reached or a bad disk."""

    _attr_device_class = BinarySensorDeviceClass.PROBLEM
    _attr_translation_key = "attention"

    def __init__(self, coordinator: KestrelCoordinator) -> None:
        """Follow what needs you."""
        super().__init__(coordinator, coordinator, "attention")

    @property
    @override
    def is_on(self) -> bool:
        """Whether there's an alert."""
        return any(each.level == "alert" for each in self.coordinator.data.attention)

    @property
    @override
    def extra_state_attributes(self) -> dict[str, list[str]]:
        """What needs you, alerts and passive notes apart."""
        attention = self.coordinator.data.attention
        return {
            "alerts": [each.message for each in attention if each.level == "alert"],
            "notes": [each.message for each in attention if each.level == "passive"],
        }

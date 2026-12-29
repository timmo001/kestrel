"""Each source's storage, what a camera is busy with, and what the server does by itself and how much of the machine it uses."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import override

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.const import (
    PERCENTAGE,
    EntityCategory,
    UnitOfInformation,
    UnitOfTime,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from kestrelconnector import Camera, Job, SourceInfo, Usage

from . import KestrelConfigEntry
from .coordinator import KestrelActivityCoordinator, KestrelCoordinator
from .entity import (
    KestrelCameraEntity,
    KestrelServerEntity,
    KestrelSourceEntity,
    add_per_camera,
    add_per_source,
)

PARALLEL_UPDATES = 0

JOB_STATES = ["idle", "running", "waiting", "failed"]

# What a camera with a status can say, by the server's keys
STATUS: tuple[SensorEntityDescription, ...] = (
    SensorEntityDescription(
        key="state",
        translation_key="camera_state",
        device_class=SensorDeviceClass.ENUM,
        options=["idle", "preparing", "running", "paused", "finished", "failed"],
    ),
    SensorEntityDescription(
        key="progress",
        translation_key="progress",
        native_unit_of_measurement=PERCENTAGE,
        suggested_display_precision=0,
    ),
    SensorEntityDescription(
        key="time_left",
        translation_key="time_left",
        device_class=SensorDeviceClass.DURATION,
        native_unit_of_measurement=UnitOfTime.SECONDS,
        suggested_unit_of_measurement=UnitOfTime.MINUTES,
        suggested_display_precision=0,
    ),
    SensorEntityDescription(key="layer", translation_key="layer"),
)


@dataclass(frozen=True, kw_only=True)
class UsageDescription(SensorEntityDescription):
    """A reading of how much of the machine Kestrel uses."""

    value: Callable[[Usage], float | int | None]


USAGE: tuple[UsageDescription, ...] = (
    UsageDescription(
        key="memory",
        translation_key="memory",
        device_class=SensorDeviceClass.DATA_SIZE,
        state_class=SensorStateClass.MEASUREMENT,
        native_unit_of_measurement=UnitOfInformation.BYTES,
        suggested_unit_of_measurement=UnitOfInformation.MEBIBYTES,
        suggested_display_precision=0,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        value=lambda usage: usage.memory,
    ),
    UsageDescription(
        key="cpu",
        translation_key="cpu",
        state_class=SensorStateClass.MEASUREMENT,
        native_unit_of_measurement=PERCENTAGE,
        suggested_display_precision=1,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        value=lambda usage: usage.cpu,
    ),
    UsageDescription(
        key="disk_free",
        translation_key="disk_free",
        device_class=SensorDeviceClass.DATA_SIZE,
        state_class=SensorStateClass.MEASUREMENT,
        native_unit_of_measurement=UnitOfInformation.BYTES,
        suggested_unit_of_measurement=UnitOfInformation.GIBIBYTES,
        suggested_display_precision=1,
        value=lambda usage: None if usage.disk is None else usage.disk.free,
    ),
    UsageDescription(
        key="recordings_size",
        translation_key="recordings_size",
        device_class=SensorDeviceClass.DATA_SIZE,
        state_class=SensorStateClass.MEASUREMENT,
        native_unit_of_measurement=UnitOfInformation.BYTES,
        suggested_unit_of_measurement=UnitOfInformation.GIBIBYTES,
        suggested_display_precision=1,
        value=lambda usage: None if usage.disk is None else usage.disk.recordings,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KestrelConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the storage, camera status and activity sensors."""
    data = entry.runtime_data
    main = data.coordinator
    activity = data.activity

    def per_source(source: SourceInfo) -> list[SensorEntity]:
        return [StorageSensor(main, source)] if source.details else []

    def per_camera(camera: Camera) -> list[SensorEntity]:
        if not camera.status:
            return []
        return [StatusSensor(main, camera, description) for description in STATUS]

    async_add_entities(
        UsageSensor(activity, main, description) for description in USAGE
    )
    entry.async_on_unload(add_per_source(main, async_add_entities, per_source))
    entry.async_on_unload(add_per_camera(main, async_add_entities, per_camera))

    added: set[str] = set()

    @callback
    def add_jobs() -> None:
        if activity.data is None:
            return
        new = [job for job in activity.data.jobs.values() if job.id not in added]
        added.update(job.id for job in new)
        if new:
            async_add_entities(JobSensor(activity, main, job) for job in new)

    add_jobs()
    entry.async_on_unload(activity.async_add_listener(add_jobs))


class StorageSensor(KestrelSourceEntity[KestrelCoordinator], SensorEntity):
    """A source's storage: how many of its disks are fine, with each disk's state."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_translation_key = "storage"

    def __init__(self, coordinator: KestrelCoordinator, source: SourceInfo) -> None:
        """Follow a source's disks."""
        super().__init__(coordinator, coordinator, source, "storage")
        self._attr_options = ["ok", "problem"]

    @property
    @override
    def native_value(self) -> str | None:
        """`ok` when every disk is fine, else `problem`."""
        details = self.coordinator.data.details.get(self.source_id)
        if details is None or not details.storage:
            return None
        return "ok" if all(disk.ok for disk in details.storage) else "problem"

    @property
    @override
    def extra_state_attributes(self) -> dict[str, str]:
        """Each disk's state, in the source's words."""
        details = self.coordinator.data.details.get(self.source_id)
        if details is None:
            return {}
        return {disk.name: disk.state for disk in details.storage}


class StatusSensor(KestrelCameraEntity[KestrelCoordinator], SensorEntity):
    """One thing a camera says about what it's busy with, such as how far a print is."""

    def __init__(
        self,
        coordinator: KestrelCoordinator,
        camera: Camera,
        description: SensorEntityDescription,
    ) -> None:
        """Follow one of a camera's values."""
        super().__init__(coordinator, coordinator, camera, f"status_{description.key}")
        self.entity_description = description

    @property
    @override
    def available(self) -> bool:
        """Whether the camera can say, which its picture can do without."""
        return super().available and self.camera_id in self.coordinator.data.statuses

    @property
    @override
    def native_value(self) -> str | float | None:
        """The value now, or none while it doesn't apply."""
        status = self.coordinator.data.statuses.get(self.camera_id)
        found = (
            None if status is None else status.values.get(self.entity_description.key)
        )
        if found is None:
            return None
        # A newer server may have states this doesn't know
        if self.options is not None and found.value not in self.options:
            return None
        return found.value


class UsageSensor(KestrelServerEntity[KestrelActivityCoordinator], SensorEntity):
    """One reading of how much of the machine Kestrel uses."""

    entity_description: UsageDescription

    def __init__(
        self,
        coordinator: KestrelActivityCoordinator,
        main: KestrelCoordinator,
        description: UsageDescription,
    ) -> None:
        """Follow one reading."""
        super().__init__(coordinator, main, description.key)
        self.entity_description = description

    @property
    @override
    def native_value(self) -> float | int | None:
        """The reading now."""
        if self.coordinator.data is None:
            return None
        return self.entity_description.value(self.coordinator.data.usage)


class JobSensor(KestrelServerEntity[KestrelActivityCoordinator], SensorEntity):
    """What one of the server's jobs is doing, such as recording a camera."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = JOB_STATES
    _attr_translation_key = "job"
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_entity_registry_enabled_default = False

    def __init__(
        self,
        coordinator: KestrelActivityCoordinator,
        main: KestrelCoordinator,
        job: Job,
    ) -> None:
        """Follow one job."""
        super().__init__(coordinator, main, f"job_{job.id}")
        self._job_id = job.id
        self._attr_translation_placeholders = {"name": job.name}

    @property
    def job(self) -> Job | None:
        """The job as the server last listed it."""
        if self.coordinator.data is None:
            return None
        return self.coordinator.data.jobs.get(self._job_id)

    @property
    @override
    def available(self) -> bool:
        """Whether the server still lists the job."""
        return super().available and self.job is not None

    @property
    @override
    def native_value(self) -> str | None:
        """Its state."""
        job = self.job
        return None if job is None else job.state

    @property
    @override
    def extra_state_attributes(self) -> dict[str, str | None]:
        """What it's doing, its last run and its last error."""
        job = self.job
        if job is None:
            return {}
        return {
            "detail": job.detail,
            "since": job.since,
            "last_run": job.last_run,
            "last_error": job.last_error,
        }

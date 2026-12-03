"""The base of every Kestrel entity, and the devices they belong to: the server, each source and each camera.

Each source's device is linked under the server's, and each camera's under
its source's, once they're registered (see `link_devices` in `__init__`).
"""

from collections.abc import Callable, Iterable
from typing import Any, TypedDict, override

from homeassistant.core import callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.update_coordinator import (
    CoordinatorEntity,
    DataUpdateCoordinator,
)
from kestrelconnector import Camera, SourceInfo

from .const import DOMAIN, MANUFACTURER
from .coordinator import KestrelCoordinator


def server_device(coordinator: KestrelCoordinator) -> DeviceInfo:
    """Return the server's device."""
    return DeviceInfo(identifiers={(DOMAIN, coordinator.data.server.id)})


class SourceFacts(TypedDict, total=False):
    """A source's model, firmware and hardware, as its device shows them."""

    model: str
    sw_version: str
    hw_version: str


def source_facts(coordinator: KestrelCoordinator, source: SourceInfo) -> SourceFacts:
    """Return what a source's details say of its model, firmware and hardware, where they say.

    Without a model of its own, its model is its kind, such as `raysharp`.
    """
    details = coordinator.data.details.get(source.id)
    facts = details.facts if details is not None else {}
    found = SourceFacts()
    if model := facts.get("Model", source.kind):
        found["model"] = model
    if firmware := facts.get("Firmware"):
        found["sw_version"] = firmware
    if hardware := facts.get("Hardware"):
        found["hw_version"] = hardware
    return found


def source_device(coordinator: KestrelCoordinator, source: SourceInfo) -> DeviceInfo:
    """Return a source's device, such as a recorder, under the server."""
    server = coordinator.data.server.id
    return DeviceInfo(
        identifiers={(DOMAIN, f"{server}_{source.id}")},
        name=source.name,
        manufacturer=MANUFACTURER,
        **source_facts(coordinator, source),
    )


def camera_device(coordinator: KestrelCoordinator, camera: Camera) -> DeviceInfo:
    """Return a camera's device, under its source."""
    server = coordinator.data.server.id
    return DeviceInfo(
        identifiers={(DOMAIN, f"{server}_{camera.id}")},
        name=camera.title,
        manufacturer=MANUFACTURER,
    )


class KestrelEntity[T: DataUpdateCoordinator[Any]](CoordinatorEntity[T]):
    """An entity of a Kestrel server, named after its device."""

    _attr_has_entity_name = True

    def __init__(
        self,
        coordinator: T,
        main: KestrelCoordinator,
        key: str,
        device: DeviceInfo,
    ) -> None:
        """Make the entity, its unique id from the server's id and `key`."""
        super().__init__(coordinator)
        self._main = main
        self._attr_unique_id = f"{main.data.server.id}_{key}"
        self._attr_device_info = device


class KestrelCameraEntity[T: DataUpdateCoordinator[Any]](KestrelEntity[T]):
    """An entity of one camera."""

    def __init__(
        self, coordinator: T, main: KestrelCoordinator, camera: Camera, key: str
    ) -> None:
        """Make an entity of `camera`."""
        super().__init__(
            coordinator, main, f"{camera.id}_{key}", camera_device(main, camera)
        )
        self.camera_id = camera.id

    @property
    def camera(self) -> Camera | None:
        """The camera as the server last listed it."""
        return self._main.data.cameras.get(self.camera_id)

    @property
    @override
    def available(self) -> bool:
        """Whether the server lists the camera, with its source connected."""
        camera = self.camera
        if camera is None or not self._main.last_update_success:
            return False
        source = self._main.data.sources.get(camera.source)
        return super().available and source is not None and source.connected


class KestrelSourceEntity[T: DataUpdateCoordinator[Any]](KestrelEntity[T]):
    """An entity of one source."""

    def __init__(
        self, coordinator: T, main: KestrelCoordinator, source: SourceInfo, key: str
    ) -> None:
        """Make an entity of `source`."""
        super().__init__(
            coordinator, main, f"{source.id}_{key}", source_device(main, source)
        )
        self.source_id = source.id

    @property
    def source(self) -> SourceInfo | None:
        """The source as the server last listed it."""
        return self._main.data.sources.get(self.source_id)

    @property
    @override
    def available(self) -> bool:
        """Whether the server lists the source."""
        return (
            super().available
            and self._main.last_update_success
            and self.source is not None
        )


class KestrelServerEntity[T: DataUpdateCoordinator[Any]](KestrelEntity[T]):
    """An entity of the server itself."""

    def __init__(self, coordinator: T, main: KestrelCoordinator, key: str) -> None:
        """Make an entity of the server."""
        super().__init__(coordinator, main, key, server_device(main))


@callback
def add_per_camera(
    main: KestrelCoordinator,
    add: AddConfigEntryEntitiesCallback,
    build: Callable[[Camera], Iterable[Entity]],
) -> Callable[[], None]:
    """Add each camera's entities now, and a new camera's when it appears. Returns the unsubscribe."""
    added: set[str] = set()

    @callback
    def add_new() -> None:
        new = [
            camera for camera in main.data.cameras.values() if camera.id not in added
        ]
        if not new:
            return
        added.update(camera.id for camera in new)
        add([entity for camera in new for entity in build(camera)])

    add_new()
    return main.async_add_listener(add_new)


@callback
def add_per_source(
    main: KestrelCoordinator,
    add: AddConfigEntryEntitiesCallback,
    build: Callable[[SourceInfo], Iterable[Entity]],
) -> Callable[[], None]:
    """Add each source's entities now, and a new source's when it appears. Returns the unsubscribe."""
    added: set[str] = set()

    @callback
    def add_new() -> None:
        new = [
            source for source in main.data.sources.values() if source.id not in added
        ]
        if not new:
            return
        added.update(source.id for source in new)
        add([entity for source in new for entity in build(source)])

    add_new()
    return main.async_add_listener(add_new)

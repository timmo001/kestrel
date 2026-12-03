"""Follows the server's live events, for the detection sensors and event entities.

Each camera's motion is always tracked. The API doesn't say which other
kinds a camera reports, so PIR, person, vehicle and animal are added the
first time one arrives, and remembered so they come back after a restart.
"""

import asyncio
from collections.abc import Callable

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.storage import Store
from kestrelconnector import (
    DETECTIONS,
    AuthenticationError,
    CameraEvent,
    KestrelClient,
    KestrelError,
    events,
)

from .const import DOMAIN, EVENTS_RETRY, LOGGER

STORAGE_VERSION = 1


def signal_event(entry_id: str) -> str:
    """Return the signal each detection event is sent on."""
    return f"{DOMAIN}_{entry_id}_event"


def signal_new_kind(entry_id: str) -> str:
    """Return the signal a camera's first event of a kind is sent on, so its sensor is added."""
    return f"{DOMAIN}_{entry_id}_new_kind"


class Detections:
    """What each camera has seen, live."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        """Start with nothing seen."""
        self._hass = hass
        self._entry_id = entry_id
        self._store: Store[dict[str, list[str]]] = Store(
            hass, STORAGE_VERSION, f"{DOMAIN}.{entry_id}.detections"
        )
        self.active: dict[tuple[str, str], bool] = {}
        self.kinds: dict[str, set[str]] = {}

    async def async_load(self) -> None:
        """Read the kinds each camera has reported before."""
        stored = await self._store.async_load() or {}
        self.kinds = {camera: set(kinds) for camera, kinds in stored.items()}

    def kinds_of(self, camera: str) -> list[str]:
        """Return the kinds a camera has, motion first, in the order they're listed."""
        seen = self.kinds.get(camera, set())
        return [kind for kind in DETECTIONS if kind == "motion" or kind in seen]

    @callback
    def handle(self, event: CameraEvent) -> None:
        """Take one live event."""
        if event.camera is None or event.kind not in DETECTIONS:
            return
        if event.active is not None:
            self.active[(event.camera, event.kind)] = event.active
        seen = self.kinds.setdefault(event.camera, set())
        if event.kind != "motion" and event.kind not in seen:
            seen.add(event.kind)
            self._store.async_delay_save(
                lambda: {camera: sorted(kinds) for camera, kinds in self.kinds.items()},
                5,
            )
            async_dispatcher_send(
                self._hass, signal_new_kind(self._entry_id), event.camera, event.kind
            )
        async_dispatcher_send(self._hass, signal_event(self._entry_id), event)

    @callback
    def set_motion(self, camera: str, motion: bool) -> None:
        """Take a camera's motion from its source's details, after a reconnect."""
        if self.active.get((camera, "motion")) == motion:
            return
        self.active[(camera, "motion")] = motion
        async_dispatcher_send(self._hass, signal_event(self._entry_id), None)


async def follow(
    client: KestrelClient,
    detections: Detections,
    on_connected: Callable[[], None],
    on_auth_failed: Callable[[], None],
) -> None:
    """Follow live events until cancelled, connecting again whenever they drop."""
    attempt = 0
    while True:
        try:
            stream = events(client)
            on_connected()
            async for event in stream:
                attempt = 0
                detections.handle(event)
        except AuthenticationError:
            on_auth_failed()
            return
        except KestrelError as error:
            LOGGER.debug("Live events from Kestrel stopped: %s", error)
        await asyncio.sleep(EVENTS_RETRY[min(attempt, len(EVENTS_RETRY) - 1)])
        attempt += 1

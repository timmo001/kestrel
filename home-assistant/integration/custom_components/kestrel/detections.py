"""Follows the server's live events, for the detection sensors and event entities.

Each camera's motion is always tracked. The API doesn't say which other
kinds a camera reports, so PIR, person, vehicle, animal and its alarm input
are added the first time one arrives, and remembered so they come back after
a restart. Every event, of any kind, is passed on for the event entities.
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

SENSED = (*DETECTIONS, "alarm input")
"""The kinds a camera gets a sensor for, which start and end."""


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
        self.connected = False

    async def async_load(self) -> None:
        """Read the kinds each camera has reported before."""
        stored = await self._store.async_load() or {}
        self.kinds = {camera: set(kinds) for camera, kinds in stored.items()}

    def kinds_of(self, camera: str) -> list[str]:
        """Return the kinds a camera has, motion first, in the order they're listed."""
        seen = self.kinds.get(camera, set())
        return [kind for kind in SENSED if kind == "motion" or kind in seen]

    @callback
    def handle(self, event: CameraEvent) -> None:
        """Take one live event."""
        if event.camera is not None and event.kind in SENSED:
            if event.active is not None:
                self.active[(event.camera, event.kind)] = event.active
            seen = self.kinds.setdefault(event.camera, set())
            if event.kind != "motion" and event.kind not in seen:
                seen.add(event.kind)
                self._store.async_delay_save(
                    lambda: {
                        camera: sorted(kinds) for camera, kinds in self.kinds.items()
                    },
                    5,
                )
                async_dispatcher_send(
                    self._hass,
                    signal_new_kind(self._entry_id),
                    event.camera,
                    event.kind,
                )
        async_dispatcher_send(self._hass, signal_event(self._entry_id), event)

    @callback
    def set_connected(self, connected: bool) -> None:
        """Take whether live events are coming in.

        Whatever was seen before they dropped can't be trusted, as the end of
        a detection may have been missed, so it's forgotten.
        """
        if connected == self.connected:
            return
        self.connected = connected
        if not connected:
            self.active.clear()
        async_dispatcher_send(self._hass, signal_event(self._entry_id), None)

    @callback
    def set_motion(self, camera: str, motion: bool) -> None:
        """Take a camera's motion from its source's details, after a reconnect."""
        if not self.connected or self.active.get((camera, "motion")) == motion:
            return
        self.active[(camera, "motion")] = motion
        async_dispatcher_send(self._hass, signal_event(self._entry_id), None)


async def follow(
    client: KestrelClient,
    detections: Detections,
    on_connected: Callable[[], None],
    on_auth_failed: Callable[[], None],
) -> None:
    """Follow live events until cancelled, connecting again whenever they drop.

    It logs once when they drop and once when they're back, not on every try.
    """
    dropped = False

    @callback
    def opened() -> None:
        nonlocal dropped
        if dropped:
            LOGGER.info("Live events from Kestrel are back")
            dropped = False
        detections.set_connected(True)
        on_connected()

    attempt = 0
    while True:
        try:
            async for event in events(client, opened):
                attempt = 0
                detections.handle(event)
        except AuthenticationError:
            detections.set_connected(False)
            on_auth_failed()
            return
        except KestrelError as error:
            LOGGER.debug("Live events from Kestrel stopped: %s", error)
        if detections.connected:
            LOGGER.info(
                "Live events from Kestrel stopped, so its detections are unavailable until they're back"
            )
            dropped = True
        detections.set_connected(False)
        await asyncio.sleep(EVENTS_RETRY[min(attempt, len(EVENTS_RETRY) - 1)])
        attempt += 1

"""Reads the Kestrel server: its sources and cameras, their controls, and what the server is doing."""

import asyncio
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, override

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from kestrelconnector import (
    Attention,
    AuthenticationError,
    Camera,
    CameraStatus,
    Details,
    Job,
    KestrelClient,
    KestrelError,
    LightState,
    PictureState,
    PtzState,
    ServerInfo,
    SourceInfo,
    UploadState,
    Usage,
)

from .const import ACTIVITY_INTERVAL, CONTROLS_INTERVAL, DOMAIN, LOGGER, SCAN_INTERVAL

if TYPE_CHECKING:
    from . import KestrelConfigEntry


@dataclass(slots=True)
class KestrelState:
    """The server, its sources and cameras, and what needs you."""

    server: ServerInfo
    sources: dict[str, SourceInfo]
    cameras: dict[str, Camera]
    details: dict[str, Details] = field(default_factory=dict)
    uploads: dict[str, UploadState] = field(default_factory=dict)
    attention: list[Attention] = field(default_factory=list)
    lights: dict[str, LightState] = field(default_factory=dict)
    statuses: dict[str, CameraStatus] = field(default_factory=dict)


@dataclass(slots=True)
class ControlsState:
    """Each moving camera's PTZ, and each camera's picture settings."""

    ptz: dict[str, PtzState] = field(default_factory=dict)
    picture: dict[str, PictureState] = field(default_factory=dict)


@dataclass(slots=True)
class ActivityState:
    """What the server does by itself, and how much of the machine it uses."""

    jobs: dict[str, Job]
    usage: Usage


def _failed(error: KestrelError) -> Exception:
    """Return the coordinator error for a failed read: reauthentication, or a retry."""
    if isinstance(error, AuthenticationError):
        return ConfigEntryAuthFailed(
            translation_domain=DOMAIN, translation_key="invalid_auth"
        )
    return UpdateFailed(
        translation_domain=DOMAIN,
        translation_key="cannot_connect",
        translation_placeholders={"error": str(error)},
    )


class KestrelCoordinator(DataUpdateCoordinator[KestrelState]):
    """Reads the server's sources, cameras, details and what needs you."""

    config_entry: KestrelConfigEntry

    def __init__(
        self, hass: HomeAssistant, entry: ConfigEntry, client: KestrelClient
    ) -> None:
        """Read the server every 30 seconds."""
        super().__init__(
            hass,
            LOGGER,
            config_entry=entry,
            name=DOMAIN,
            update_interval=SCAN_INTERVAL,
        )
        self.client = client

    @override
    async def _async_update_data(self) -> KestrelState:
        """Read everything but the controls and activity."""
        try:
            server, sources, cameras, attention = await asyncio.gather(
                self.client.server(),
                self.client.sources(),
                self.client.cameras(),
                self.client.attention(),
            )
        except KestrelError as error:
            raise _failed(error) from error

        state = KestrelState(
            server=server,
            sources={source.id: source for source in sources},
            cameras={camera.id: camera for camera in cameras},
            attention=attention,
        )

        # A source that's down or can't say is left out, not a failure
        for source in sources:
            if not source.connected:
                continue
            if source.details:
                try:
                    state.details[source.id] = await self.client.details(source.id)
                except KestrelError as error:
                    LOGGER.debug("No details from %s: %s", source.id, error)
            if source.uploads:
                try:
                    state.uploads[source.id] = await self.client.uploads(source.id)
                except KestrelError as error:
                    LOGGER.debug("No clip uploads from %s: %s", source.id, error)

        # The server keeps each light's state, so asking doesn't reach the camera
        for camera in cameras:
            owner = state.sources.get(camera.source)
            if not camera.light or owner is None or not owner.connected:
                continue
            try:
                state.lights[camera.id] = await self.client.light(camera.id)
            except KestrelError as error:
                LOGGER.debug("No light from %s: %s", camera.id, error)

        # Kept by the server too, from what the camera last reported
        for camera in cameras:
            owner = state.sources.get(camera.source)
            if not camera.status or owner is None or not owner.connected:
                continue
            try:
                state.statuses[camera.id] = await self.client.camera_status(camera.id)
            except KestrelError as error:
                LOGGER.debug("No status from %s: %s", camera.id, error)

        return state


class KestrelControlsCoordinator(DataUpdateCoordinator[ControlsState | None]):
    """Reads each camera's PTZ and picture settings, which reach the camera, so less often.

    Its data is none until its first read succeeds, which setup doesn't wait for.
    """

    config_entry: KestrelConfigEntry

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        client: KestrelClient,
        main: KestrelCoordinator,
    ) -> None:
        """Read the controls every 5 minutes, and after each change."""
        super().__init__(
            hass,
            LOGGER,
            config_entry=entry,
            name=f"{DOMAIN} controls",
            update_interval=CONTROLS_INTERVAL,
        )
        self.client = client
        self._main = main

    @override
    async def _async_update_data(self) -> ControlsState:
        """Read the controls of each camera that has them."""
        state = ControlsState()
        for camera in self._main.data.cameras.values():
            try:
                if camera.ptz is not None:
                    state.ptz[camera.id] = await self.client.ptz(camera.id)
                if camera.picture is not None:
                    state.picture[camera.id] = await self.client.picture(camera.id)
            except AuthenticationError as error:
                raise _failed(error) from error
            except KestrelError as error:
                LOGGER.debug("No controls from %s: %s", camera.id, error)
        return state


class KestrelActivityCoordinator(DataUpdateCoordinator[ActivityState | None]):
    """Reads the server's jobs and how much of the machine it uses.

    Its data is none until its first read succeeds, which setup doesn't wait for.
    """

    config_entry: KestrelConfigEntry

    def __init__(
        self, hass: HomeAssistant, entry: ConfigEntry, client: KestrelClient
    ) -> None:
        """Read the activity every minute."""
        super().__init__(
            hass,
            LOGGER,
            config_entry=entry,
            name=f"{DOMAIN} activity",
            update_interval=ACTIVITY_INTERVAL,
        )
        self.client = client

    @override
    async def _async_update_data(self) -> ActivityState:
        """Read the jobs and usage."""
        try:
            jobs, usage = await asyncio.gather(self.client.jobs(), self.client.usage())
        except KestrelError as error:
            raise _failed(error) from error
        return ActivityState(jobs={job.id: job for job in jobs}, usage=usage)

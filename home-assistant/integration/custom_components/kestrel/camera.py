"""Each camera, or each of its pictures for one with more than one, such as a second lens.

Live video plays over WebRTC straight from the server's go2rtc, signed in as
Home Assistant's paired device. `stream_source` gives the same stream over
RTSP for everything else that reads a stream address, such as recording.
A picture with a small stream has a second camera for it, off until you turn
it on, for smart displays that can't decode the main one.
"""

import asyncio
from dataclasses import replace
from typing import Any, override

from homeassistant.components.camera import (
    Camera as CameraEntity,
    CameraEntityFeature,
    WebRTCAnswer,
    WebRTCCandidate,
    WebRTCError,
    WebRTCSendMessage,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from kestrelconnector import (
    Camera,
    CameraView,
    KestrelError,
    LiveStreams,
    WebRtcSession,
)
from webrtc_models import RTCIceCandidateInit

from . import KestrelConfigEntry
from .const import DOMAIN, LOGGER
from .coordinator import KestrelCoordinator
from .entity import KestrelCameraEntity, add_per_camera

PARALLEL_UPDATES = 0

MOVE_EVERY = 0.5
"""How often a move is sent again while it lasts: the camera stops a second after the last."""

VIEW_NAMES = {"Main": "main", "Telephoto": "telephoto", "Wide": "wide"}
"""The translation keys of the view names the server gives; any other keeps the server's name."""


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KestrelConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add each camera's picture, or each of its views."""
    data = entry.runtime_data

    def build(camera: Camera) -> list[KestrelCamera]:
        if not camera.views:
            return [KestrelCamera(data.coordinator, camera, None)]
        return [KestrelCamera(data.coordinator, camera, view) for view in camera.views]

    entry.async_on_unload(add_per_camera(data.coordinator, async_add_entities, build))

    small_added: set[tuple[str, str | None]] = set()

    @callback
    def add_small() -> None:
        """Add each small stream once the server has it, which can be after its camera."""
        new = [
            (camera, view)
            for camera in data.coordinator.data.cameras.values()
            for view in camera.views or (None,)
            if (live := camera.live if view is None else view.live) is not None
            and live.small is not None
            and (camera.id, view and view.key) not in small_added
        ]
        small_added.update((camera.id, view and view.key) for camera, view in new)
        if new:
            async_add_entities(
                KestrelSmallCamera(data.coordinator, camera, view)
                for camera, view in new
            )

    add_small()
    entry.async_on_unload(data.coordinator.async_add_listener(add_small))


class KestrelCamera(KestrelCameraEntity[KestrelCoordinator], CameraEntity):
    """A camera's picture."""

    def __init__(
        self, coordinator: KestrelCoordinator, camera: Camera, view: CameraView | None
    ) -> None:
        """Make the camera, or one of its views."""
        key = "camera" if view is None or view.key == "main" else f"camera_{view.key}"
        super().__init__(coordinator, coordinator, camera, key)
        CameraEntity.__init__(self)
        self._view = view.key if view is not None else None
        self._sessions: dict[str, WebRtcSession] = {}
        self._set_name(view)

    def _set_name(self, view: CameraView | None) -> None:
        """Name it after its view, or its device alone for a camera with one picture."""
        if view is None:
            self._attr_name = None
        elif view.name in VIEW_NAMES:
            self._attr_translation_key = VIEW_NAMES[view.name]
        else:
            self._attr_name = view.name

    @property
    def streams(self) -> LiveStreams | None:
        """The live streams of this picture, or none for a camera with no live view."""
        camera = self.camera
        if camera is None:
            return None
        if self._view is None:
            return camera.live
        view = next((each for each in camera.views if each.key == self._view), None)
        return None if view is None else view.live

    @property
    @override
    def supported_features(self) -> CameraEntityFeature:
        """Live video for a camera with it, and on and off for every camera."""
        features = CameraEntityFeature.ON_OFF
        if self.streams is not None:
            features |= CameraEntityFeature.STREAM
        return features

    @property
    @override
    def is_on(self) -> bool:
        """Whether the camera is turned on in Kestrel."""
        camera = self.camera
        return camera is not None and camera.enabled

    async def _set_enabled(self, enabled: bool) -> None:
        try:
            await self.coordinator.client.set_enabled(self.camera_id, enabled)
        except KestrelError as error:
            raise HomeAssistantError(
                translation_domain=DOMAIN,
                translation_key="command_failed",
                translation_placeholders={"error": str(error)},
            ) from error
        await self.coordinator.async_request_refresh()

    @override
    async def async_turn_on(self) -> None:
        """Turn the camera on in Kestrel."""
        await self._set_enabled(True)

    @override
    async def async_turn_off(self) -> None:
        """Turn the camera off in Kestrel: no live video and no recording."""
        await self._set_enabled(False)

    @override
    async def stream_source(self) -> str | None:
        """Return the live stream over RTSP, signed in as Home Assistant's device."""
        streams = self.streams
        if streams is None:
            return None
        return self.coordinator.client.rtsp_url(
            self.coordinator.data.server,
            self.coordinator.config_entry.runtime_data.device,
            streams.main,
        )

    @override
    async def async_camera_image(
        self, width: int | None = None, height: int | None = None
    ) -> bytes | None:
        """Return a still: the camera's own, else a frame of its small stream."""
        camera = self.camera
        if camera is None:
            return None
        client = self.coordinator.client
        try:
            if camera.still:
                return await client.still(camera.id)
            if (streams := self.streams) is not None:
                return await client.frame(streams.sub or streams.main)
        except KestrelError as error:
            LOGGER.debug("No still from %s: %s", camera.id, error)
        return None

    @override
    async def async_handle_async_webrtc_offer(
        self, offer_sdp: str, session_id: str, send_message: WebRTCSendMessage
    ) -> None:
        """Play the main stream over WebRTC from the server's go2rtc."""
        streams = self.streams
        if streams is None:
            send_message(WebRTCError("no_live_video", "This camera has no live video"))
            return

        session = WebRtcSession(self.coordinator.client, streams.main)
        self._sessions[session_id] = session

        @callback
        def on_answer(sdp: str) -> None:
            send_message(WebRTCAnswer(sdp))

        @callback
        def on_candidate(candidate: str) -> None:
            send_message(WebRTCCandidate(RTCIceCandidateInit(candidate)))

        @callback
        def on_error(message: str) -> None:
            send_message(WebRTCError("go2rtc_error", message))

        try:
            await session.start(offer_sdp, on_answer, on_candidate, on_error)
        except KestrelError as error:
            self._sessions.pop(session_id, None)
            send_message(WebRTCError("cannot_connect", str(error)))

    @override
    async def async_on_webrtc_candidate(
        self, session_id: str, candidate: RTCIceCandidateInit
    ) -> None:
        """Pass the player's candidate to go2rtc."""
        if (session := self._sessions.get(session_id)) is not None:
            await session.candidate(candidate.candidate)

    @callback
    @override
    def close_webrtc_session(self, session_id: str) -> None:
        """End a WebRTC session."""
        if (session := self._sessions.pop(session_id, None)) is not None:
            self.hass.async_create_task(session.close())

    @override
    async def async_will_remove_from_hass(self) -> None:
        """End every WebRTC session."""
        for session in self._sessions.values():
            await session.close()
        self._sessions.clear()
        await super().async_will_remove_from_hass()

    async def async_ptz_move(self, pan: float, tilt: float, seconds: float) -> None:
        """Move the camera for a while, then stop it."""
        camera = self.camera
        if (
            camera is None
            or camera.ptz is None
            or not (camera.ptz.pan or camera.ptz.tilt)
        ):
            raise ServiceValidationError(
                translation_domain=DOMAIN, translation_key="cannot_move"
            )
        client = self.coordinator.client
        command: dict[str, Any] = {"_tag": "Move", "pan": pan, "tilt": tilt}
        try:
            loop = asyncio.get_running_loop()
            until = loop.time() + seconds
            while loop.time() < until:
                await client.steer(camera.id, command)
                await asyncio.sleep(min(MOVE_EVERY, max(until - loop.time(), 0)))
        except KestrelError as error:
            raise HomeAssistantError(
                translation_domain=DOMAIN,
                translation_key="command_failed",
                translation_placeholders={"error": str(error)},
            ) from error
        finally:
            try:
                await client.steer(camera.id, {"_tag": "Stop"})
            except KestrelError as error:
                LOGGER.warning("Couldn't stop %s moving: %s", camera.id, error)


class KestrelSmallCamera(KestrelCamera):
    """A picture's small stream, for a player that can't decode the main one."""

    _attr_entity_registry_enabled_default = False

    def __init__(
        self, coordinator: KestrelCoordinator, camera: Camera, view: CameraView | None
    ) -> None:
        """Make the small stream's camera, its unique id after its picture's."""
        super().__init__(coordinator, camera, view)
        self._attr_unique_id = f"{self._attr_unique_id}_small_stream"

    @override
    def _set_name(self, view: CameraView | None) -> None:
        """Name it the small stream, of its view where it's one of several."""
        self._attr_translation_key = "small" if view is None else "small_view"
        if view is not None:
            self._attr_translation_placeholders = {"view": view.name}

    @property
    @override
    def streams(self) -> LiveStreams | None:
        """The picture's live streams with the small one as the main, or none without it."""
        live = super().streams
        if live is None or live.small is None:
            return None
        return replace(live, main=live.small)

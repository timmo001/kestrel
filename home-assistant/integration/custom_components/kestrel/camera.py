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
from homeassistant.components.stream import HLS_PROVIDER
from homeassistant.core import CoreState, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.start import async_at_started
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
        new = []
        for camera in data.coordinator.data.cameras.values():
            for view in camera.views or (None,):
                live = camera.live if view is None else view.live
                key = (camera.id, None if view is None else view.key)
                if live is None or live.small is None or key in small_added:
                    continue
                small_added.add(key)
                new.append(KestrelSmallCamera(data.coordinator, camera, view))
        if new:
            async_add_entities(new)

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
    """A picture's small stream, for a player that can't decode the main one.

    Home Assistant's stream of it is kept running, so a display has segments to
    play as soon as it asks. Home Assistant's own preload setting does the same,
    but only starts streams once, when Home Assistant has started.
    """

    _attr_entity_registry_enabled_default = False

    def __init__(
        self, coordinator: KestrelCoordinator, camera: Camera, view: CameraView | None
    ) -> None:
        """Make the small stream's camera, its unique id after its picture's."""
        super().__init__(coordinator, camera, view)
        self._attr_unique_id = f"{self._attr_unique_id}_small_stream"
        self._keeping = asyncio.Lock()
        self._removed = False

    @override
    async def async_added_to_hass(self) -> None:
        """Keep the stream running, once Home Assistant has started."""
        await super().async_added_to_hass()
        self._removed = False
        self.async_on_remove(async_at_started(self.hass, self._keep_soon))

    @callback
    @override
    def _handle_coordinator_update(self) -> None:
        """Start or stop the stream with the camera, and start one that ended."""
        super()._handle_coordinator_update()
        self._keep_soon(self.hass)

    @override
    async def async_will_remove_from_hass(self) -> None:
        """Stop the stream."""
        self._removed = True
        async with self._keeping:
            await self._stop_stream()
        await super().async_will_remove_from_hass()

    @callback
    def _keep_soon(self, hass: HomeAssistant) -> None:
        """Bring the stream in line with the camera, without holding anything up."""
        if hass.state is CoreState.running:
            self.coordinator.config_entry.async_create_background_task(
                hass, self._keep(), f"{DOMAIN} small stream {self.entity_id}"
            )

    async def _keep(self) -> None:
        """Run the stream while there's one to run, and stop it when there isn't."""
        async with self._keeping:
            if self._removed:
                return
            camera = self.camera
            if camera is not None and not camera.enabled:
                await self._stop_stream()
                return
            source = await self.stream_source() if self.available else None
            if source is None:
                await self._release_stream()
                return
            # The address has the server's port and the sign-in, which can change
            if self.stream is not None and self.stream.source != source:
                await self._stop_stream()
            try:
                stream = await self.async_create_stream()
            except HomeAssistantError as error:
                LOGGER.debug("Can't keep %s ready: %s", self.entity_id, error)
                return
            if stream is None:
                return
            stream.dynamic_stream_settings.preload_stream = True
            stream.add_provider(HLS_PROVIDER)
            await stream.start()

    async def _release_stream(self) -> None:
        """Stop the stream, which would log each failed retry, unless it's being watched.

        One being watched may outlast a read of the server that failed, so it
        ends when its players do.
        """
        if self.stream is None:
            return
        self.stream.dynamic_stream_settings.preload_stream = False
        # Only a player has an access token, and only a recording another output
        if self.stream.access_token is None and self.stream.outputs().keys() <= {
            HLS_PROVIDER
        }:
            await self._stop_stream()

    async def _stop_stream(self) -> None:
        """Stop the stream, whoever is watching.

        It's taken off the camera first, so nobody asking meanwhile starts it again.
        """
        stream, self.stream = self.stream, None
        if stream is None:
            return
        stream.dynamic_stream_settings.preload_stream = False
        for output in stream.outputs().values():
            await stream.remove_provider(output)
        await stream.stop()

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

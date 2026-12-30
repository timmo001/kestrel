"""Each camera, or each of its pictures for one with more than one, such as a second lens.

Live video plays over WebRTC straight from the server's go2rtc, signed in as
Home Assistant's paired device. `stream_source` gives the same stream over
RTSP for everything else that reads a stream address, such as recording.
A picture with a small stream has a second camera for it, off until you turn
it on, for smart displays that can't decode the main one.
"""

import asyncio
from dataclasses import dataclass, replace
from datetime import datetime
from typing import TYPE_CHECKING, Any, override

from homeassistant.components.camera import (
    Camera as CameraEntity,
    CameraEntityFeature,
    WebRTCAnswer,
    WebRTCCandidate,
    WebRTCError,
    WebRTCSendMessage,
    async_request_stream,
    helper as camera_helper,
)
from homeassistant.components.camera.prefs import DynamicStreamSettings
from homeassistant.components.stream import HLS_PROVIDER, Stream
from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.event import async_call_later
from homeassistant.helpers.frame import get_current_frame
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

if TYPE_CHECKING:
    from homeassistant.components.stream.core import StreamOutput

PARALLEL_UPDATES = 0

MOVE_EVERY = 0.5
"""How often a move is sent again while it lasts: the camera stops a second after the last."""

SHORTEST_SEGMENT = 3.4
"""The least a segment of a small stream lasts, in seconds, so each key frame starts one.

A Cast display starts three segments behind, however long they are."""

LONGEST_WAIT = 30
"""The most a player waits for a small stream that's just starting, in seconds."""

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

    async def async_prepare_stream(self, duration: float) -> None:
        """Refuse: only a small stream is made ready."""
        raise ServiceValidationError(
            translation_domain=DOMAIN, translation_key="no_small_stream"
        )


@dataclass
class ReadyStream:
    """A small stream kept running for a display that may ask for it."""

    stream: Stream
    settings: DynamicStreamSettings
    """Home Assistant's own settings for the camera. The stream has a copy that
    keeps it running meanwhile, so these stay as the user set them."""
    until: float
    cancel_end: CALLBACK_TYPE


def _player_can_wait() -> bool:
    """Whether a player that can wait for an address is what's asking for the stream.

    Home Assistant asks a camera for its stream the same way for a player, a
    recording, a still and a preload, so only the calling function tells them
    apart. Whatever goes through `async_request_stream` gives up sooner: Google
    Assistant after 2 seconds, Alexa after 8.
    """
    caller = get_current_frame(2)
    return (
        caller.f_code is camera_helper.async_stream_endpoint_url.__code__
        and caller.f_back is not None
        and caller.f_back.f_code is not async_request_stream.__code__
    )


def _plays_steadily(output: StreamOutput) -> bool:
    """Whether two segments are finished and the third has its first part.

    A Cast display decides how far behind to play from the first list it reads,
    and with less in it keeps stopping to wait for more.
    """
    finished = sum(segment.complete for segment in output.get_segments())
    last = output.last_segment
    # Until the third has a part it isn't in the list
    return finished > 2 or (
        finished == 2 and last is not None and not last.complete and bool(last.parts)
    )


class KestrelSmallCamera(KestrelCamera):
    """A picture's small stream, for a player that can't decode the main one."""

    _attr_entity_registry_enabled_default = False

    def __init__(
        self, coordinator: KestrelCoordinator, camera: Camera, view: CameraView | None
    ) -> None:
        """Make the small stream's camera, its unique id after its picture's."""
        super().__init__(coordinator, camera, view)
        self._attr_unique_id = f"{self._attr_unique_id}_small_stream"
        self._ready: ReadyStream | None = None
        self._can_wait = True
        self._waiting: list[StreamOutput] = []
        """What each waiting player waits on. One taken off by anything else stops waiting."""

    @override
    async def async_create_stream(self) -> Stream | None:
        """Cut the stream at every key frame, and give it to a player once it plays steadily."""
        try:
            wait = self._can_wait and _player_can_wait()
        except AttributeError as error:
            wait = False
            self._cannot_wait(error)
        stream = await self._create_stream()
        if wait and stream is not None and self.available and self.streams is not None:
            try:
                await self._wait_until_steady(stream)
            except (AttributeError, TypeError) as error:
                self._cannot_wait(error)
        return stream

    def _cannot_wait(self, error: Exception) -> None:
        """Say once that Home Assistant has changed, and give every address at once from now on."""
        self._can_wait = False
        LOGGER.warning(
            "Can't tell when %s is ready to play, so displays may stutter at first: %s",
            self.entity_id,
            error,
        )

    async def _wait_until_steady(self, stream: Stream) -> None:
        """Start the stream and wait until it plays steadily, or `LONGEST_WAIT` at most."""
        output = stream.add_provider(HLS_PROVIDER)
        if _plays_steadily(output):
            return
        self._waiting.append(output)
        ended = False
        try:
            async with asyncio.timeout(LONGEST_WAIT):
                await stream.start()
                while output in self._waiting and not _plays_steadily(output):
                    await output.part_recv()
        except TimeoutError:
            LOGGER.debug("%s is slow to start, playing it anyway", self.entity_id)
        except asyncio.CancelledError:
            ended = True
            raise
        finally:
            if output in self._waiting:
                self._waiting.remove(output)
            else:
                ended = True
            if ended:
                # A task of its own, as the caller may be cancelled
                self.hass.async_create_task(
                    self._end_unused(stream), f"{DOMAIN} end {self.entity_id}"
                )
        if ended:
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="stream_ended"
            )

    @callback
    def _stop_waiting(self) -> None:
        """End every player's wait, with no address."""
        waiting, self._waiting = self._waiting, []
        for output in waiting:
            output.part_put()

    async def _end_unused(self, stream: Stream) -> None:
        """Stop a stream started for a player that never got its address, unless it's in use."""
        if (
            self.stream is stream
            and self._ready is None
            and not self._waiting
            and not stream.dynamic_stream_settings.preload_stream
            and stream.access_token is None
            and not stream.outputs().keys() - {HLS_PROVIDER}
        ):
            await self._stop_stream(stream)

    async def _create_stream(self) -> Stream | None:
        """Cut the stream at every key frame, and give a display time to fetch one kept ready."""
        new = self.stream is None
        stream = await super().async_create_stream()
        if stream is None:
            return None
        if new:
            # Home Assistant's segment length is for every camera, with no setting for one
            try:
                settings = stream._stream_settings  # noqa: SLF001
                # It's already shorter with low latency streaming turned off
                if settings.min_segment_duration > SHORTEST_SEGMENT:
                    stream._stream_settings = replace(  # noqa: SLF001
                        settings, min_segment_duration=SHORTEST_SEGMENT
                    )
            except (AttributeError, TypeError) as error:
                LOGGER.warning(
                    "Can't shorten the segments of %s, so displays are further behind: %s",
                    self.entity_id,
                    error,
                )
        # Unwatched, the idle timer still runs out every minute and takes back any
        # address given out, even one a display is just about to open
        elif (
            self._ready is not None
            and (output := stream.outputs().get(HLS_PROVIDER)) is not None
            and output.last_segment is not None
        ):
            output.idle_timer.awake()
        return stream

    @override
    async def async_prepare_stream(self, duration: float) -> None:
        """Run the stream until `duration` seconds after the latest call, without waiting for it."""
        if not self.is_on:
            raise ServiceValidationError(
                translation_domain=DOMAIN, translation_key="camera_off"
            )
        source = await self.stream_source()
        if (
            source is None
            or (stream := self.stream or await self.async_create_stream()) is None
        ):
            raise ServiceValidationError(
                translation_domain=DOMAIN, translation_key="no_small_stream"
            )
        # The address has the server's port and the sign-in, which can change. A
        # stream already playing isn't interrupted: it's read at the next start.
        stream.source = source

        # Nothing below waits until the end is timed, so no other call or removal
        # comes between, and whatever happens after that, it ends
        until = self.hass.loop.time() + duration
        if self._ready is None:
            stream.add_provider(HLS_PROVIDER)
            self._ready = ReadyStream(
                stream,
                stream.dynamic_stream_settings,
                until,
                async_call_later(self.hass, duration, self._time_up),
            )
            stream.dynamic_stream_settings = replace(
                stream.dynamic_stream_settings, preload_stream=True
            )
        elif until > self._ready.until:
            self._ready.cancel_end()
            self._ready.until = until
            self._ready.cancel_end = async_call_later(
                self.hass, duration, self._time_up
            )
        ready = self._ready
        await stream.start()
        # A stream that was just stopping takes its outputs with it, this one's too
        if self._ready is ready:
            stream.add_provider(HLS_PROVIDER)

    async def _time_up(self, _now: datetime) -> None:
        """Stop the stream at the end of its time."""
        await self._end_ready()

    @callback
    @override
    def _handle_coordinator_update(self) -> None:
        """Stop a stream kept ready or waited for once the camera is off or can't be reached."""
        super()._handle_coordinator_update()
        off = self.camera is not None and not self.is_on
        if not off and self.available and self.streams is not None:
            return
        self._stop_waiting()
        if self._ready is not None:
            self.hass.async_create_task(
                self._end_ready(
                    watched=off and not self._ready.settings.preload_stream
                ),
                f"{DOMAIN} end {self.entity_id}",
            )

    @override
    async def async_will_remove_from_hass(self) -> None:
        """Stop a stream kept ready or waited for."""
        self._stop_waiting()
        await self._end_ready(watched=True)
        await super().async_will_remove_from_hass()

    async def _end_ready(self, *, watched: bool = False) -> None:
        """Stop keeping the stream ready, and stop it unless it's in use, or even then with `watched`."""
        ready, self._ready = self._ready, None
        if ready is None:
            return
        ready.cancel_end()
        stream = ready.stream
        # Only a player has an access token, and only a recording another output
        if not watched and (
            ready.settings.preload_stream
            or self._waiting
            or stream.access_token is not None
            or stream.outputs().keys() - {HLS_PROVIDER}
        ):
            stream.dynamic_stream_settings = ready.settings
            # So it ends even if the player never comes for its first segment
            stream.add_provider(HLS_PROVIDER).idle_timer.start()
            return

        stream.dynamic_stream_settings.preload_stream = False
        await self._stop_stream(stream)
        stream.dynamic_stream_settings = ready.settings

    async def _stop_stream(self, stream: Stream) -> None:
        """Stop a stream, whoever is playing it."""
        # Off the camera first, so nobody asking meanwhile starts it again, and
        # back after, as Home Assistant keeps every stream it has ever made
        self.stream = None
        for output in stream.outputs().values():
            await stream.remove_provider(output)
        await stream.stop()
        if self.stream is None:
            self.stream = stream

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

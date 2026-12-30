"""Tests for the Kestrel entities: what each shows, what each sends, and how live events reach them."""

import asyncio
from collections.abc import AsyncGenerator
from dataclasses import replace
from datetime import timedelta
import sys
import threading
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

from homeassistant.components.camera import (
    WebRTCAnswer,
    WebRTCCandidate,
    WebRTCError,
    async_get_image,
    async_get_stream_source,
    async_request_stream,
    get_camera_from_entity_id,
)
from homeassistant.components.camera.prefs import get_dynamic_camera_stream_settings
from homeassistant.components.stream import Stream
from homeassistant.components.stream.core import Part, Segment
from homeassistant.const import (
    EVENT_HOMEASSISTANT_STARTED,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    Platform,
)
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.core_config import async_process_ha_core_config
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from kestrelconnector import (
    CameraEvent,
    CameraStatus,
    KestrelConnectionError,
    StatusValue,
    UploadCheck,
)
import pytest
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
    async_mock_service,
    snapshot_platform,
)
from syrupy.assertion import SnapshotAssertion
from webrtc_models import RTCIceCandidateInit

from custom_components.kestrel import PLATFORMS
from custom_components.kestrel.camera import SHORTEST_SEGMENT, KestrelSmallCamera
from custom_components.kestrel.const import DOMAIN

from .conftest import CAMERA, MOVER, PERSON, SERVER, settle, setup_integration

pytestmark = pytest.mark.usefixtures("kestrel")


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
@pytest.mark.parametrize("platform", PLATFORMS)
async def test_entities(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    entity_registry: er.EntityRegistry,
    snapshot: SnapshotAssertion,
    platform: Platform,
) -> None:
    """Each platform's entities, as a server of a hub, a fixed camera and a TrackMix makes them."""
    with (
        patch("custom_components.kestrel.PLATFORMS", (platform,)),
        patch("random.SystemRandom.getrandbits", return_value=123123123123),
    ):
        await setup_integration(hass, config_entry)
        await settle(hass)
        await snapshot_platform(hass, entity_registry, snapshot, config_entry.entry_id)


async def test_entities_that_start_off(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    entity_registry: er.EntityRegistry,
) -> None:
    """The server's CPU and memory, its jobs and the picture settings start turned off."""
    await setup_integration(hass, config_entry)
    off = {
        entry.entity_id
        for entry in er.async_entries_for_config_entry(
            entity_registry, config_entry.entry_id
        )
        if entry.disabled_by is er.RegistryEntryDisabler.INTEGRATION
    }
    assert off == {
        "sensor.kestrel_cpu_used",
        "sensor.kestrel_memory_used",
        "sensor.kestrel_record_front",
        "number.drive_brightness",
        "number.drive_contrast",
    }


async def test_live_detection(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    live_events: asyncio.Queue[CameraEvent | Exception],
) -> None:
    """A person seen adds a sensor that follows it, fires the camera's event, and all go unavailable when events drop."""
    await setup_integration(hass, config_entry)
    await settle(hass)
    assert hass.states.get("binary_sensor.front_person") is None

    live_events.put_nowait(PERSON)
    await settle(hass)
    assert hass.states.get("binary_sensor.front_person").state == STATE_ON
    event = hass.states.get("event.front_detection")
    assert event.attributes["event_type"] == "person"
    assert event.attributes["camera"] == "hub/1"
    assert event.attributes["time"] == PERSON.time

    live_events.put_nowait(replace(PERSON, active=False))
    await settle(hass)
    assert hass.states.get("binary_sensor.front_person").state == STATE_OFF

    live_events.put_nowait(KestrelConnectionError("dropped"))
    await settle(hass)
    for entity_id in (
        "binary_sensor.front_person",
        "binary_sensor.front_motion",
        "event.front_detection",
        "event.hub_alert",
    ):
        assert hass.states.get(entity_id).state == STATE_UNAVAILABLE


async def test_live_alert(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    live_events: asyncio.Queue[CameraEvent | Exception],
) -> None:
    """A disk alarm, which names no camera, fires the source's alert and not a camera's detection."""
    await setup_integration(hass, config_entry)
    await settle(hass)

    live_events.put_nowait(replace(PERSON, camera=None, kind="disk alarm"))
    await settle(hass)
    alert = hass.states.get("event.hub_alert")
    assert alert.attributes["event_type"] == "disk_alarm"
    assert alert.attributes["camera"] is None
    assert hass.states.get("event.front_detection").attributes["event_type"] is None


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
@pytest.mark.parametrize(
    ("domain", "service", "entity_id", "data", "method", "args"),
    [
        (
            "switch",
            "turn_on",
            "switch.drive_enabled",
            {},
            "set_enabled",
            ("hub/2", True),
        ),
        (
            "switch",
            "turn_off",
            "switch.front_enabled",
            {},
            "set_enabled",
            ("hub/1", False),
        ),
        ("camera", "turn_on", "camera.drive_wide", {}, "set_enabled", ("hub/2", True)),
        ("camera", "turn_off", "camera.front", {}, "set_enabled", ("hub/1", False)),
        (
            "switch",
            "turn_off",
            "switch.hub_clip_uploads",
            {},
            "set_uploads",
            ("hub", False),
        ),
        (
            "switch",
            "turn_on",
            "switch.hub_clip_uploads",
            {},
            "set_uploads",
            ("hub", True),
        ),
        (
            "switch",
            "turn_off",
            "switch.drive_tracking",
            {},
            "steer",
            ("hub/2", {"_tag": "Track", "on": False}),
        ),
        (
            "switch",
            "turn_on",
            "switch.drive_tracking",
            {},
            "steer",
            ("hub/2", {"_tag": "Track", "on": True}),
        ),
        (
            "number",
            "set_value",
            "number.drive_zoom",
            {"value": 50},
            "steer",
            ("hub/2", {"_tag": "Zoom", "level": 0.5}),
        ),
        (
            "number",
            "set_value",
            "number.drive_brightness",
            {"value": 70},
            "adjust",
            ("hub/2", {"_tag": "Set", "brightness": 0.7}),
        ),
        (
            "select",
            "select_option",
            "select.drive_preset",
            {"option": "Door"},
            "steer",
            ("hub/2", {"_tag": "Preset", "id": 2}),
        ),
        (
            "button",
            "press",
            "button.drive_go_home",
            {},
            "steer",
            ("hub/2", {"_tag": "Home"}),
        ),
        (
            "button",
            "press",
            "button.drive_stop_moving",
            {},
            "steer",
            ("hub/2", {"_tag": "Stop"}),
        ),
        (
            "button",
            "press",
            "button.drive_reset_picture",
            {},
            "adjust",
            ("hub/2", {"_tag": "Reset"}),
        ),
    ],
)
async def test_actions(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    kestrel: MagicMock,
    *,
    domain: str,
    service: str,
    entity_id: str,
    data: dict[str, Any],
    method: str,
    args: tuple[Any, ...],
) -> None:
    """Each control sends its command to the server."""
    await setup_integration(hass, config_entry)
    await hass.services.async_call(
        domain, service, {"entity_id": entity_id, **data}, blocking=True
    )
    getattr(kestrel, method).assert_awaited_once_with(*args)


@pytest.mark.parametrize(
    ("domain", "service", "entity_id", "data", "method"),
    [
        ("switch", "turn_on", "switch.drive_enabled", {}, "set_enabled"),
        ("camera", "turn_on", "camera.drive_wide", {}, "set_enabled"),
        ("switch", "turn_off", "switch.hub_clip_uploads", {}, "set_uploads"),
        ("button", "press", "button.drive_go_home", {}, "steer"),
        ("light", "turn_off", "light.drive_light", {}, "set_light"),
    ],
)
async def test_failed_actions(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    kestrel: MagicMock,
    *,
    domain: str,
    service: str,
    entity_id: str,
    data: dict[str, Any],
    method: str,
) -> None:
    """A command the server refuses raises an error saying so."""
    await setup_integration(hass, config_entry)
    setattr(kestrel, method, AsyncMock(side_effect=KestrelConnectionError("refused")))
    with pytest.raises(HomeAssistantError) as error:
        await hass.services.async_call(
            domain, service, {"entity_id": entity_id, **data}, blocking=True
        )
    assert error.value.translation_key == "command_failed"


async def test_light(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """A light shows what the camera reported, and goes unavailable by itself when it can't be reached."""
    await setup_integration(hass, config_entry)
    assert hass.states.get("light.front_light") is None
    assert hass.states.get("light.drive_light").state == STATE_ON

    await hass.services.async_call(
        "light", "turn_off", {"entity_id": "light.drive_light"}, blocking=True
    )
    kestrel.set_light.assert_awaited_once_with("hub/2", False)
    assert hass.states.get("light.drive_light").state == STATE_OFF

    kestrel.light.side_effect = KestrelConnectionError("can't be reached")
    await config_entry.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()
    assert hass.states.get("light.drive_light").state == STATE_UNAVAILABLE
    assert hass.states.get("switch.drive_enabled").state == STATE_ON


async def test_status(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """A camera's status is unknown where a value doesn't apply, and unavailable by itself when the camera can't say."""
    await setup_integration(hass, config_entry)
    names = ("state", "progress", "time_left", "layer")
    drive = [f"sensor.drive_{name}" for name in names]

    def states() -> list[str]:
        return [hass.states.get(entity).state for entity in drive]

    assert states() == ["running", "64", "42.0", "84 of 130"]
    assert all(hass.states.get(f"sensor.front_{name}") is None for name in names)

    async def read(values: dict[str, StatusValue]) -> None:
        kestrel.camera_status.return_value = CameraStatus(values=values)
        await config_entry.runtime_data.coordinator.async_refresh()
        await hass.async_block_till_done()

    none = {
        "progress": StatusValue("Progress", "percent", None),
        "time_left": StatusValue("Time left", "duration", None),
        "layer": StatusValue("Layer", "text", None),
    }
    await read({"state": StatusValue("State", "state", "preparing"), **none})
    assert states() == ["preparing", *[STATE_UNKNOWN] * 3]

    # A state from a newer server
    await read({"state": StatusValue("State", "state", "cooling"), **none})
    assert states() == [STATE_UNKNOWN] * 4

    kestrel.camera_status.side_effect = KestrelConnectionError("can't be reached")
    await config_entry.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()
    assert states() == [STATE_UNAVAILABLE] * 4
    assert hass.states.get("light.drive_light").state == STATE_ON


async def test_uploads_that_dont_change(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """Clip uploads the source wouldn't turn off say why."""
    await setup_integration(hass, config_entry)
    kestrel.set_uploads.side_effect = None
    kestrel.set_uploads.return_value = UploadCheck(
        on=True, tested=False, message="The camera refused"
    )
    with pytest.raises(HomeAssistantError, match="The camera refused"):
        await hass.services.async_call(
            "switch",
            "turn_off",
            {"entity_id": "switch.hub_clip_uploads"},
            blocking=True,
        )


async def test_camera_stills_and_stream(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """A camera with its own still sends it, another a frame of its small stream, and each streams over RTSP."""
    await setup_integration(hass, config_entry)

    assert (await async_get_image(hass, "camera.drive_wide")).content == b"still"
    assert (await async_get_image(hass, "camera.front")).content == b"frame"
    kestrel.frame.assert_awaited_once_with("hub_1_sub")

    assert (
        await async_get_stream_source(hass, "camera.drive_tele")
        == "rtsp://192.0.2.10:7383/hub_1_main"
    )
    kestrel.rtsp_url.assert_called_with(SERVER, "device-id", "hub_2_tele")


async def test_small_stream(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    entity_registry: er.EntityRegistry,
    kestrel: MagicMock,
) -> None:
    """A small stream found after its camera adds a camera that's off by default; one on plays it, and the main one stays."""
    await setup_integration(hass, config_entry)
    assert entity_registry.async_get("camera.front_small_stream") is None

    live = replace(CAMERA.live, small="hub_1_sub_small")
    kestrel.cameras.return_value = [replace(CAMERA, live=live), MOVER]
    await config_entry.runtime_data.coordinator.async_refresh()
    await settle(hass)
    entry = entity_registry.async_get("camera.front_small_stream")
    assert entry.disabled_by is er.RegistryEntryDisabler.INTEGRATION
    assert entity_registry.async_get("camera.drive_wide_small_stream") is None

    entity_registry.async_update_entity(entry.entity_id, disabled_by=None)
    await hass.config_entries.async_reload(config_entry.entry_id)
    await settle(hass)
    await async_get_stream_source(hass, "camera.front_small_stream")
    kestrel.rtsp_url.assert_called_with(SERVER, "device-id", "hub_1_sub_small")
    await async_get_stream_source(hass, "camera.front")
    kestrel.rtsp_url.assert_called_with(SERVER, "device-id", "hub_1_main")


SMALL = "camera.front_small_stream"
SMALL_CAMERA = replace(CAMERA, live=replace(CAMERA.live, small="hub_1_sub_small"))


@pytest.fixture
async def small(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> AsyncGenerator[KestrelSmallCamera]:
    """Turn on the front camera's small stream, its worker reading nothing until it's stopped, as PyAV isn't installed here."""
    with (
        patch.dict(sys.modules, {"av": MagicMock(), "av.container": MagicMock()}),
        patch.object(
            Stream,
            "_run_worker",
            autospec=True,
            side_effect=lambda stream: stream._thread_quit.wait(10),
        ),
    ):
        assert await async_setup_component(hass, "stream", {})
        kestrel.cameras.return_value = [SMALL_CAMERA, MOVER]
        await setup_integration(hass, config_entry)
        await settle(hass)
        yield get_camera_from_entity_id(hass, SMALL)


def workers() -> int:
    """How many streams are running."""
    return sum(thread.name == "stream_worker" for thread in threading.enumerate())


async def prepare(hass: HomeAssistant, entity_id: str = SMALL, **data: float) -> None:
    """Get a small stream ready."""
    await hass.services.async_call(
        DOMAIN, "prepare_stream", {"entity_id": entity_id, **data}, blocking=True
    )


async def pass_time(hass: HomeAssistant, seconds: float) -> None:
    """Run every timer due within `seconds` of now."""
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=seconds))
    await settle(hass)


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_prepare_stream(hass: HomeAssistant, small: KestrelSmallCamera) -> None:
    """Nothing runs until the call, and it ends by itself, leaving Home Assistant's own setting alone."""
    assert workers() == 0
    await prepare(hass)
    assert workers() == 1
    settings = await get_dynamic_camera_stream_settings(hass, SMALL)
    assert not settings.preload_stream

    await pass_time(hass, 59)
    assert workers() == 1
    await pass_time(hass, 61)
    assert workers() == 0
    assert small.stream.dynamic_stream_settings is settings

    await prepare(hass)
    assert workers() == 1
    await pass_time(hass, 61)
    assert workers() == 0


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_prepare_stream_again(
    hass: HomeAssistant, small: KestrelSmallCamera
) -> None:
    """Calls while it runs, two at once too, keep the same stream and only move the end later."""
    await asyncio.gather(prepare(hass), prepare(hass, duration=120))
    thread = small.stream._thread
    await prepare(hass, duration=10)

    await pass_time(hass, 119)
    assert workers() == 1
    assert small.stream._thread is thread
    await pass_time(hass, 121)
    assert workers() == 0


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_prepare_stream_watched(
    hass: HomeAssistant, small: KestrelSmallCamera
) -> None:
    """One being watched at the end of its time carries on, then ends with its player."""
    await prepare(hass)
    await async_request_stream(hass, SMALL, "hls")
    await pass_time(hass, 61)
    assert workers() == 1
    await pass_time(hass, 61)
    assert workers() == 0


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_prepare_stream_address_lasts(
    hass: HomeAssistant, small: KestrelSmallCamera
) -> None:
    """A display given an address just before the idle timer runs out can still open it."""
    await prepare(hass, duration=300)
    output = small.stream.outputs()["hls"]
    output._async_put(MagicMock(duration=4))
    unwatched = output.idle_timer._unsub
    await async_request_stream(hass, SMALL, "hls")
    assert output.idle_timer._unsub is not unwatched


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_prepare_stream_preloaded(
    hass: HomeAssistant, small: KestrelSmallCamera
) -> None:
    """One the user has Home Assistant preload is left running at the end of its time, but not once removed."""
    settings = await get_dynamic_camera_stream_settings(hass, SMALL)
    settings.preload_stream = True
    await prepare(hass)
    await pass_time(hass, 61)
    assert workers() == 1
    assert settings.preload_stream

    await prepare(hass)
    await small.async_remove()
    assert workers() == 0
    assert settings.preload_stream


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
@pytest.mark.parametrize("gone", ["reload", "off", "server", "small stream"])
async def test_prepare_stream_cleaned_up(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    kestrel: MagicMock,
    small: KestrelSmallCamera,
    gone: str,
) -> None:
    """A reload, or the camera, its small stream or the server going, stops it, and nothing starts it again."""
    await prepare(hass)
    assert workers() == 1
    if gone == "reload":
        await hass.config_entries.async_reload(config_entry.entry_id)
    elif gone == "server":
        kestrel.server.side_effect = KestrelConnectionError("gone")
    else:
        camera = replace(SMALL_CAMERA, enabled=False) if gone == "off" else CAMERA
        kestrel.cameras.return_value = [camera, MOVER]
    await config_entry.runtime_data.coordinator.async_refresh()
    await settle(hass)
    assert workers() == 0

    kestrel.server.side_effect = None
    kestrel.cameras.return_value = [SMALL_CAMERA, MOVER]
    await config_entry.runtime_data.coordinator.async_refresh()
    await settle(hass)
    assert workers() == 0


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_prepare_stream_asked_for_while_it_stops(
    hass: HomeAssistant, small: KestrelSmallCamera
) -> None:
    """A display asking while it stops gets a stream of its own, not the one stopping."""
    await prepare(hass)
    stopping = small.stream
    stop = Stream.stop
    asked = []

    async def ask_then_stop(stream: Stream) -> None:
        asked.append(await small.async_create_stream())
        await stop(stream)

    with patch.object(Stream, "stop", autospec=True, side_effect=ask_then_stop):
        await pass_time(hass, 61)
    assert asked
    assert all(stream is small.stream is not stopping for stream in asked)


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_prepare_stream_refused(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    kestrel: MagicMock,
    small: KestrelSmallCamera,
) -> None:
    """A camera that's off, one with no small stream and a main one say so, and start nothing."""
    with pytest.raises(ServiceValidationError) as error:
        await prepare(hass, "camera.front")
    assert error.value.translation_key == "no_small_stream"

    for camera, key in (
        (CAMERA, "no_small_stream"),
        (replace(SMALL_CAMERA, enabled=False), "camera_off"),
    ):
        kestrel.cameras.return_value = [camera, MOVER]
        await config_entry.runtime_data.coordinator.async_refresh()
        with pytest.raises(ServiceValidationError) as error:
            await prepare(hass)
        assert error.value.translation_key == key
    assert workers() == 0


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_small_stream_segments(
    hass: HomeAssistant, small: KestrelSmallCamera, caplog: pytest.LogCaptureFixture
) -> None:
    """Segments are cut at each key frame, or stay as they are where they're shorter or have no such value."""
    settings = hass.data["stream"]["settings"]
    usual = settings.min_segment_duration
    stream = await small.async_create_stream()
    assert stream._stream_settings.min_segment_duration == SHORTEST_SEGMENT
    assert hass.data["stream"]["settings"].min_segment_duration == usual

    small.stream = None
    hass.data["stream"]["settings"] = replace(settings, min_segment_duration=1.9)
    stream = await small.async_create_stream()
    assert stream._stream_settings.min_segment_duration == 1.9

    small.stream = None
    with patch(
        "homeassistant.components.stream._convert_stream_options",
        return_value=({}, object()),
    ):
        assert await small.async_create_stream() is small.stream is not None
        await small.async_create_stream()
    assert caplog.text.count("Can't shorten the segments") == 1


@pytest.fixture
async def played(
    hass: HomeAssistant, small: KestrelSmallCamera
) -> AsyncGenerator[list[ServiceCall]]:
    """Collect what a display is given to play, and stop what's still playing at the end."""
    await async_process_ha_core_config(hass, {"internal_url": "http://ha.test:8123"})
    yield async_mock_service(hass, "media_player", "play_media")
    if small.stream is not None:
        await small._stop_stream(small.stream)


async def play(hass: HomeAssistant) -> asyncio.Task[None]:
    """Play the small stream on a display, as far as it gets by itself."""
    playing = asyncio.create_task(
        hass.services.async_call(
            "camera",
            "play_stream",
            {"entity_id": SMALL, "media_player": "media_player.display"},
            blocking=True,
        )
    )
    await turn()
    return playing


async def turn() -> None:
    """Let everything ready to run do so, without waiting for a player that waits."""
    for _ in range(20):
        await asyncio.sleep(0)


async def read(stream: Stream, sequence: int, *, finished: bool = True) -> Segment:
    """Read a segment and its first part, the only one if it's finished."""
    segment = Segment(
        sequence, b"", 0, dt_util.utcnow(), list(stream.outputs().values())
    )
    await turn()
    segment.async_add_part(Part(1, True, b""), 3.8 if finished else 0)
    await turn()
    return segment


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_play_waits_until_steady(
    hass: HomeAssistant, small: KestrelSmallCamera, played: list[ServiceCall]
) -> None:
    """A display gets a cold stream once its third segment has a part, and a running one at once."""
    playing = await play(hass)
    assert workers() == 1
    await read(small.stream, 0)
    await read(small.stream, 1)
    third = Segment(2, b"", 0, dt_util.utcnow(), list(small.stream.outputs().values()))
    await turn()
    assert not playing.done()
    assert not played

    third.async_add_part(Part(1, True, b""), 0)
    await playing
    assert len(played) == 1

    await (await play(hass))
    assert len(played) == 2


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_play_waits_no_longer_than_its_limit(
    hass: HomeAssistant, small: KestrelSmallCamera, played: list[ServiceCall]
) -> None:
    """A stream that's slow to start is played anyway, and keeps running."""
    with patch("custom_components.kestrel.camera.LONGEST_WAIT", 0.05):
        playing = await play(hass)
        await read(small.stream, 0)
        assert not playing.done()
        await playing
    assert len(played) == 1
    assert workers() == 1


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_only_a_player_waits(
    hass: HomeAssistant, small: KestrelSmallCamera, played: list[ServiceCall]
) -> None:
    """A recording would miss its start, a preload holds up others and a voice assistant gives up."""
    async with asyncio.timeout(5):
        with patch.object(Stream, "async_record", autospec=True) as record:
            await hass.services.async_call(
                "camera",
                "record",
                {"entity_id": SMALL, "filename": "front.mp4"},
                blocking=True,
            )
        record.assert_awaited_once()
        assert workers() == 0

        settings = await get_dynamic_camera_stream_settings(hass, SMALL)
        settings.preload_stream = True
        hass.bus.async_fire(EVENT_HOMEASSISTANT_STARTED)
        await settle(hass)
        assert workers() == 1
        settings.preload_stream = False

        assert await async_request_stream(hass, SMALL, "hls")


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
@pytest.mark.parametrize("prepared", [False, True])
@pytest.mark.parametrize("gone", ["reload", "off", "server", "small stream", "caller"])
async def test_play_stops_waiting(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    kestrel: MagicMock,
    played: list[ServiceCall],
    *,
    gone: str,
    prepared: bool,
) -> None:
    """The wait ends with the camera, its server or its caller, and leaves nothing running."""
    if prepared:
        await prepare(hass)
    playing = await play(hass)
    assert not playing.done()
    assert workers() == 1

    if gone == "caller":
        playing.cancel()
    elif gone == "reload":
        await hass.config_entries.async_reload(config_entry.entry_id)
    else:
        if gone == "server":
            kestrel.server.side_effect = KestrelConnectionError("gone")
        else:
            camera = replace(SMALL_CAMERA, enabled=False) if gone == "off" else CAMERA
            kestrel.cameras.return_value = [camera, MOVER]
        await config_entry.runtime_data.coordinator.async_refresh()
    async with asyncio.timeout(5):
        with pytest.raises(
            asyncio.CancelledError if gone == "caller" else HomeAssistantError
        ):
            await playing
    await settle(hass)
    assert not played
    # One made ready is for whoever asks next
    assert workers() == (1 if prepared and gone == "caller" else 0)


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_play_while_others_stop(
    hass: HomeAssistant, small: KestrelSmallCamera, played: list[ServiceCall]
) -> None:
    """A display still waiting keeps the stream when another gives up and when its ready time ends."""
    await prepare(hass)
    playing, leaving = await play(hass), await play(hass)
    leaving.cancel()
    await turn()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=61))
    await turn()
    assert small._ready is None
    assert workers() == 1

    await read(small.stream, 0)
    await read(small.stream, 1)
    await read(small.stream, 2, finished=False)
    await playing
    assert len(played) == 1


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
@pytest.mark.parametrize(
    "missing",
    [
        "homeassistant.components.camera.helper.async_stream_endpoint_url",
        "homeassistant.components.stream.core.StreamOutput.get_segments",
    ],
)
async def test_play_without_waiting(
    hass: HomeAssistant,
    small: KestrelSmallCamera,
    played: list[ServiceCall],
    caplog: pytest.LogCaptureFixture,
    missing: str,
) -> None:
    """A Home Assistant with no way to tell when to play says so once, and plays at once."""
    with patch(missing, new=None):
        async with asyncio.timeout(5):
            await (await play(hass))
            await (await play(hass))
    assert len(played) == 2
    assert workers() == 1
    assert caplog.text.count("Can't tell when") == 1


async def test_ptz_move(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """Moving a camera sends the move, then stops it."""
    await setup_integration(hass, config_entry)
    await hass.services.async_call(
        DOMAIN,
        "ptz_move",
        {"entity_id": "camera.drive_wide", "pan": 0.5, "seconds": 0.1},
        blocking=True,
    )
    assert kestrel.steer.await_args_list[0].args == (
        "hub/2",
        {"_tag": "Move", "pan": 0.5, "tilt": 0},
    )
    assert kestrel.steer.await_args_list[-1].args == ("hub/2", {"_tag": "Stop"})


async def test_ptz_move_that_fails(
    hass: HomeAssistant,
    config_entry: MockConfigEntry,
    kestrel: MagicMock,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A move the server refuses says so, and a stop it refuses is logged."""
    await setup_integration(hass, config_entry)
    kestrel.steer.side_effect = KestrelConnectionError("refused")
    with pytest.raises(HomeAssistantError) as error:
        await hass.services.async_call(
            DOMAIN,
            "ptz_move",
            {"entity_id": "camera.drive_wide", "tilt": -0.5},
            blocking=True,
        )
    assert error.value.translation_key == "command_failed"
    assert "Couldn't stop hub/2 moving" in caplog.text


async def test_camera_without_live_video(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """A camera with no live view has no stream and no still."""
    kestrel.cameras.return_value = [replace(CAMERA, live=None)]
    await setup_integration(hass, config_entry)

    assert await async_get_stream_source(hass, "camera.front") is None
    with pytest.raises(HomeAssistantError):
        await async_get_image(hass, "camera.front")

    sent: list[Any] = []
    camera = get_camera_from_entity_id(hass, "camera.front")
    await camera.async_handle_async_webrtc_offer("offer", "session", sent.append)
    assert [message.code for message in sent] == ["no_live_video"]


async def test_still_that_fails(
    hass: HomeAssistant, config_entry: MockConfigEntry, kestrel: MagicMock
) -> None:
    """A still the server can't send leaves the camera without an image."""
    await setup_integration(hass, config_entry)
    kestrel.still.side_effect = KestrelConnectionError("down")
    with pytest.raises(HomeAssistantError):
        await async_get_image(hass, "camera.drive_wide")


async def test_webrtc(hass: HomeAssistant, config_entry: MockConfigEntry) -> None:
    """A WebRTC offer plays the view's main stream from go2rtc, passing its answer, candidates and errors back."""
    await setup_integration(hass, config_entry)
    sent: list[Any] = []

    async def start(offer, on_answer, on_candidate, on_error) -> None:
        on_answer("answer")
        on_candidate("candidate:1")
        on_error("gone")

    session = MagicMock()
    session.start = AsyncMock(side_effect=start)
    session.candidate = AsyncMock()
    session.close = AsyncMock()
    camera = get_camera_from_entity_id(hass, "camera.drive_tele")
    with patch(
        "custom_components.kestrel.camera.WebRtcSession", return_value=session
    ) as opened:
        await camera.async_handle_async_webrtc_offer("offer", "one", sent.append)
    assert opened.call_args.args[1] == "hub_2_tele"
    assert isinstance(sent[0], WebRTCAnswer)
    assert sent[0].answer == "answer"
    assert isinstance(sent[1], WebRTCCandidate)
    assert sent[1].candidate.candidate == "candidate:1"
    assert isinstance(sent[2], WebRTCError)

    await camera.async_on_webrtc_candidate("one", RTCIceCandidateInit("candidate:2"))
    session.candidate.assert_awaited_once_with("candidate:2")
    await camera.async_on_webrtc_candidate("other", RTCIceCandidateInit("candidate:3"))

    camera.close_webrtc_session("one")
    await hass.async_block_till_done()
    session.close.assert_awaited_once()

    with patch("custom_components.kestrel.camera.WebRtcSession", return_value=session):
        await camera.async_handle_async_webrtc_offer("offer", "two", sent.append)
    await hass.config_entries.async_unload(config_entry.entry_id)
    await hass.async_block_till_done()
    assert session.close.await_count == 2


async def test_webrtc_that_fails(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    """A stream go2rtc can't start says so."""
    await setup_integration(hass, config_entry)
    sent: list[Any] = []
    session = MagicMock()
    session.start = AsyncMock(side_effect=KestrelConnectionError("down"))
    camera = get_camera_from_entity_id(hass, "camera.front")
    with patch("custom_components.kestrel.camera.WebRtcSession", return_value=session):
        await camera.async_handle_async_webrtc_offer("offer", "one", sent.append)
    assert [message.code for message in sent] == ["cannot_connect"]
    camera.close_webrtc_session("one")


async def test_ptz_move_a_fixed_camera(
    hass: HomeAssistant, config_entry: MockConfigEntry
) -> None:
    """A camera that can't pan or tilt can't be moved."""
    await setup_integration(hass, config_entry)
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            DOMAIN,
            "ptz_move",
            {"entity_id": "camera.front", "pan": 0.5},
            blocking=True,
        )

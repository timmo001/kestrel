"""Tests for following Kestrel's live events."""

import asyncio
from collections.abc import AsyncIterator, Callable
from dataclasses import replace
import logging
from unittest.mock import MagicMock, patch

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from kestrelconnector import AuthenticationError, CameraEvent, KestrelConnectionError
import pytest

from custom_components.kestrel.detections import Detections, follow, signal_event

PERSON = CameraEvent(
    source="swann",
    camera="swann/1",
    kind="person",
    active=True,
    time=None,
    received_at="2026-12-03T20:00:00Z",
)


async def test_alarm_input_is_sensed_and_other_kinds_are_passed_on(
    hass: HomeAssistant,
) -> None:
    """An alarm input gets a sensor like a detection; a disk alarm, with no camera, is only passed on."""
    detections = Detections(hass, "entry")
    detections.connected = True
    passed: list[CameraEvent | None] = []

    @callback
    def seen(event: CameraEvent | None) -> None:
        passed.append(event)

    async_dispatcher_connect(hass, signal_event("entry"), seen)

    alarm = replace(PERSON, kind="alarm input")
    disk = replace(PERSON, camera=None, kind="disk alarm")
    detections.handle(alarm)
    detections.handle(disk)

    assert detections.kinds_of("swann/1") == ["motion", "alarm input"]
    assert detections.active == {("swann/1", "alarm input"): True}
    assert passed == [alarm, disk]


async def test_a_dropped_stream_forgets_what_was_seen(hass: HomeAssistant) -> None:
    """A detection that started before the stream dropped doesn't stay on, as its end may be missed."""
    detections = Detections(hass, "entry")
    drop = asyncio.Event()
    seen = asyncio.Event()

    async def stream(
        client: object, opened: Callable[[], None]
    ) -> AsyncIterator[CameraEvent]:
        opened()
        yield PERSON
        seen.set()
        await drop.wait()
        raise KestrelConnectionError("dropped")

    connected = MagicMock()
    with patch("custom_components.kestrel.detections.events", stream):
        task = asyncio.create_task(
            follow(MagicMock(), detections, connected, MagicMock())
        )
        await seen.wait()
        assert detections.connected
        assert detections.active == {("swann/1", "person"): True}
        connected.assert_called_once()

        drop.set()
        for _ in range(10):
            if not detections.connected:
                break
            await asyncio.sleep(0)
        assert not detections.connected
        assert detections.active == {}
        task.cancel()


async def test_live_events_coming_back_are_logged_once(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    """Failing to connect logs nothing; a drop is logged once, and so is their coming back."""
    caplog.set_level(logging.INFO)
    detections = Detections(hass, "entry")
    tries = 0
    back = asyncio.Event()

    async def stream(
        client: object, opened: Callable[[], None]
    ) -> AsyncIterator[CameraEvent]:
        nonlocal tries
        tries += 1
        if tries == 1:
            raise KestrelConnectionError("refused")
        opened()
        if tries == 2:
            raise KestrelConnectionError("dropped")
        back.set()
        yield PERSON
        await asyncio.Event().wait()

    with (
        patch("custom_components.kestrel.detections.events", stream),
        patch("custom_components.kestrel.detections.EVENTS_RETRY", (0,)),
    ):
        task = asyncio.create_task(
            follow(MagicMock(), detections, MagicMock(), MagicMock())
        )
        await back.wait()
        task.cancel()

    assert detections.connected
    assert caplog.text.count("Live events from Kestrel stopped, so") == 1
    assert caplog.text.count("Live events from Kestrel are back") == 1


async def test_refused_live_events_ask_to_pair_again(hass: HomeAssistant) -> None:
    """Live events refusing the device's token stop following and ask to pair again."""
    detections = Detections(hass, "entry")

    async def stream(
        client: object, opened: Callable[[], None]
    ) -> AsyncIterator[CameraEvent]:
        opened()
        yield PERSON
        raise AuthenticationError("refused")

    auth_failed = MagicMock()
    with patch("custom_components.kestrel.detections.events", stream):
        await follow(MagicMock(), detections, MagicMock(), auth_failed)

    auth_failed.assert_called_once()
    assert not detections.connected
    assert detections.active == {}

"""Tests for following Kestrel's live events."""

import asyncio
from collections.abc import AsyncIterator, Callable
from unittest.mock import MagicMock, patch

from homeassistant.core import HomeAssistant
from kestrelconnector import CameraEvent, KestrelConnectionError

from custom_components.kestrel.detections import Detections, follow

PERSON = CameraEvent(
    source="swann",
    camera="swann/1",
    kind="person",
    active=True,
    time=None,
    received_at="2026-12-03T20:00:00Z",
)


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

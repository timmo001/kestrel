"""Tests for the recordings in the media browser and the view that plays them."""

from http import HTTPStatus
from unittest.mock import AsyncMock, MagicMock

from aiohttp import ClientError
from homeassistant.components.media_source import (
    URI_SCHEME,
    Unresolvable,
    async_browse_media,
    async_resolve_media,
)
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component
from kestrelconnector import KestrelConnectionError, NotFoundError
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.typing import ClientSessionGenerator

from custom_components.kestrel.const import DOMAIN

from .conftest import RECORDING, setup_integration

pytestmark = [
    pytest.mark.usefixtures("kestrel"),
    pytest.mark.freeze_time("2026-12-03 12:00:00"),
]

ROOT = f"{URI_SCHEME}{DOMAIN}"


@pytest.fixture
async def loaded(hass: HomeAssistant, config_entry: MockConfigEntry) -> MockConfigEntry:
    """Set up the media source and a loaded Kestrel server."""
    assert await async_setup_component(hass, "media_source", {})
    await setup_integration(hass, config_entry)
    return config_entry


async def test_browse(
    hass: HomeAssistant, loaded: MockConfigEntry, kestrel: MagicMock
) -> None:
    """One server opens on its cameras that record, then each camera's days, newest first, then a day's recordings."""
    root = await async_browse_media(hass, ROOT)
    assert root.title == "Kestrel"
    assert [child.identifier for child in root.children] == [
        f"camera|{loaded.entry_id}|hub/1"
    ]

    camera = await async_browse_media(hass, f"{ROOT}/camera|{loaded.entry_id}|hub/1")
    assert camera.title == "Front"
    assert [child.title for child in camera.children] == ["2026-12-02", "2026-11-30"]
    assert [call.args for call in kestrel.days.await_args_list] == [
        ("2026-12", "hub/1"),
        ("2026-11", "hub/1"),
        ("2026-10", "hub/1"),
    ]

    day = await async_browse_media(
        hass, f"{ROOT}/day|{loaded.entry_id}|hub/1|2026-12-02"
    )
    kestrel.recordings.assert_awaited_once_with("hub/1", "2026-12-02")
    [recording] = day.children
    assert recording.title == "22:24 to 22:25, motion"
    assert recording.can_play
    assert recording.identifier == (
        f"rec|{loaded.entry_id}|hub/1|{RECORDING.begin}|{RECORDING.end}"
    )


async def test_browse_more_than_one_server(
    hass: HomeAssistant, loaded: MockConfigEntry
) -> None:
    """With two servers, the top lists each of them."""
    second = MockConfigEntry(
        domain=DOMAIN,
        title="Second",
        unique_id="second",
        data=dict(loaded.data),
    )
    await setup_integration(hass, second)

    root = await async_browse_media(hass, ROOT)
    assert [child.title for child in root.children] == ["Kestrel", "Second"]

    server = await async_browse_media(hass, f"{ROOT}/server|{second.entry_id}")
    assert server.title == "Second"
    assert [child.title for child in server.children] == ["Front"]


async def test_browse_failures(
    hass: HomeAssistant, loaded: MockConfigEntry, kestrel: MagicMock
) -> None:
    """Unknown items, servers that aren't loaded and a server that can't be reached can't be browsed."""
    with pytest.raises(Unresolvable):
        await async_browse_media(hass, f"{ROOT}/nonsense")
    with pytest.raises(Unresolvable):
        await async_browse_media(hass, f"{ROOT}/server|missing")

    kestrel.recordings.side_effect = KestrelConnectionError("down")
    with pytest.raises(Unresolvable, match="down"):
        await async_browse_media(hass, f"{ROOT}/day|{loaded.entry_id}|hub/1|2026-12-02")


async def test_resolve(hass: HomeAssistant, loaded: MockConfigEntry) -> None:
    """A recording plays from the video view, with its times in the path."""
    media = await async_resolve_media(
        hass,
        f"{ROOT}/rec|{loaded.entry_id}|hub/1|{RECORDING.begin}|{RECORDING.end}",
        None,
    )
    assert media.mime_type == "video/mp4"
    assert media.url == (
        f"/api/kestrel/{loaded.entry_id}/video/hub/1/20261202T222431/20261202T222510"
    )

    with pytest.raises(Unresolvable):
        await async_resolve_media(hass, f"{ROOT}/rec|{loaded.entry_id}|hub/1", None)
    with pytest.raises(Unresolvable):
        await async_resolve_media(
            hass, f"{ROOT}/rec|missing|hub/1|{RECORDING.begin}|{RECORDING.end}", None
        )


def upstream(*chunks: bytes | Exception) -> MagicMock:
    """Return a server response that sends `chunks`, or stops with an error."""

    async def iter_chunked(_: int):
        for chunk in chunks:
            if isinstance(chunk, Exception):
                raise chunk
            yield chunk

    response = MagicMock()
    response.content.iter_chunked = iter_chunked
    return response


async def test_video(
    hass: HomeAssistant,
    loaded: MockConfigEntry,
    kestrel: MagicMock,
    hass_client: ClientSessionGenerator,
) -> None:
    """The view streams the server's MP4 through, then lets the server's response go."""
    response = upstream(b"ftyp", b"moov")
    kestrel.video = AsyncMock(return_value=response)
    client = await hass_client()

    reply = await client.get(
        f"/api/kestrel/{loaded.entry_id}/video/hub/1/20261202T222431/20261202T222510"
    )
    assert reply.status == HTTPStatus.OK
    assert reply.content_type == "video/mp4"
    assert await reply.read() == b"ftypmoov"
    kestrel.video.assert_awaited_once_with(
        "hub/1", "2026-12-02T22:24:31", "2026-12-02T22:25:10"
    )
    response.release.assert_called_once()


async def test_video_that_stops(
    hass: HomeAssistant,
    loaded: MockConfigEntry,
    kestrel: MagicMock,
    hass_client: ClientSessionGenerator,
) -> None:
    """A recording the server stops sending ends what was sent, and still lets go."""
    response = upstream(b"ftyp", ClientError("gone"))
    kestrel.video = AsyncMock(return_value=response)
    client = await hass_client()

    reply = await client.get(
        f"/api/kestrel/{loaded.entry_id}/video/hub/1/20261202T222431/20261202T222510"
    )
    assert await reply.read() == b"ftyp"
    response.release.assert_called_once()


@pytest.mark.parametrize(
    "path",
    [
        "{entry}/video/hub/1/20261202T222431/2026-12-02",
        "missing/video/hub/1/20261202T222431/20261202T222510",
        "{entry}/video/hub/9/20261202T222431/20261202T222510",
    ],
)
async def test_video_not_found(
    hass: HomeAssistant,
    loaded: MockConfigEntry,
    kestrel: MagicMock,
    hass_client: ClientSessionGenerator,
    path: str,
) -> None:
    """Bad times, an unknown server and a recording the server doesn't have aren't found."""
    kestrel.video = AsyncMock(side_effect=NotFoundError("no recording"))
    client = await hass_client()

    reply = await client.get(f"/api/kestrel/{path.format(entry=loaded.entry_id)}")
    assert reply.status == HTTPStatus.NOT_FOUND

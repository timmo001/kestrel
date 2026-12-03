"""Fixtures for the Kestrel tests."""

import asyncio
from collections.abc import AsyncIterator, Callable, Generator
from unittest.mock import AsyncMock, MagicMock, patch

from homeassistant.const import CONF_TOKEN, CONF_URL
from homeassistant.core import HomeAssistant
from kestrelconnector import (
    Camera,
    CameraEvent,
    CameraState,
    Details,
    Device,
    LiveStreams,
    Paired,
    RecordedDay,
    Recording,
    ServerInfo,
    SourceInfo,
    Storage,
    Usage,
)
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.kestrel.const import CONF_DEVICE, DOMAIN

URL = "http://192.0.2.10:7380"
SERVER = ServerInfo(id="server-id", name="Kestrel", version="0.7.1", rtsp=7383)
PAIRED = Paired(
    device=Device(
        id="device-id",
        name="Home Assistant",
        kind="home-assistant",
        paired_at="2026-12-03T20:00:00Z",
        last_seen=None,
    ),
    server=SERVER,
    token="paired-token",
)

SOURCE = SourceInfo(
    id="hub",
    kind="reolink",
    name="Hub",
    connected=True,
    error=None,
    details=True,
    uploads=False,
)
DETAILS = Details(
    clock=None,
    facts={"Name": "Hub", "Model": "Home Hub", "Firmware": "v3.3", "Hardware": "H1"},
    storage=(Storage(name="Disk 1", state="Normal", ok=True),),
    cameras=(CameraState(camera="hub/1", signal=True, recording="on", motion=False),),
)
CAMERA = Camera(
    id="hub/1",
    source="hub",
    name="Front",
    label=None,
    signal=True,
    enabled=True,
    live=LiveStreams(main="hub_1_main", sub="hub_1_sub", sound=False),
    views=(),
    ptz=None,
    picture=None,
    still=False,
    recordings=True,
    events=True,
)
USAGE = Usage(memory=200_000_000, cpu=1.5, hold_up=None)
DAYS = {
    "2026-12": [RecordedDay(date="2026-12-02", reasons=("motion",))],
    "2026-11": [RecordedDay(date="2026-11-30", reasons=("motion",))],
}
RECORDING = Recording(
    camera="hub/1",
    begin="2026-12-02T22:24:31",
    end="2026-12-02T22:25:10",
    reasons=("motion",),
    bytes=1_000_000,
    playable=True,
)


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations: None) -> None:
    """Load the integration from custom_components."""


@pytest.fixture
def mock_client() -> Generator[MagicMock]:
    """Replace the client the config flow uses."""
    client = MagicMock()
    client.server = AsyncMock(return_value=SERVER)
    client.pair = AsyncMock(return_value=PAIRED)
    client.sources = AsyncMock(return_value=[])
    with patch(
        "custom_components.kestrel.config_flow.KestrelClient", return_value=client
    ):
        yield client


@pytest.fixture
def mock_setup_entry() -> Generator[AsyncMock]:
    """Leave out setting up the entry, which the flow tests don't need."""
    with patch(
        "custom_components.kestrel.async_setup_entry", return_value=True
    ) as setup:
        yield setup


@pytest.fixture
def config_entry() -> MockConfigEntry:
    """Return a server paired as Home Assistant."""
    return MockConfigEntry(
        domain=DOMAIN,
        title=SERVER.name,
        unique_id=SERVER.id,
        data={CONF_URL: URL, CONF_TOKEN: "paired-token", CONF_DEVICE: "device-id"},
    )


@pytest.fixture
def live_events() -> Generator[asyncio.Queue[CameraEvent | Exception]]:
    """Live events to send the integration: an exception ends the stream with it."""
    queue: asyncio.Queue[CameraEvent | Exception] = asyncio.Queue()

    async def stream(
        client: object, opened: Callable[[], None] | None = None
    ) -> AsyncIterator[CameraEvent]:
        if opened is not None:
            opened()
        while True:
            item = await queue.get()
            if isinstance(item, Exception):
                raise item
            yield item

    with patch("custom_components.kestrel.detections.events", stream):
        yield queue


@pytest.fixture
def kestrel(live_events: asyncio.Queue) -> Generator[MagicMock]:
    """Replace the client the integration uses with a server of one Reolink hub and its camera."""
    client = MagicMock()
    client.server = AsyncMock(return_value=SERVER)
    client.sources = AsyncMock(return_value=[SOURCE])
    client.cameras = AsyncMock(return_value=[CAMERA])
    client.attention = AsyncMock(return_value=[])
    client.details = AsyncMock(return_value=DETAILS)
    client.jobs = AsyncMock(return_value=[])
    client.usage = AsyncMock(return_value=USAGE)
    client.days = AsyncMock(side_effect=lambda month, camera=None: DAYS.get(month, []))
    client.recordings = AsyncMock(return_value=[RECORDING])
    client.rtsp_url = MagicMock(return_value="rtsp://192.0.2.10:7383/hub_1_main")
    with patch("custom_components.kestrel.KestrelClient", return_value=client):
        yield client


async def setup_integration(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    """Add the entry and set it up."""
    entry.add_to_hass(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

"""Fixtures for the Kestrel tests."""

import asyncio
from collections.abc import AsyncIterator, Callable, Generator
from unittest.mock import AsyncMock, MagicMock, PropertyMock, patch

from homeassistant.const import CONF_TOKEN, CONF_URL
from homeassistant.core import HomeAssistant
from kestrelconnector import (
    Camera,
    CameraEvent,
    CameraState,
    CameraStatus,
    CameraView,
    Details,
    Device,
    DiskUsage,
    Job,
    LightState,
    LiveStreams,
    Paired,
    PictureControls,
    PictureState,
    PtzControls,
    PtzPreset,
    PtzState,
    RecordedDay,
    Recording,
    ServerInfo,
    SourceInfo,
    StatusValue,
    Storage,
    UploadCheck,
    UploadState,
    Usage,
)
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.syrupy import HomeAssistantSnapshotExtension
from syrupy.assertion import SnapshotAssertion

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
    uploads=True,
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
MOVER = Camera(
    id="hub/2",
    source="hub",
    name="TrackMix",
    label="Drive",
    signal=True,
    enabled=True,
    live=LiveStreams(main="hub_2_main", sub=None, sound=True),
    views=(
        CameraView(
            key="main",
            name="Wide",
            live=LiveStreams(main="hub_2_main", sub=None, sound=True),
            zoom=False,
        ),
        CameraView(
            key="tele",
            name="Tele",
            live=LiveStreams(main="hub_2_tele", sub=None, sound=True),
            zoom=True,
        ),
    ),
    ptz=PtzControls(
        pan=True, tilt=True, zoom=True, presets=True, home=True, tracking=True
    ),
    picture=PictureControls(settings=("brightness", "contrast"), reset=True),
    still=True,
    recordings=False,
    events=False,
    light=True,
    status=True,
)
STATUS = CameraStatus(
    values={
        "state": StatusValue("State", "state", "running"),
        "progress": StatusValue("Progress", "percent", 64),
        "time_left": StatusValue("Time left", "duration", 2520),
        "layer": StatusValue("Layer", "text", "84 of 130"),
    }
)
PTZ = PtzState(
    zoom=0.25,
    presets=(PtzPreset(id=1, name="Gate"), PtzPreset(id=2, name="Door")),
    tracking=True,
)
PICTURE = PictureState(values={"brightness": 0.5, "contrast": 0.42})
UPLOADS = UploadState(on=True, last="2026-12-03T21:00:00Z")
JOB = Job(
    id="record-hub-1",
    kind="record",
    name="Record Front",
    state="running",
    detail="Recording",
    since="2026-12-03T20:00:00Z",
    last_run=None,
    last_error=None,
)
USAGE = Usage(
    memory=200_000_000,
    cpu=1.5,
    hold_up=None,
    disk=DiskUsage(
        total=1_000_000_000_000,
        free=400_000_000_000,
        recordings=500_000_000_000,
        allowed=None,
    ),
)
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
PERSON = CameraEvent(
    source="hub",
    camera="hub/1",
    kind="person",
    active=True,
    time="2026-12-03T22:24:31",
    received_at="2026-12-03T22:24:32Z",
)


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations: None) -> None:
    """Load the integration from custom_components."""


@pytest.fixture
def snapshot(snapshot: SnapshotAssertion) -> SnapshotAssertion:
    """Return snapshots in Home Assistant's form, without the ids and times that change each run."""
    return snapshot.use_extension(HomeAssistantSnapshotExtension)


@pytest.fixture
def entity_registry_enabled_by_default() -> Generator[None]:
    """Turn on every entity, including those that start off."""
    with patch(
        "homeassistant.helpers.entity.Entity.entity_registry_enabled_default",
        new_callable=PropertyMock,
        return_value=True,
    ):
        yield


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
    """Replace the client the integration uses with a server of one Reolink hub and two cameras."""
    client = MagicMock()
    client.server = AsyncMock(return_value=SERVER)
    client.sources = AsyncMock(return_value=[SOURCE])
    client.cameras = AsyncMock(return_value=[CAMERA, MOVER])
    client.attention = AsyncMock(return_value=[])
    client.details = AsyncMock(return_value=DETAILS)
    client.uploads = AsyncMock(return_value=UPLOADS)
    client.jobs = AsyncMock(return_value=[JOB])
    client.usage = AsyncMock(return_value=USAGE)
    client.ptz = AsyncMock(return_value=PTZ)
    client.picture = AsyncMock(return_value=PICTURE)
    client.light = AsyncMock(return_value=LightState(on=True))
    client.set_light = AsyncMock(side_effect=lambda camera, on: LightState(on=on))
    client.camera_status = AsyncMock(return_value=STATUS)
    client.steer = AsyncMock(return_value=None)
    client.adjust = AsyncMock(return_value=PICTURE)
    client.set_enabled = AsyncMock(return_value=None)
    client.set_uploads = AsyncMock(
        side_effect=lambda source, on: UploadCheck(on=on, tested=True, message="Done")
    )
    client.still = AsyncMock(return_value=b"still")
    client.frame = AsyncMock(return_value=b"frame")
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


async def settle(hass: HomeAssistant) -> None:
    """Let the live events task take what was sent, then let Home Assistant catch up."""
    for _ in range(5):
        await asyncio.sleep(0)
    await hass.async_block_till_done()

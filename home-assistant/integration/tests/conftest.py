"""Fixtures for the Kestrel tests."""

from collections.abc import Generator
from unittest.mock import AsyncMock, MagicMock, patch

from kestrelconnector import Device, Paired, ServerInfo
import pytest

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

"""Tests for the Kestrel config flow: the ways someone sets it up once, and can't easily try again if they break."""

from ipaddress import ip_address
from unittest.mock import AsyncMock, MagicMock

from homeassistant.config_entries import SOURCE_HASSIO, SOURCE_USER, SOURCE_ZEROCONF
from homeassistant.const import CONF_HOST, CONF_TOKEN, CONF_URL
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers.service_info.hassio import HassioServiceInfo
from homeassistant.helpers.service_info.zeroconf import ZeroconfServiceInfo
from kestrelconnector import AuthenticationError
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.kestrel.config_flow import server_url
from custom_components.kestrel.const import CONF_CODE, CONF_DEVICE, DOMAIN

from .conftest import SERVER, URL

pytestmark = pytest.mark.usefixtures("mock_setup_entry")

ZEROCONF = ZeroconfServiceInfo(
    ip_address=ip_address("192.0.2.10"),
    ip_addresses=[ip_address("192.0.2.10")],
    hostname="kestrel.local.",
    name="Kestrel._kestrel._tcp.local.",
    port=7380,
    type="_kestrel._tcp.local.",
    properties={"id": SERVER.id, "version": SERVER.version},
)

HASSIO = HassioServiceInfo(
    config={
        CONF_URL: "http://127.0.0.1:7380",
        "id": SERVER.id,
        CONF_DEVICE: "app-device",
        CONF_TOKEN: "app-token",
    },
    name="Kestrel",
    slug="kestrel",
    uuid="1234",
)


@pytest.mark.parametrize(
    ("typed", "expected"),
    [
        ("192.0.2.10", "http://192.0.2.10:7380"),
        ("kestrel.local:7390", "http://kestrel.local:7390"),
        (" https://nvr.example.com/ ", "https://nvr.example.com:7380"),
    ],
)
def test_server_url(typed: str, expected: str) -> None:
    """An address is read however it's typed, on Kestrel's port unless it says another."""
    assert server_url(typed) == expected


async def test_user_then_pair(hass: HomeAssistant, mock_client: MagicMock) -> None:
    """An address, then a code, makes an entry signed in as the paired device."""
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.10"}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "pair"

    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: " ABCD-EFGH "}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == SERVER.name
    assert result["result"].unique_id == SERVER.id
    assert result["data"] == {
        CONF_URL: URL,
        CONF_TOKEN: "paired-token",
        CONF_DEVICE: "device-id",
    }
    mock_client.pair.assert_awaited_once_with("ABCD-EFGH", "Home Assistant")


async def test_wrong_code(hass: HomeAssistant, mock_client: MagicMock) -> None:
    """A wrong code says so and lets you try another."""
    mock_client.pair = AsyncMock(side_effect=AuthenticationError("refused"))
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.10"}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "0000-0000"}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {CONF_CODE: "invalid_code"}


async def test_zeroconf_updates_a_known_server(
    hass: HomeAssistant, mock_client: MagicMock
) -> None:
    """A server already added that turns up at a new address keeps its entry, at the new address."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        unique_id=SERVER.id,
        data={
            CONF_URL: "http://192.0.2.99:7380",
            CONF_TOKEN: "token",
            CONF_DEVICE: "device-id",
        },
    )
    entry.add_to_hass(hass)

    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_ZEROCONF}, data=ZEROCONF
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "already_configured"
    assert entry.data[CONF_URL] == URL


async def test_hassio_needs_no_code(
    hass: HomeAssistant, mock_client: MagicMock
) -> None:
    """The Kestrel app's discovery makes an entry with the app's own pairing."""
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_HASSIO}, data=HASSIO
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "hassio_confirm"

    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"] == {
        CONF_URL: "http://127.0.0.1:7380",
        CONF_TOKEN: "app-token",
        CONF_DEVICE: "app-device",
    }
    mock_client.pair.assert_not_awaited()

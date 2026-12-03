"""Tests for the Kestrel config flow: the ways someone sets it up once, and can't easily try again if they break."""

from dataclasses import replace
from ipaddress import ip_address
from unittest.mock import MagicMock

from homeassistant.config_entries import SOURCE_HASSIO, SOURCE_USER, SOURCE_ZEROCONF
from homeassistant.const import CONF_HOST, CONF_TOKEN, CONF_URL
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers.service_info.hassio import HassioServiceInfo
from homeassistant.helpers.service_info.zeroconf import ZeroconfServiceInfo
from kestrelconnector import AuthenticationError, KestrelConnectionError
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
    mock_client.pair.side_effect = AuthenticationError("refused")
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

    mock_client.pair.side_effect = None
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "ABCD-EFGH"}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["result"].unique_id == SERVER.id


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


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (KestrelConnectionError("refused"), "cannot_connect"),
        (RuntimeError("boom"), "unknown"),
    ],
)
async def test_user_unreachable_then_found(
    hass: HomeAssistant, mock_client: MagicMock, error: Exception, reason: str
) -> None:
    """An address with no server there says so, and the next try goes on to pairing."""
    mock_client.server.side_effect = error
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.10"}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": reason}

    mock_client.server.side_effect = None
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.10"}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "ABCD-EFGH"}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (KestrelConnectionError("refused"), "cannot_connect"),
        (RuntimeError("boom"), "unknown"),
    ],
)
async def test_pair_fails_then_pairs(
    hass: HomeAssistant, mock_client: MagicMock, error: Exception, reason: str
) -> None:
    """Pairing that fails other than on the code says so, and the next try pairs."""
    mock_client.pair.side_effect = error
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.10"}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "ABCD-EFGH"}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": reason}

    mock_client.pair.side_effect = None
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "ABCD-EFGH"}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY


async def test_user_already_added(
    hass: HomeAssistant, mock_client: MagicMock, config_entry: MockConfigEntry
) -> None:
    """A server already added stops the flow before pairing."""
    config_entry.add_to_hass(hass)
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.10"}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "already_configured"
    mock_client.pair.assert_not_awaited()


async def test_zeroconf_then_pair(hass: HomeAssistant, mock_client: MagicMock) -> None:
    """A server found on the network goes straight to pairing, named for the server."""
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_ZEROCONF}, data=ZEROCONF
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "pair"

    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "ABCD-EFGH"}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"][CONF_URL] == URL


async def test_zeroconf_ipv6(hass: HomeAssistant, mock_client: MagicMock) -> None:
    """A server found at an IPv6 address gets it in brackets."""
    found = replace(
        ZEROCONF,
        ip_address=ip_address("2001:db8::10"),
        ip_addresses=[ip_address("2001:db8::10")],
    )
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_ZEROCONF}, data=found
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "ABCD-EFGH"}
    )
    assert result["data"][CONF_URL] == "http://[2001:db8::10]:7380"


async def test_zeroconf_without_id(hass: HomeAssistant, mock_client: MagicMock) -> None:
    """Something announcing itself as Kestrel without an id isn't one."""
    result = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": SOURCE_ZEROCONF},
        data=replace(ZEROCONF, properties={}),
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "not_kestrel"


async def test_zeroconf_unreachable(
    hass: HomeAssistant, mock_client: MagicMock
) -> None:
    """A server found but not answering stops the flow."""
    mock_client.server.side_effect = KestrelConnectionError("refused")
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_ZEROCONF}, data=ZEROCONF
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "cannot_connect"


async def test_hassio_pairing_expired(
    hass: HomeAssistant, mock_client: MagicMock
) -> None:
    """The app's pairing that the server no longer takes stops the flow, saying to restart the app."""
    mock_client.sources.side_effect = AuthenticationError("unpaired")
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_HASSIO}, data=HASSIO
    )
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "app_pairing_expired"


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (KestrelConnectionError("refused"), "cannot_connect"),
        (RuntimeError("boom"), "unknown"),
    ],
)
async def test_hassio_unreachable_then_added(
    hass: HomeAssistant, mock_client: MagicMock, error: Exception, reason: str
) -> None:
    """The app's server not answering says so, and the next try adds it."""
    mock_client.server.side_effect = error
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_HASSIO}, data=HASSIO
    )
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": reason}

    mock_client.server.side_effect = None
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY


async def test_hassio_mends_a_known_server(
    hass: HomeAssistant, mock_client: MagicMock, config_entry: MockConfigEntry
) -> None:
    """The app's discovery of a server already added gives it the app's address and pairing."""
    config_entry.add_to_hass(hass)
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_HASSIO}, data=HASSIO
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "already_configured"
    assert config_entry.data == {
        CONF_URL: "http://127.0.0.1:7380",
        CONF_TOKEN: "app-token",
        CONF_DEVICE: "app-device",
    }


async def test_reauth(
    hass: HomeAssistant, mock_client: MagicMock, config_entry: MockConfigEntry
) -> None:
    """Pairing again with a wrong code, then a right one, signs the entry in as the new device."""
    config_entry.add_to_hass(hass)
    result = await config_entry.start_reauth_flow(hass)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "reauth_confirm"

    mock_client.pair.side_effect = AuthenticationError("refused")
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "0000-0000"}
    )
    assert result["errors"] == {CONF_CODE: "invalid_code"}

    mock_client.pair.side_effect = None
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "ABCD-EFGH"}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reauth_successful"
    assert config_entry.data[CONF_TOKEN] == "paired-token"


async def test_reauth_unreachable_then_paired(
    hass: HomeAssistant, mock_client: MagicMock, config_entry: MockConfigEntry
) -> None:
    """A server that doesn't answer while pairing again says so, and the next try pairs."""
    config_entry.add_to_hass(hass)
    result = await config_entry.start_reauth_flow(hass)

    mock_client.server.side_effect = KestrelConnectionError("refused")
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "ABCD-EFGH"}
    )
    assert result["errors"] == {"base": "cannot_connect"}
    mock_client.pair.assert_not_awaited()

    mock_client.server.side_effect = None
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "ABCD-EFGH"}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reauth_successful"


async def test_reauth_with_another_server(
    hass: HomeAssistant, mock_client: MagicMock, config_entry: MockConfigEntry
) -> None:
    """A different server at the entry's address isn't paired with."""
    config_entry.add_to_hass(hass)
    mock_client.server.return_value = replace(SERVER, id="other-server")
    result = await config_entry.start_reauth_flow(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_CODE: "ABCD-EFGH"}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "wrong_server"
    mock_client.pair.assert_not_awaited()


async def test_reconfigure(
    hass: HomeAssistant, mock_client: MagicMock, config_entry: MockConfigEntry
) -> None:
    """A new address that doesn't answer says so, and one that does is saved."""
    config_entry.add_to_hass(hass)
    result = await config_entry.start_reconfigure_flow(hass)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "reconfigure"

    mock_client.server.side_effect = KestrelConnectionError("refused")
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.20"}
    )
    assert result["errors"] == {"base": "cannot_connect"}

    mock_client.server.side_effect = None
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.20"}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"
    assert config_entry.data[CONF_URL] == "http://192.0.2.20:7380"


async def test_reconfigure_to_another_server(
    hass: HomeAssistant, mock_client: MagicMock, config_entry: MockConfigEntry
) -> None:
    """An address with a different server there is refused."""
    config_entry.add_to_hass(hass)
    mock_client.server.return_value = replace(SERVER, id="other-server")
    result = await config_entry.start_reconfigure_flow(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HOST: "192.0.2.20"}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "wrong_server"
    assert config_entry.data[CONF_URL] == URL

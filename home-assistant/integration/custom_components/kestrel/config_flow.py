"""Config flow for Kestrel: find a server, then pair with it as Home Assistant.

A server is found by its address, over zeroconf, or through the Supervisor
when Kestrel runs as the Home Assistant app, which pairs Home Assistant for
us. Otherwise it pairs with a one-time code from Kestrel's Devices page.
The server's id is the entry's unique id, so one server found two ways is
one entry.
"""

from collections.abc import Mapping
from typing import Any, override

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
from homeassistant.const import CONF_HOST, CONF_TOKEN, CONF_URL
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import TextSelector
from homeassistant.helpers.service_info.hassio import HassioServiceInfo
from homeassistant.helpers.service_info.zeroconf import ZeroconfServiceInfo
from kestrelconnector import (
    DEFAULT_PORT,
    AuthenticationError,
    KestrelClient,
    KestrelError,
    ServerInfo,
)
import probatio
from yarl import URL

from .const import CONF_CODE, CONF_DEVICE, DOMAIN, LOGGER, PAIRED_NAME

STEP_USER_SCHEMA = probatio.Schema({probatio.Required(CONF_HOST): TextSelector()})
STEP_PAIR_SCHEMA = probatio.Schema({probatio.Required(CONF_CODE): TextSelector()})


def server_url(host: str) -> str:
    """Return a server's address from what was typed: a host, a host and port, or a whole address."""
    text = host.strip().rstrip("/")
    if "://" not in text:
        text = f"http://{text}"
    url = URL(text)
    if url.explicit_port is None:
        url = url.with_port(DEFAULT_PORT)
    return str(url.with_path("").with_query(None).with_fragment(None)).rstrip("/")


class KestrelConfigFlow(ConfigFlow, domain=DOMAIN):
    """Find a Kestrel server and pair with it."""

    VERSION = 1

    _url: str
    _server: ServerInfo
    _discovery: HassioServiceInfo

    async def _async_find(self, url: str) -> dict[str, str]:
        """Read the server at `url`, returning the form errors."""
        client = KestrelClient(url, async_get_clientsession(self.hass))
        try:
            self._server = await client.server()
        except KestrelError:
            return {"base": "cannot_connect"}
        except Exception:
            LOGGER.exception("Unexpected exception")
            return {"base": "unknown"}
        self._url = url
        return {}

    async def _async_pair(self, code: str) -> tuple[dict[str, str], dict[str, str]]:
        """Pair with the found server, returning the entry data or the form errors."""
        client = KestrelClient(self._url, async_get_clientsession(self.hass))
        try:
            paired = await client.pair(code.strip(), PAIRED_NAME)
        except AuthenticationError:
            return {}, {CONF_CODE: "invalid_code"}
        except KestrelError:
            return {}, {"base": "cannot_connect"}
        except Exception:
            LOGGER.exception("Unexpected exception")
            return {}, {"base": "unknown"}
        return {
            CONF_URL: self._url,
            CONF_TOKEN: paired.token,
            CONF_DEVICE: paired.device.id,
        }, {}

    @override
    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Find a server by its address."""
        errors: dict[str, str] = {}
        if user_input is not None:
            errors = await self._async_find(server_url(user_input[CONF_HOST]))
            if not errors:
                await self.async_set_unique_id(self._server.id)
                self._abort_if_unique_id_configured(updates={CONF_URL: self._url})
                return await self.async_step_pair()

        return self.async_show_form(
            step_id="user", data_schema=STEP_USER_SCHEMA, errors=errors
        )

    @override
    async def async_step_zeroconf(
        self, discovery_info: ZeroconfServiceInfo
    ) -> ConfigFlowResult:
        """Find a server that announced itself on the network."""
        server_id = discovery_info.properties.get("id")
        if not server_id:
            return self.async_abort(reason="not_kestrel")
        host = discovery_info.host
        if ":" in host:
            host = f"[{host}]"
        url = f"http://{host}:{discovery_info.port or DEFAULT_PORT}"

        await self.async_set_unique_id(server_id)
        self._abort_if_unique_id_configured(updates={CONF_URL: url})

        if errors := await self._async_find(url):
            return self.async_abort(reason=errors["base"])
        self.context["title_placeholders"] = {"name": self._server.name}
        return await self.async_step_pair()

    @override
    async def async_step_hassio(
        self, discovery_info: HassioServiceInfo
    ) -> ConfigFlowResult:
        """Take the Kestrel app, which pairs Home Assistant itself."""
        config = discovery_info.config
        await self.async_set_unique_id(config["id"])
        # The app's token mends an entry whose device was removed in Kestrel
        self._abort_if_unique_id_configured(
            updates={
                CONF_URL: config[CONF_URL],
                CONF_TOKEN: config[CONF_TOKEN],
                CONF_DEVICE: config[CONF_DEVICE],
            }
        )
        self._discovery = discovery_info
        self.context.update(
            {
                "title_placeholders": {"name": discovery_info.name},
                "configuration_url": (
                    f"homeassistant://config/app/{discovery_info.slug}/info"
                ),
            }
        )
        return await self.async_step_hassio_confirm()

    async def async_step_hassio_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Add the Kestrel app's server."""
        errors: dict[str, str] = {}
        config = self._discovery.config
        if user_input is not None:
            client = KestrelClient(
                config[CONF_URL], async_get_clientsession(self.hass), config[CONF_TOKEN]
            )
            try:
                server = await client.server()
                await client.sources()
            except AuthenticationError:
                return self.async_abort(reason="app_pairing_expired")
            except KestrelError:
                errors["base"] = "cannot_connect"
            except Exception:
                LOGGER.exception("Unexpected exception")
                errors["base"] = "unknown"
            else:
                return self.async_create_entry(
                    title=server.name,
                    data={
                        CONF_URL: config[CONF_URL],
                        CONF_TOKEN: config[CONF_TOKEN],
                        CONF_DEVICE: config[CONF_DEVICE],
                    },
                )

        return self.async_show_form(
            step_id="hassio_confirm",
            description_placeholders={"app": self._discovery.name},
            errors=errors,
        )

    async def async_step_pair(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Pair with a one-time code from Kestrel's Devices page."""
        errors: dict[str, str] = {}
        if user_input is not None:
            data, errors = await self._async_pair(user_input[CONF_CODE])
            if not errors:
                return self.async_create_entry(title=self._server.name, data=data)

        return self.async_show_form(
            step_id="pair",
            data_schema=STEP_PAIR_SCHEMA,
            description_placeholders={"name": self._server.name, "url": self._url},
            errors=errors,
        )

    async def async_step_reauth(
        self, entry_data: Mapping[str, Any]
    ) -> ConfigFlowResult:
        """Pair again when the server stops taking the token, such as after the device was removed."""
        self._url = entry_data[CONF_URL]
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Pair again with a new code, with the same server."""
        errors: dict[str, str] = {}
        entry = self._get_reauth_entry()
        if user_input is not None:
            errors = await self._async_find(self._url)
            if not errors:
                await self.async_set_unique_id(self._server.id)
                self._abort_if_unique_id_mismatch(reason="wrong_server")
                data, errors = await self._async_pair(user_input[CONF_CODE])
                if not errors:
                    return self.async_update_reload_and_abort(entry, data=data)

        return self.async_show_form(
            step_id="reauth_confirm",
            data_schema=STEP_PAIR_SCHEMA,
            description_placeholders={"name": entry.title, "url": self._url},
            errors=errors,
        )

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Change the server's address, such as after it moved."""
        errors: dict[str, str] = {}
        entry = self._get_reconfigure_entry()
        if user_input is not None:
            errors = await self._async_find(server_url(user_input[CONF_HOST]))
            if not errors:
                await self.async_set_unique_id(self._server.id)
                self._abort_if_unique_id_mismatch(reason="wrong_server")
                return self.async_update_reload_and_abort(
                    entry, data_updates={CONF_URL: self._url}
                )

        return self.async_show_form(
            step_id="reconfigure",
            data_schema=self.add_suggested_values_to_schema(
                STEP_USER_SCHEMA, {CONF_HOST: entry.data[CONF_URL]}
            ),
            errors=errors,
        )

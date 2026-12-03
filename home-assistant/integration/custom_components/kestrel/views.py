"""Serves a camera's recordings to Home Assistant's players, from the server, signed in as Home Assistant.

The media source hands players this view's address. Home Assistant signs it
when it resolves the media, so a cast device can fetch it too, and the view
streams the server's MP4 through as it arrives.
"""

import re
from typing import TYPE_CHECKING

from aiohttp import ClientError, web
from homeassistant.components.http import HomeAssistantView
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from kestrelconnector import KestrelError

from .const import DOMAIN, LOGGER

if TYPE_CHECKING:
    from . import KestrelConfigEntry

CHUNK = 64 * 1024


def _compact(local: str) -> str:
    """Return a source's time with only its digits and the T, such as `20261111T222431`."""
    return local.replace("-", "").replace(":", "")


def _local(compact: str) -> str | None:
    """Return a compact time as the source's time again, such as `2026-11-11T22:24:31`."""
    if not re.fullmatch(r"\d{8}T\d{6}", compact):
        return None
    day, _, time = compact.partition("T")
    return f"{day[:4]}-{day[4:6]}-{day[6:]}T{time[:2]}:{time[2:4]}:{time[4:]}"


def video_url(entry_id: str, camera: str, begin: str, end: str) -> str:
    """Return the address a recording plays from.

    The times are in the path, as Home Assistant only signs an address
    without a query, and signing lets a cast device fetch it.
    """
    return f"/api/{DOMAIN}/{entry_id}/video/{camera}/{_compact(begin)}/{_compact(end)}"


class KestrelVideoView(HomeAssistantView):
    """A camera's recording between two times, as MP4."""

    requires_auth = True
    url = "/api/kestrel/{entry_id}/video/{source}/{camera}/{begin}/{end}"
    name = "api:kestrel:video"

    def __init__(self, hass: HomeAssistant) -> None:
        """Serve recordings from every Kestrel entry."""
        self.hass = hass

    async def get(
        self,
        request: web.Request,
        *,
        entry_id: str,
        source: str,
        camera: str,
        begin: str,
        end: str,
    ) -> web.StreamResponse:
        """Stream the recording through as it arrives."""
        entry: KestrelConfigEntry | None = self.hass.config_entries.async_get_entry(
            entry_id
        )
        start = _local(begin)
        until = _local(end)
        if (
            entry is None
            or entry.domain != DOMAIN
            or entry.state is not ConfigEntryState.LOADED
            or start is None
            or until is None
        ):
            raise web.HTTPNotFound

        try:
            upstream = await entry.runtime_data.client.video(
                f"{source}/{camera}", start, until
            )
        except KestrelError as error:
            LOGGER.debug("No recording of %s/%s: %s", source, camera, error)
            raise web.HTTPNotFound from error

        response = web.StreamResponse(headers={"Content-Type": "video/mp4"})
        try:
            await response.prepare(request)
            async for chunk in upstream.content.iter_chunked(CHUNK):
                await response.write(chunk)
        except (ClientError, ConnectionResetError) as error:
            LOGGER.debug("A recording of %s/%s stopped: %s", source, camera, error)
        finally:
            upstream.release()
        return response

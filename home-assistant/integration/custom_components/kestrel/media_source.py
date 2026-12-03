"""Each camera's recordings in Home Assistant's media browser, from the server rather than a shared folder.

It browses by server, camera, day and recording. The days come from the
server's list of days that camera recorded this month and the two before.
"""

from datetime import date, timedelta
from typing import TYPE_CHECKING, override

from homeassistant.components.media_player import MediaClass, MediaType
from homeassistant.components.media_source import (
    BrowseMediaSource,
    MediaSource,
    MediaSourceItem,
    PlayMedia,
    Unresolvable,
)
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from kestrelconnector import KestrelError, Recording

from .const import DOMAIN
from .views import video_url

if TYPE_CHECKING:
    from . import KestrelConfigEntry

MONTHS = 3
"""How many months back the days are listed."""


async def async_get_media_source(hass: HomeAssistant) -> KestrelMediaSource:
    """Set up the recordings media source."""
    return KestrelMediaSource(hass)


def _months(today: date) -> list[str]:
    """Return this month and the ones before it, newest first, such as `2026-12`."""
    months: list[str] = []
    day = today.replace(day=1)
    for _ in range(MONTHS):
        months.append(f"{day.year:04d}-{day.month:02d}")
        day = (day - timedelta(days=1)).replace(day=1)
    return months


def _time(local: str) -> str:
    """Return the time of day of a source's time, such as `22:24`."""
    return local.partition("T")[2][:5]


class KestrelMediaSource(MediaSource):
    """Kestrel's recordings."""

    name = "Kestrel"

    def __init__(self, hass: HomeAssistant) -> None:
        """Browse every loaded Kestrel server."""
        super().__init__(DOMAIN)
        self.hass = hass

    def _entry(self, entry_id: str) -> KestrelConfigEntry:
        entry: KestrelConfigEntry | None = self.hass.config_entries.async_get_entry(
            entry_id
        )
        if (
            entry is None
            or entry.domain != DOMAIN
            or not hasattr(entry, "runtime_data")
        ):
            raise Unresolvable(
                translation_domain=DOMAIN, translation_key="server_not_loaded"
            )
        return entry

    @override
    async def async_resolve_media(self, item: MediaSourceItem) -> PlayMedia:
        """Return a recording's address."""
        parts = (item.identifier or "").split("|")
        if len(parts) != 5 or parts[0] != "rec":
            raise Unresolvable(
                translation_domain=DOMAIN,
                translation_key="unknown_media",
                translation_placeholders={"identifier": str(item.identifier)},
            )
        _, entry_id, camera, begin, end = parts
        self._entry(entry_id)
        return PlayMedia(video_url(entry_id, camera, begin, end), "video/mp4")

    @override
    async def async_browse_media(self, item: MediaSourceItem) -> BrowseMediaSource:
        """Browse servers, cameras, days and recordings."""
        parts = (item.identifier or "").split("|")
        try:
            match parts:
                case [""]:
                    return self._root()
                case ["server", entry_id]:
                    return self._server(entry_id)
                case ["camera", entry_id, camera]:
                    return await self._camera(entry_id, camera)
                case ["day", entry_id, camera, day]:
                    return await self._day(entry_id, camera, day)
        except KestrelError as error:
            raise Unresolvable(
                translation_domain=DOMAIN,
                translation_key="cannot_connect",
                translation_placeholders={"error": str(error)},
            ) from error
        raise Unresolvable(
            translation_domain=DOMAIN,
            translation_key="unknown_media",
            translation_placeholders={"identifier": str(item.identifier)},
        )

    def _folder(
        self, identifier: str, title: str, children: list[BrowseMediaSource]
    ) -> BrowseMediaSource:
        return BrowseMediaSource(
            domain=DOMAIN,
            identifier=identifier,
            media_class=MediaClass.DIRECTORY,
            media_content_type=MediaType.PLAYLIST,
            title=title,
            can_play=False,
            can_expand=True,
            children=children,
            children_media_class=MediaClass.DIRECTORY,
        )

    def _root(self) -> BrowseMediaSource:
        entries = self.hass.config_entries.async_loaded_entries(DOMAIN)
        if len(entries) == 1:
            return self._server(entries[0].entry_id, root=True)
        return self._folder(
            "",
            "Kestrel",
            [
                self._folder(f"server|{entry.entry_id}", entry.title, [])
                for entry in entries
            ],
        )

    def _server(self, entry_id: str, *, root: bool = False) -> BrowseMediaSource:
        entry = self._entry(entry_id)
        cameras = [
            camera
            for camera in entry.runtime_data.coordinator.data.cameras.values()
            if camera.recordings
        ]
        return self._folder(
            "" if root else f"server|{entry_id}",
            "Kestrel" if root else entry.title,
            [
                self._folder(f"camera|{entry_id}|{camera.id}", camera.title, [])
                for camera in cameras
            ],
        )

    async def _camera(self, entry_id: str, camera_id: str) -> BrowseMediaSource:
        entry = self._entry(entry_id)
        data = entry.runtime_data
        camera = data.coordinator.data.cameras.get(camera_id)
        days: list[str] = []
        for month in _months(dt_util.now().date()):
            days.extend(
                sorted(
                    (day.date for day in await data.client.days(month, camera_id)),
                    reverse=True,
                )
            )
        return self._folder(
            f"camera|{entry_id}|{camera_id}",
            camera.title if camera is not None else camera_id,
            [
                self._folder(f"day|{entry_id}|{camera_id}|{day}", day, [])
                for day in days
            ],
        )

    async def _day(self, entry_id: str, camera_id: str, day: str) -> BrowseMediaSource:
        entry = self._entry(entry_id)
        recordings = await entry.runtime_data.client.recordings(camera_id, day)
        return self._folder(
            f"day|{entry_id}|{camera_id}|{day}",
            day,
            [
                self._recording(entry_id, camera_id, recording)
                for recording in sorted(
                    recordings, key=lambda each: each.begin, reverse=True
                )
            ],
        )

    def _recording(
        self, entry_id: str, camera_id: str, recording: Recording
    ) -> BrowseMediaSource:
        reasons = ", ".join(recording.reasons)
        title = f"{_time(recording.begin)} to {_time(recording.end)}"
        if reasons:
            title = f"{title}, {reasons}"
        return BrowseMediaSource(
            domain=DOMAIN,
            identifier=f"rec|{entry_id}|{camera_id}|{recording.begin}|{recording.end}",
            media_class=MediaClass.VIDEO,
            media_content_type="video/mp4",
            title=title,
            can_play=recording.playable,
            can_expand=False,
        )

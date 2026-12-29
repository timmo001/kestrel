"""The client for a Kestrel server's HTTP API, as a paired device.

It signs in with the device's token as a bearer token. It never sends
`X-Kestrel-Version`, so the server lets it in whatever its version: read
`ServerInfo.version` from `server()` to check it's new enough.
"""

from collections.abc import Mapping
from typing import Any
from urllib.parse import quote, urlsplit

from aiohttp import ClientError, ClientResponse, ClientSession, ClientTimeout

from .exceptions import (
    AuthenticationError,
    BadRequestError,
    KestrelConnectionError,
    NotFoundError,
    NotSupportedError,
    UnavailableError,
)
from .models import (
    Attention,
    Camera,
    CameraStatus,
    Details,
    Job,
    LightState,
    Paired,
    PictureState,
    PtzState,
    RecordedDay,
    Recording,
    ServerInfo,
    SourceInfo,
    UploadCheck,
    UploadState,
    Usage,
)

DEFAULT_PORT = 7380
"""The port a Kestrel server listens on unless it's told otherwise."""

TIMEOUT = 20
"""How long a request may take, in seconds. Streams run as long as they're read."""


class KestrelClient:
    """Talks to one Kestrel server as a paired device."""

    def __init__(
        self,
        url: str,
        session: ClientSession,
        token: str | None = None,
    ) -> None:
        """Talk to the server at `url`, such as `http://192.0.2.10:7380`, with a device's token once it has one."""
        self._url = url.rstrip("/")
        self._session = session
        self._token = token

    @property
    def url(self) -> str:
        """The server's address."""
        return self._url

    @property
    def session(self) -> ClientSession:
        """The HTTP session requests go through."""
        return self._session

    @property
    def headers(self) -> dict[str, str]:
        """The headers every request sends: the token, where there is one."""
        if self._token is None:
            return {}
        return {"Authorization": f"Bearer {self._token}"}

    async def open(
        self,
        method: str,
        path: str,
        *,
        params: Mapping[str, str] | None = None,
        json: Any = None,
        timeout: float | None = TIMEOUT,
        headers: Mapping[str, str] | None = None,
    ) -> ClientResponse:
        """Send a request and return its response unread, once it says it worked.

        Release the response when done with it. A failure raises the error
        that matches the server's answer.
        """
        try:
            response = await self._session.request(
                method,
                f"{self._url}{path}",
                params=params,
                json=json,
                headers={**self.headers, **(headers or {})},
                timeout=ClientTimeout(total=timeout, sock_connect=TIMEOUT),
            )
        except (ClientError, TimeoutError) as error:
            raise KestrelConnectionError(
                f"Can't reach Kestrel at {self._url}: {error}"
            ) from error

        if response.status < 400:
            return response

        try:
            body: Any = await response.json(content_type=None)
        except TimeoutError, ClientError, ValueError:
            body = None
        finally:
            response.release()

        tag = body.get("_tag") if isinstance(body, dict) else None
        message = (
            body.get("message") if isinstance(body, dict) else None
        ) or f"Kestrel answered {response.status} to {method} {path}"

        if response.status in (401, 403):
            raise AuthenticationError(message)
        if response.status == 400:
            raise BadRequestError(message)
        if response.status == 404:
            if tag == "NotSupported":
                raise NotSupportedError(message)
            raise NotFoundError(message)
        if response.status == 503:
            raise UnavailableError(message)
        raise KestrelConnectionError(message)

    async def _json(
        self,
        method: str,
        path: str,
        *,
        params: Mapping[str, str] | None = None,
        json: Any = None,
    ) -> Any:
        """Send a request and return its JSON, or `None` when it has none."""
        response = await self.open(method, path, params=params, json=json)
        try:
            if response.status == 204:
                return None
            return await response.json()
        except (ClientError, ValueError) as error:
            raise KestrelConnectionError(
                f"Kestrel sent something unexpected for {method} {path}"
            ) from error
        finally:
            response.release()

    async def _bytes(self, path: str, params: Mapping[str, str] | None = None) -> bytes:
        """Send a GET and return its body."""
        response = await self.open("GET", path, params=params)
        try:
            return await response.read()
        except ClientError as error:
            raise KestrelConnectionError(f"Kestrel stopped sending {path}") from error
        finally:
            response.release()

    async def server(self) -> ServerInfo:
        """The server's id, name, version and RTSP port. Needs no token."""
        return ServerInfo.from_dict(await self._json("GET", "/api/devices/server"))

    async def pair(self, code: str, name: str) -> Paired:
        """Trade a one-time code from Kestrel's Devices page for this device's own token.

        The code works once, for five minutes. Use the returned token from
        then on, as `KestrelClient(url, session, token)`.
        """
        return Paired.from_dict(
            await self._json(
                "POST",
                "/api/devices/pair",
                json={"code": code, "name": name, "kind": "home-assistant"},
            )
        )

    async def cameras(self) -> list[Camera]:
        """Every camera and what it can do. A source that isn't connected leaves its cameras out."""
        return [
            Camera.from_dict(each) for each in await self._json("GET", "/api/cameras")
        ]

    async def sources(self) -> list[SourceInfo]:
        """Every source, with whether it's connected."""
        return [
            SourceInfo.from_dict(each)
            for each in await self._json("GET", "/api/sources")
        ]

    async def details(self, source: str) -> Details:
        """What a source shows about itself, for one with `details`."""
        return Details.from_dict(
            await self._json("GET", f"/api/sources/{quote(source)}/details")
        )

    async def attention(self) -> list[Attention]:
        """What needs you, across every source."""
        return [
            Attention.from_dict(each)
            for each in await self._json("GET", "/api/attention")
        ]

    async def jobs(self) -> list[Job]:
        """What the server does by itself, and how each job is getting on."""
        return [
            Job.from_dict(each)
            for each in await self._json("GET", "/api/activity/jobs")
        ]

    async def usage(self) -> Usage:
        """How much of the machine Kestrel uses now."""
        return Usage.from_dict(await self._json("GET", "/api/activity/usage"))

    async def ptz(self, camera: str) -> PtzState:
        """Where a camera's lens is zoomed, its presets and its tracking, for one that moves."""
        return PtzState.from_dict(await self._json("GET", f"/api/cameras/{camera}/ptz"))

    async def steer(self, camera: str, command: Mapping[str, Any]) -> None:
        """Tell a camera that moves what to do, such as `{"_tag": "Preset", "id": 1}`."""
        await self._json("POST", f"/api/cameras/{camera}/ptz", json=dict(command))

    async def picture(self, camera: str) -> PictureState:
        """A camera's picture settings now."""
        return PictureState.from_dict(
            await self._json("GET", f"/api/cameras/{camera}/picture")
        )

    async def adjust(self, camera: str, command: Mapping[str, Any]) -> PictureState:
        """Change some of a camera's picture settings, or put back its defaults with `{"_tag": "Reset"}`."""
        return PictureState.from_dict(
            await self._json(
                "POST", f"/api/cameras/{camera}/picture", json=dict(command)
            )
        )

    async def light(self, camera: str) -> LightState:
        """Whether a camera's light is on, for a camera with one."""
        return LightState.from_dict(
            await self._json("GET", f"/api/cameras/{camera}/light")
        )

    async def set_light(self, camera: str, on: bool) -> LightState:
        """Turn a camera's light on or off, and what it is once the camera reports it."""
        return LightState.from_dict(
            await self._json("POST", f"/api/cameras/{camera}/light", json={"on": on})
        )

    async def camera_status(self, camera: str) -> CameraStatus:
        """What a camera is busy with, such as a printer's print, for a camera that says."""
        return CameraStatus.from_dict(
            await self._json("GET", f"/api/cameras/{camera}/status")
        )

    async def uploads(self, source: str) -> UploadState:
        """Whether a source's cameras send their clips to Kestrel now."""
        return UploadState.from_dict(
            await self._json("GET", f"/api/sources/{quote(source)}/uploads")
        )

    async def set_uploads(self, source: str, on: bool) -> UploadCheck:
        """Point a source's cameras at Kestrel, or stop them sending."""
        return UploadCheck.from_dict(
            await self._json(
                "PUT", f"/api/sources/{quote(source)}/uploads", json={"on": on}
            )
        )

    async def set_enabled(self, camera: str, enabled: bool) -> None:
        """Turn a camera on or off, as the Settings page does.

        It reads the settings, changes only the cameras that are off, and
        saves them with the revision it read, so a newer save elsewhere
        refuses it rather than being undone.
        """
        settings = await self._json("GET", "/api/sources/settings")
        off = [each for each in settings.get("off", []) if each != camera]
        if not enabled:
            off.append(camera)
        await self._json("PUT", "/api/sources/settings", json={**settings, "off": off})

    async def still(self, camera: str) -> bytes:
        """A camera's still picture now, for one with `still`."""
        return await self._bytes(f"/api/cameras/{camera}/still")

    async def frame(self, stream: str) -> bytes:
        """A JPEG of a live stream now, by its go2rtc name, such as `swann_1_sub`."""
        return await self._bytes("/go2rtc/api/frame.jpeg", {"src": stream})

    async def days(self, month: str, camera: str | None = None) -> list[RecordedDay]:
        """The days with recordings in a month, such as `2026-11`, on any camera or on one.

        Older servers ignore `camera`, and list every camera's days.
        """
        params = (
            {"month": month} if camera is None else {"month": month, "camera": camera}
        )
        return [
            RecordedDay.from_dict(each)
            for each in await self._json("GET", "/api/recordings/days", params=params)
        ]

    async def recordings(self, camera: str, date: str) -> list[Recording]:
        """A camera's recordings on one day, such as `2026-11-11`."""
        return [
            Recording.from_dict(each)
            for each in await self._json(
                "GET", f"/api/cameras/{camera}/recordings", params={"date": date}
            )
        ]

    async def video(
        self, camera: str, begin: str, end: str, stream: str | None = None
    ) -> ClientResponse:
        """What a camera recorded between two times, as fragmented MP4, unread.

        Read it as it arrives and release it when done. `stream="sub"` sends
        the small sub stream.
        """
        params = {"begin": begin, "end": end}
        if stream is not None:
            params["stream"] = stream
        return await self.open(
            "GET", f"/api/cameras/{camera}/video", params=params, timeout=None
        )

    def rtsp_url(self, info: ServerInfo, device: str, stream: str) -> str | None:
        """A live stream's RTSP address, signed in as this device, or `None` when the server has no RTSP."""
        if info.rtsp is None or self._token is None:
            return None
        host = urlsplit(self._url).hostname
        if host is None:
            return None
        if ":" in host:
            host = f"[{host}]"
        login = f"{quote(device, safe='')}:{quote(self._token, safe='')}"
        return f"rtsp://{login}@{host}:{info.rtsp}/{quote(stream)}"

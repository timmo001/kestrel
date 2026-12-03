"""A WebRTC session with go2rtc on a Kestrel server, for a player such as Home Assistant's.

It speaks go2rtc's WebSocket protocol at `/go2rtc/api/ws`, as go2rtc's own
player does: it sends the offer, then hands back the answer and each of
go2rtc's candidates as they come, and sends the player's candidates on. The
WebSocket goes through the server's `/go2rtc/` proxy, signed in as the
paired device.
"""

import asyncio
from collections.abc import Callable
import contextlib
from typing import Any

from aiohttp import ClientError, ClientWebSocketResponse, WSMsgType

from .client import KestrelClient
from .exceptions import KestrelConnectionError


class WebRtcSession:
    """One player's WebRTC session with one live stream."""

    def __init__(self, client: KestrelClient, stream: str) -> None:
        """Play `stream`, by its go2rtc name, such as `swann_1`."""
        self._client = client
        self._stream = stream
        self._socket: ClientWebSocketResponse | None = None
        self._reading: asyncio.Task[None] | None = None

    async def start(
        self,
        offer: str,
        on_answer: Callable[[str], None],
        on_candidate: Callable[[str], None],
        on_error: Callable[[str], None],
    ) -> None:
        """Send the player's offer, then call back with go2rtc's answer, candidates and errors as they come."""
        url = f"{self._client.url.replace('http', 'ws', 1)}/go2rtc/api/ws"
        try:
            self._socket = await self._client.session.ws_connect(
                url,
                params={"src": self._stream},
                headers=self._client.headers,
                heartbeat=30,
            )
            await self._socket.send_json({"type": "webrtc/offer", "value": offer})
        except (ClientError, TimeoutError) as error:
            await self.close()
            raise KestrelConnectionError(
                f"Can't start live video of {self._stream}: {error}"
            ) from error

        self._reading = asyncio.create_task(
            self._read(self._socket, on_answer, on_candidate, on_error)
        )

    @staticmethod
    async def _read(
        socket: ClientWebSocketResponse,
        on_answer: Callable[[str], None],
        on_candidate: Callable[[str], None],
        on_error: Callable[[str], None],
    ) -> None:
        """Hand on what go2rtc sends until the socket closes."""
        async for message in socket:
            if message.type is not WSMsgType.TEXT:
                break
            try:
                data: Any = message.json()
            except ValueError:
                continue
            kind = data.get("type") if isinstance(data, dict) else None
            value = data.get("value") if isinstance(data, dict) else None
            if not isinstance(value, str):
                continue
            if kind == "webrtc/answer":
                on_answer(value)
            elif kind == "webrtc/candidate":
                on_candidate(value)
            elif kind == "error":
                on_error(value)

    async def candidate(self, candidate: str) -> None:
        """Send one of the player's candidates to go2rtc."""
        if self._socket is None or self._socket.closed:
            return
        with contextlib.suppress(ClientError, ConnectionResetError):
            await self._socket.send_json(
                {"type": "webrtc/candidate", "value": candidate}
            )

    async def close(self) -> None:
        """End the session."""
        if self._reading is not None:
            self._reading.cancel()
            self._reading = None
        if self._socket is not None:
            await self._socket.close()
            self._socket = None

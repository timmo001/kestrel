"""Events as the server sends them, live: `/api/events/live`, read as server-sent events."""

import codecs
from collections.abc import AsyncIterator, Callable
import json

from aiohttp import ClientError

from .client import KestrelClient
from .exceptions import KestrelConnectionError
from .models import CameraEvent


class EventReader:
    """Splits a server-sent event stream into each event's data, across however the text arrives."""

    def __init__(self) -> None:
        """Start with nothing read."""
        self._buffer = ""
        self._data: list[str] = []

    def feed(self, text: str) -> list[str]:
        """Take the next text that arrived, and return the data of each event it finished."""
        self._buffer += text
        done: list[str] = []
        while True:
            end = self._buffer.find("\n")
            if end == -1:
                return done
            line = self._buffer[:end].removesuffix("\r")
            self._buffer = self._buffer[end + 1 :]
            if line == "":
                if self._data:
                    done.append("\n".join(self._data))
                    self._data = []
            elif line.startswith("data:"):
                self._data.append(line[5:].removeprefix(" "))


async def events(
    client: KestrelClient, opened: Callable[[], None] | None = None
) -> AsyncIterator[CameraEvent]:
    """Each event as the server receives it, until the connection ends.

    It ends, rather than failing, when the server closes the stream, such as
    when it restarts: connect again to carry on. `opened` is called once the
    stream is open, before any event arrives.
    """
    response = await client.open(
        "GET",
        "/api/events/live",
        headers={"Accept": "text/event-stream"},
        timeout=None,
    )
    if opened is not None:
        opened()
    reader = EventReader()
    # A character can be split across chunks
    decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
    try:
        async for chunk in response.content.iter_any():
            for data in reader.feed(decoder.decode(chunk)):
                try:
                    yield CameraEvent.from_dict(json.loads(data))
                except ValueError, KeyError, TypeError:
                    continue
    except ClientError as error:
        raise KestrelConnectionError("Kestrel's events stopped") from error
    finally:
        response.release()

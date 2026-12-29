"""Checks what a camera is busy with against the API's shapes, including a server from before that, which must not lose its cameras."""

import asyncio
from typing import Any

from aiohttp import ClientSession, web
from aiohttp.test_utils import TestServer
import pytest

from kestrelconnector import (
    Camera,
    CameraStatus,
    KestrelClient,
    KestrelError,
    StatusValue,
)

CAMERA: dict[str, Any] = {
    "id": "printer/1",
    "source": "printer",
    "name": "Printer",
    "still": True,
    "recordings": True,
    "events": False,
}


def ask(reply: web.Response) -> CameraStatus:
    """What the client makes of this reply for a camera's status."""

    async def status(_: web.Request) -> web.Response:
        return reply

    async def run() -> CameraStatus:
        app = web.Application()
        app.router.add_get("/api/cameras/printer/1/status", status)
        async with TestServer(app) as server, ClientSession() as session:
            client = KestrelClient(str(server.make_url("/")), session)
            return await client.camera_status("printer/1")

    return asyncio.run(run())


def test_a_camera_says_whether_it_has_a_status() -> None:
    """The flag is read, and a server that leaves it out still gives its cameras."""
    assert Camera.from_dict({**CAMERA, "status": True}).status is True
    assert Camera.from_dict(CAMERA).status is False


def test_values_are_read_by_key() -> None:
    """Values keep their order, and one that doesn't apply is none."""
    found = ask(
        web.json_response(
            {
                "values": [
                    {
                        "key": "state",
                        "name": "State",
                        "kind": "state",
                        "value": "running",
                    },
                    {
                        "key": "time_left",
                        "name": "Time left",
                        "kind": "duration",
                        "value": None,
                    },
                ]
            }
        )
    )
    assert list(found.values.items()) == [
        ("state", StatusValue("State", "state", "running")),
        ("time_left", StatusValue("Time left", "duration", None)),
    ]


def test_a_camera_out_of_touch_fails() -> None:
    """A 503 is an error, not a status with nothing in it."""
    with pytest.raises(KestrelError):
        ask(
            web.json_response(
                {"_tag": "SourceUnavailable", "message": "can't be reached"},
                status=503,
            )
        )

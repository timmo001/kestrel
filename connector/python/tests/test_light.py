"""Checks a camera's light against the API's shapes, including a server from before lights, which must not lose its cameras."""

import asyncio
from typing import Any

from aiohttp import ClientSession, web
from aiohttp.test_utils import TestServer

from kestrelconnector import Camera, KestrelClient, LightState


def camera(controls: dict[str, Any]) -> Camera:
    """A camera as the API sends it, with these controls."""
    return Camera.from_dict(
        {
            "id": "printer/1",
            "source": "printer",
            "name": "Printer",
            "still": True,
            "recordings": True,
            "events": False,
            "controls": controls,
        }
    )


def test_a_camera_says_whether_it_has_a_light() -> None:
    """The flag is read from the controls."""
    assert camera({"ptz": None, "picture": None, "light": True}).light is True
    assert camera({"ptz": None, "picture": None, "light": False}).light is False


def test_an_older_server_has_no_lights() -> None:
    """A server that leaves controls.light out still gives its cameras, without lights."""
    assert camera({"ptz": None, "picture": None}).light is False


def test_a_light_is_read_and_switched() -> None:
    """Reading asks the camera's own path, and switching sends what to set and returns what the server confirms."""
    on = False
    sent: list[Any] = []

    async def read(_: web.Request) -> web.Response:
        return web.json_response({"on": on})

    async def switch(request: web.Request) -> web.Response:
        nonlocal on
        body = await request.json()
        sent.append(body)
        on = body["on"]
        return web.json_response({"on": on})

    async def run() -> list[LightState]:
        app = web.Application()
        app.router.add_get("/api/cameras/printer/1/light", read)
        app.router.add_post("/api/cameras/printer/1/light", switch)
        async with TestServer(app) as server, ClientSession() as session:
            client = KestrelClient(str(server.make_url("/")), session)
            return [
                await client.light("printer/1"),
                await client.set_light("printer/1", True),
                await client.light("printer/1"),
            ]

    assert asyncio.run(run()) == [LightState(False), LightState(True), LightState(True)]
    assert sent == [{"on": True}]

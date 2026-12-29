"""The shapes a Kestrel server's API sends, as it documents them at `/api/openapi.json`.

Each has `from_dict`, which reads the server's JSON. Times without a zone,
such as `2026-11-11T22:24:31`, are the source's own clock, kept as strings.
"""

from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True, slots=True)
class ServerInfo:
    """The server: an id that stays the same when its address changes, its name and version, and its RTSP port."""

    id: str
    name: str
    version: str
    rtsp: int | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ServerInfo:
        """Read it from the API."""
        return cls(
            id=data["id"],
            name=data["name"],
            version=data["version"],
            rtsp=data.get("rtsp"),
        )


@dataclass(frozen=True, slots=True)
class Device:
    """A device paired with the server."""

    id: str
    name: str
    kind: str
    paired_at: str
    last_seen: str | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Device:
        """Read it from the API."""
        return cls(
            id=data["id"],
            name=data["name"],
            kind=data["kind"],
            paired_at=data["pairedAt"],
            last_seen=data.get("lastSeen"),
        )


@dataclass(frozen=True, slots=True)
class Paired:
    """A device that just paired, with the token it signs in with from now on."""

    device: Device
    server: ServerInfo
    token: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Paired:
        """Read it from the API."""
        return cls(
            device=Device.from_dict(data["device"]),
            server=ServerInfo.from_dict(data["server"]),
            token=data["token"],
        )


@dataclass(frozen=True, slots=True)
class LiveStreams:
    """A camera's live streams, by their go2rtc names: the full one and the small sub stream.

    `small` is a copy of the sub stream for players that only take what they can
    decode, such as a smart display, or none where the server has no such stream.
    """

    main: str
    sub: str | None
    sound: bool
    small: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> LiveStreams:
        """Read it from the API."""
        return cls(
            main=data["main"],
            sub=data.get("sub"),
            sound=data["sound"],
            small=data.get("small"),
        )


@dataclass(frozen=True, slots=True)
class CameraView:
    """One of a camera's pictures, for a camera with more than one, such as a second lens."""

    key: str
    name: str
    live: LiveStreams
    zoom: bool

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> CameraView:
        """Read it from the API."""
        return cls(
            key=data["key"],
            name=data["name"],
            live=LiveStreams.from_dict(data["live"]),
            zoom=data["zoom"],
        )


@dataclass(frozen=True, slots=True)
class PtzControls:
    """Which ways a camera moves, and whether it zooms, has presets, a home and follows what it sees."""

    pan: bool
    tilt: bool
    zoom: bool
    presets: bool
    home: bool
    tracking: bool

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PtzControls:
        """Read it from the API."""
        return cls(
            pan=data["pan"],
            tilt=data["tilt"],
            zoom=data["zoom"],
            presets=data["presets"],
            home=data["home"],
            tracking=data["tracking"],
        )


PICTURE_SETTINGS = ("hue", "brightness", "contrast", "saturation", "sharpness")
"""The picture settings a camera can have, each a share of its range from 0 to 1."""


@dataclass(frozen=True, slots=True)
class PictureControls:
    """Which picture settings a camera lets you change, and whether it can put back its defaults."""

    settings: tuple[str, ...]
    reset: bool

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PictureControls:
        """Read it from the API."""
        return cls(
            settings=tuple(name for name in PICTURE_SETTINGS if data.get(name)),
            reset=data["reset"],
        )


@dataclass(frozen=True, slots=True)
class Camera:
    """A camera and what it can do."""

    id: str
    source: str
    name: str
    label: str | None
    signal: bool | None
    enabled: bool
    live: LiveStreams | None
    views: tuple[CameraView, ...]
    ptz: PtzControls | None
    picture: PictureControls | None
    still: bool
    recordings: bool
    events: bool
    light: bool = False
    status: bool = False

    @property
    def title(self) -> str:
        """The name you gave it, else its source's name for it."""
        return self.label or self.name

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Camera:
        """Read it from the API."""
        controls = data.get("controls") or {}
        return cls(
            id=data["id"],
            source=data["source"],
            name=data["name"],
            label=data.get("label"),
            signal=data.get("signal"),
            enabled=data.get("enabled", True),
            live=None
            if data.get("live") is None
            else LiveStreams.from_dict(data["live"]),
            views=tuple(CameraView.from_dict(view) for view in data.get("views", [])),
            ptz=None
            if controls.get("ptz") is None
            else PtzControls.from_dict(controls["ptz"]),
            picture=None
            if controls.get("picture") is None
            else PictureControls.from_dict(controls["picture"]),
            still=data["still"],
            recordings=data["recordings"],
            events=data["events"],
            light=controls.get("light", False),
            status=data.get("status", False),
        )


@dataclass(frozen=True, slots=True)
class SourceInfo:
    """A source, such as a recorder, with whether the server is connected to it."""

    id: str
    kind: str
    name: str
    connected: bool
    error: str | None
    details: bool
    uploads: bool

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SourceInfo:
        """Read it from the API."""
        connection = data["connection"]
        return cls(
            id=data["id"],
            kind=data["kind"],
            name=data["name"],
            connected=connection["connected"],
            error=connection.get("error"),
            details=data["details"],
            uploads=data["uploads"],
        )


@dataclass(frozen=True, slots=True)
class Storage:
    """A disk or card a source records to, its state in words and whether that's fine."""

    name: str
    state: str
    ok: bool


@dataclass(frozen=True, slots=True)
class CameraState:
    """A camera's state now, as its source sees it."""

    camera: str
    signal: bool | None
    recording: str
    motion: bool | None


@dataclass(frozen=True, slots=True)
class Details:
    """What a source shows about itself: labelled facts, its storage and each camera's state."""

    clock: str | None
    facts: dict[str, str]
    storage: tuple[Storage, ...]
    cameras: tuple[CameraState, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Details:
        """Read it from the API."""
        return cls(
            clock=data.get("clock"),
            facts={fact["label"]: fact["value"] for fact in data.get("facts", [])},
            storage=tuple(
                Storage(name=each["name"], state=each["state"], ok=each["ok"])
                for each in data.get("storage", [])
            ),
            cameras=tuple(
                CameraState(
                    camera=each["camera"],
                    signal=each.get("signal"),
                    recording=each["recording"],
                    motion=each.get("motion"),
                )
                for each in data.get("cameras", [])
            ),
        )


@dataclass(frozen=True, slots=True)
class Attention:
    """Something about a source that needs you: an alert, or a passive note."""

    source: str
    level: str
    kind: str
    message: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Attention:
        """Read it from the API."""
        return cls(
            source=data["source"],
            level=data["level"],
            kind=data["kind"],
            message=data["message"],
        )


DETECTIONS = ("motion", "PIR", "person", "vehicle", "animal")
"""The kinds of event that say something was seen, which start and end."""

SIGHTINGS = ("parcel", "doorbell")
"""The kinds of event that say something was seen once, which neither start nor end."""

EVENT_KINDS = (
    *DETECTIONS,
    *SIGHTINGS,
    "video loss",
    "alarm input",
    "disk alarm",
    "recording status",
    "disk status",
    "other",
)
"""Every kind of event a source reports. Disk events name no camera."""


@dataclass(frozen=True, slots=True)
class CameraEvent:
    """An event a source reported, such as motion starting on a camera."""

    source: str
    camera: str | None
    kind: str
    active: bool | None
    time: str | None
    received_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> CameraEvent:
        """Read it from the API."""
        return cls(
            source=data["source"],
            camera=data.get("camera"),
            kind=data["kind"],
            active=data.get("active"),
            time=data.get("time"),
            received_at=data["receivedAt"],
        )


@dataclass(frozen=True, slots=True)
class Recording:
    """One stretch a camera recorded, and why."""

    camera: str
    begin: str
    end: str
    reasons: tuple[str, ...]
    bytes: int | None
    playable: bool

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Recording:
        """Read it from the API."""
        return cls(
            camera=data["camera"],
            begin=data["begin"],
            end=data["end"],
            reasons=tuple(data.get("reasons", [])),
            bytes=data.get("bytes"),
            playable=data.get("playable", True),
        )


@dataclass(frozen=True, slots=True)
class RecordedDay:
    """A day with recordings on any camera, with every reason they were made."""

    date: str
    reasons: tuple[str, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RecordedDay:
        """Read it from the API."""
        return cls(date=data["date"], reasons=tuple(data.get("reasons", [])))


@dataclass(frozen=True, slots=True)
class PtzPreset:
    """A place a camera has been saved to look at."""

    id: int
    name: str


@dataclass(frozen=True, slots=True)
class PtzState:
    """Where a camera's lens is zoomed, its presets, and whether it's following what it sees."""

    zoom: float | None
    presets: tuple[PtzPreset, ...]
    tracking: bool | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PtzState:
        """Read it from the API."""
        tracking = data.get("tracking")
        return cls(
            zoom=data.get("zoom"),
            presets=tuple(
                PtzPreset(id=each["id"], name=each["name"])
                for each in data.get("presets", [])
            ),
            tracking=None if tracking is None else tracking["on"],
        )


@dataclass(frozen=True, slots=True)
class PictureState:
    """A camera's picture settings now, each a share of its range from 0 to 1."""

    values: dict[str, float]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PictureState:
        """Read it from the API."""
        return cls(
            values={
                name: data[name]
                for name in PICTURE_SETTINGS
                if data.get(name) is not None
            }
        )


@dataclass(frozen=True, slots=True)
class LightState:
    """Whether a camera's light is on."""

    on: bool

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> LightState:
        """Read it from the API."""
        return cls(on=data["on"])


@dataclass(frozen=True, slots=True)
class StatusValue:
    """One thing a camera says about what it's busy with, none while it doesn't apply."""

    name: str
    kind: str
    """`state`, `percent`, `duration` (in seconds) or `text`."""
    value: str | float | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> StatusValue:
        """Read it from the API."""
        return cls(name=data["name"], kind=data["kind"], value=data["value"])


@dataclass(frozen=True, slots=True)
class CameraStatus:
    """What a camera is busy with, by each value's key, the most telling first."""

    values: dict[str, StatusValue]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> CameraStatus:
        """Read it from the API."""
        return cls(
            values={each["key"]: StatusValue.from_dict(each) for each in data["values"]}
        )


@dataclass(frozen=True, slots=True)
class UploadState:
    """Whether a source's cameras send their clips to Kestrel now, and when the last came."""

    on: bool
    last: str | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> UploadState:
        """Read it from the API."""
        return cls(on=data["on"], last=data.get("last"))


@dataclass(frozen=True, slots=True)
class UploadCheck:
    """How turning clip uploads on or off went."""

    on: bool
    tested: bool | None
    message: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> UploadCheck:
        """Read it from the API."""
        return cls(on=data["on"], tested=data.get("tested"), message=data["message"])


@dataclass(frozen=True, slots=True)
class Job:
    """Work the server does by itself, such as copying recordings or recording a camera."""

    id: str
    kind: str
    name: str
    state: str
    detail: str
    since: str
    last_run: str | None
    last_error: str | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Job:
        """Read it from the API."""
        last_run = data.get("lastRun")
        last_error = data.get("lastError")
        return cls(
            id=data["id"],
            kind=data["kind"],
            name=data["name"],
            state=data["state"],
            detail=data["detail"],
            since=data["since"],
            last_run=None if last_run is None else last_run["at"],
            last_error=None if last_error is None else last_error["message"],
        )


@dataclass(frozen=True, slots=True)
class DiskUsage:
    """The disk the recordings folder is on: its size, what's free and what recordings take, in bytes."""

    total: int
    free: int
    recordings: int
    allowed: int | None


@dataclass(frozen=True, slots=True)
class Usage:
    """How much of the machine Kestrel uses now."""

    memory: int
    cpu: float
    hold_up: str | None
    disk: DiskUsage | None = field(default=None)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Usage:
        """Read it from the API."""
        disk = data.get("disk")
        return cls(
            memory=data["now"]["kestrelMemory"],
            cpu=data["now"]["kestrelCpu"],
            hold_up=data.get("holdUp"),
            disk=None
            if disk is None
            else DiskUsage(
                total=disk["total"],
                free=disk["free"],
                recordings=disk["recordings"],
                allowed=disk.get("allowed"),
            ),
        )

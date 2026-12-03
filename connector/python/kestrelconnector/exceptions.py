"""What can go wrong talking to a Kestrel server."""


class KestrelError(Exception):
    """Something went wrong talking to a Kestrel server."""


class KestrelConnectionError(KestrelError):
    """The server can't be reached, or answered in a way that isn't expected."""


class AuthenticationError(KestrelError):
    """The server turned the token or pairing code away (401 or 403)."""


class NotSupportedError(KestrelError):
    """The source or camera can't do what was asked (404 `NotSupported`)."""


class NotFoundError(KestrelError):
    """No source, camera or recording has that id (404)."""


class UnavailableError(KestrelError):
    """The source isn't connected yet (503 `SourceUnavailable`)."""


class BadRequestError(KestrelError):
    """The server refused what was sent (400), such as settings changed since they were read."""

"""Checks live events survive however the stream splits them, since a lost or garbled one leaves a sensor wrong with no error."""

from kestrelconnector import EventReader

EVENT = '{"source":"swann","camera":"swann/1","kind":"motion","active":true,"time":null,"receivedAt":"2026-12-03T20:00:00Z"}'


def test_an_event_split_across_chunks_comes_out_whole() -> None:
    """An event is only handed on once its blank line arrives, wherever the chunks break."""
    reader = EventReader()
    text = f"data: {EVENT}\r\n\r\ndata: {EVENT}\n\n"

    found: list[str] = []
    for at in range(0, len(text), 7):
        found.extend(reader.feed(text[at : at + 7]))

    assert found == [EVENT, EVENT]


def test_comments_and_other_fields_are_left_out() -> None:
    """Keep-alive comments and fields other than data don't become events."""
    reader = EventReader()

    assert reader.feed(f": keep-alive\n\nevent: message\ndata: {EVENT}\n\n") == [EVENT]

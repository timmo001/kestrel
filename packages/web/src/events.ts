/**
 * The Events page: events as each source reports them, newest first and
 * added as they arrive, filtered by what happened, camera and day, a day's
 * read whole from the server, and each played on the Recordings page from
 * when it happened. Below them, today's motion and PIR clips found by
 * search, which show events even if reports don't come through.
 */
import {
  cameraParts,
  type Camera,
  type CameraEvent,
  type CameraId,
} from "@timmo001/kestrel-core";
import type { TableColumn, TableRow } from "@timmo001/groundwork-ui";
import { call } from "./api.ts";
import { cameraLabel } from "./cameras.ts";
import { eventSearch } from "./event-search.ts";
import { phPlay } from "./icons.ts";
import type { Clip } from "./recording-player.ts";
import {
  actionsColumn,
  dateTimeFormat,
  element,
  eventTime,
  find,
  reasonChips,
  recordingRow,
} from "./shared.ts";
import { filteredTable } from "./table-filters.ts";

export interface EventsOptions {
  /** Plays a clip on the Recordings page. */
  readonly onPlay: (clip: Clip) => void;
  /** Plays a camera on the Recordings page from a time, such as `2026-11-12T08:30:00`. */
  readonly onOpen: (camera: CameraId, at: string) => void;
  /** Puts the words searched for by description in the address, or takes them out. */
  readonly onSearch: (q: string | undefined) => void;
}

export interface EventsPage {
  /** Lists the events, and today's clips from `cameras`. */
  readonly start: (
    cameras: ReadonlyArray<Camera>,
    today: string,
  ) => Promise<void>;
  /** Adds an event as it arrives, at the top. */
  readonly showEvent: (event: CameraEvent) => void;
  /** Shows the search by description the address asks for. */
  readonly open: (q: string | undefined) => void;
  /** Closes anything open over the page as it's left. */
  readonly leave: () => void;
}

const eventRow = (event: CameraEvent): TableRow => ({
  key: `${event.receivedAt}-${event.source}-${event.camera ?? ""}-${event.kind}-${String(event.active)}`,
  receivedAt: event.receivedAt,
  at: eventTime(event),
  kind: event.kind,
  camera: event.camera ?? "",
  cameraLabel: event.camera === null ? "" : cameraLabel(event.camera),
  state: event.active === null ? "" : event.active ? "Started" : "Ended",
});

/** A column with each event's Play button, off for one with no camera. */
const playColumn = (
  onOpen: (camera: CameraId, at: string) => void,
): TableColumn => ({
  id: "actions",
  header: "",
  sortable: false,
  cell: (row) => {
    const play = element("gw-button", "Play");
    const camera = String(row.camera);

    play.setAttribute("size", "small");
    play.setAttribute("appearance", "plain");
    play.setAttribute("labels", "hide");
    play.setAttribute("icon", phPlay);
    play.disabled = camera === "";
    play.addEventListener("click", () => onOpen(camera, String(row.at)));

    return play;
  },
});

/** The Events page, wired to its tables. */
export const eventsPage = (options: EventsOptions): EventsPage => {
  const place = find("gw-stack", "events-tables");
  const clipsTable = find("gw-table", "clips");

  /** The day read whole, or empty for the newest events. */
  let shownDay = "";

  let rows: ReadonlyArray<TableRow> = [];

  /** Reads the newest events, or a whole day's. */
  const showEvents = async () => {
    const day = shownDay;

    const list = await call((api) =>
      api.events.recent({ query: day === "" ? {} : { date: day } }),
    );

    // A later pick has moved on
    if (day !== shownDay) return;

    rows = list.map(eventRow);
    events.setRows(rows);
  };

  const events = filteredTable({
    key: "kestrel-events",
    label: "Events",
    rowKey: "key",
    empty: "No events in the last 30 days",
    sort: "receivedAt",
    time: "receivedAt",
    columns: [
      // Plays its camera on the Recordings page, from when it happened
      playColumn(options.onOpen),
      {
        id: "receivedAt",
        header: "Received",
        cell: (row) => dateTimeFormat.format(new Date(String(row.receivedAt))),
      },
      { id: "kind", header: "What" },
      { id: "cameraLabel", header: "Camera" },
      { id: "state", header: "State" },
    ],
    filters: [
      {
        id: "kind",
        label: "What",
        many: "kinds",
        of: (row) => ({ value: String(row.kind), label: String(row.kind) }),
      },
      {
        id: "camera",
        label: "Camera",
        many: "cameras",
        of: (row) => ({
          value: String(row.camera),
          label: row.camera === "" ? "No camera" : String(row.cameraLabel),
        }),
      },
    ],
    onDay: (day) => {
      shownDay = day;
      void showEvents().catch(() => undefined);
    },
  });

  const byWords = eventSearch(options);

  shownDay = events.day();
  place?.prepend(byWords.element, events.table);

  if (clipsTable !== null) {
    clipsTable.columns = [
      // Plays it on the Recordings page, on its own day and camera
      actionsColumn(options.onPlay),
      { id: "begin", header: "Start" },
      { id: "cameraLabel", header: "Camera" },
      { id: "length", header: "Length", sortable: false },
      { id: "reasons", header: "Why", cell: reasonChips, wide: true },
    ];
  }

  const showClips = async (cameras: ReadonlyArray<Camera>, today: string) => {
    const perCamera = await Promise.all(
      cameras.map((camera) =>
        call((api) =>
          api.cameras.recordings({
            params: cameraParts(camera.id),
            query: { date: today },
          }),
        ).catch(() => []),
      ),
    );

    if (clipsTable === null) return;

    clipsTable.rows = perCamera
      .flat()
      .filter((clip) =>
        clip.reasons.some((reason) => reason === "motion" || reason === "PIR"),
      )
      .map(recordingRow);
  };

  return {
    start: async (cameras, today) => {
      byWords.refresh();
      await Promise.all([showEvents(), showClips(cameras, today)]);
    },
    showEvent: (event) => {
      rows = [eventRow(event), ...rows];
      events.setRows(rows);
    },
    open: byWords.open,
    leave: byWords.leave,
  };
};

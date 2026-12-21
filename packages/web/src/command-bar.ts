/**
 * The command bar: a button in the app bar showing the page you're on, with
 * a chip when something needs you, and Groundwork's command menu on it or
 * on Cmd+K or Ctrl+K. The menu finds everything `search.ts` lists, with a
 * chip for each kind, remembers what's picked, and offers the places a
 * pasted camera or source id, or a Kestrel link, has.
 */
import { on, type GwCommandMenu } from "@timmo001/groundwork-ui";
import { Option, Schema } from "effect";
import { href, LiveSearch, navigate, RecordingsSearch } from "./router.ts";
import {
  currentPage,
  decodeValue,
  linkOptions,
  pageValue,
  searchChips,
  searchOptions,
  type SearchData,
  type SearchValue,
} from "./search.ts";
import { find } from "./shared.ts";

interface CommandBarOptions {
  readonly setTheme: (id: string) => void;
  readonly setMode: (mode: string) => void;
}

const decodeLive = Schema.decodeUnknownOption(LiveSearch);

const decodeRecordings = Schema.decodeUnknownOption(RecordingsSearch);

const decodeQuery = Schema.decodeUnknownOption(
  Schema.Struct({ query: Schema.String }),
);

const decodePick = Schema.decodeUnknownOption(
  Schema.Struct({ value: Schema.String }),
);

/** The text a menu's `search` event carries. */
const queryOf = (event: Event): string =>
  Option.match(
    decodeQuery(event instanceof CustomEvent ? event.detail : null),
    { onNone: () => "", onSome: ({ query }) => query },
  );

/** What a menu's `pick` event asks for, if it's one of the index's options. */
const pickedOf = (event: Event): SearchValue | undefined =>
  Option.match(decodePick(event instanceof CustomEvent ? event.detail : null), {
    onNone: () => undefined,
    onSome: ({ value }) => decodeValue(value),
  });

/** Clicks Live's full screen button once Live shows, within the pick's activation. */
const fullscreenLive = (frames = 30) => {
  const section = document.querySelector('section.page[data-page="live"]');

  if (section instanceof HTMLElement && !section.hidden) {
    find("gw-button", "live-fullscreen")?.click();

    return;
  }

  if (frames > 0) requestAnimationFrame(() => fullscreenLive(frames - 1));
};

export const commandBar = ({ setTheme, setMode }: CommandBarOptions) => {
  const button = document.querySelector("gw-command-button");
  const menu: GwCommandMenu | null = document.querySelector("gw-command-menu");

  let data: SearchData = {
    page: "live",
    cameras: [],
    sources: [],
    attention: [],
    events: [],
    today: "",
    themes: [],
  };

  /** A pasted id or link the menu shows the places of, or empty. */
  let link = "";

  const render = () => {
    const here = currentPage(data.page);

    if (button !== null) {
      button.setAttribute("label", here.label);
      button.setAttribute("icon", here.icon);

      const count = data.attention.length;
      const alerts = data.attention.some((item) => item.level === "alert");
      let chip = button.querySelector("gw-chip");

      if (count === 0) chip?.remove();
      else {
        chip ??= button.appendChild(document.createElement("gw-chip"));
        chip.setAttribute("size", "xs");
        chip.setAttribute("tone", alerts ? "danger" : "warning");
        chip.setAttribute(
          "title",
          `${count} ${count === 1 ? "needs" : "need"} you`,
        );
        chip.textContent = String(count);
      }
    }

    if (menu !== null) {
      // The embed is Live alone, with no menu of the app's
      menu.shortcut = data.page === "embed" ? "none" : "mod+k";
      menu.value = pageValue(data.page);
      menu.chips = searchChips;
      menu.options = [...linkOptions(link, data), ...searchOptions(data)];
    }
  };

  if (menu !== null) {
    on(menu, "search", (event) => {
      const query = queryOf(event);
      const next = linkOptions(query, data).length > 0 ? query : "";

      // Plain typing leaves the options be; only a link coming or going changes them
      if (next !== link) {
        link = next;
        render();
      }
    });

    on(menu, "pick", (event) => {
      const value = pickedOf(event);

      if (link !== "") {
        link = "";
        render();
      }

      if (value === undefined) return;

      switch (value.kind) {
        case "page":
          navigate(href(value.page));
          break;
        case "settings":
          navigate(href("settings", { search: { section: value.section } }));
          break;
        case "live": {
          const search = decodeLive({ camera: value.camera });

          if (Option.isSome(search)) {
            navigate(href("live", { search: search.value }));
          }

          if (value.full) fullscreenLive();
          break;
        }

        case "recordings": {
          const search = decodeRecordings({
            camera: value.camera,
            date: value.date,
            at: value.at,
          });

          navigate(
            href("recordings", {
              search: Option.getOrElse(search, () => ({})),
            }),
          );
          break;
        }

        case "theme":
          setTheme(value.theme);
          break;
        case "mode":
          setMode(value.mode);
          break;
      }
    });
  }

  render();

  return {
    /** Shows what's changed, such as the page, the cameras or what needs you. */
    update: (changes: Partial<SearchData>) => {
      data = { ...data, ...changes };
      render();
    },
  };
};

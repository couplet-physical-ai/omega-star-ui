// Plugin spaces (`contributes.spaces`, CONTRACT §2.5): the palette, the built-in space ids a plugin may not claim, and
// the icons the app draws. Copies of client/catalog/{spaces,icons}.json; test/plugin.test.ts keeps them equal.

export const SPACE_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
export const SPACE_COLORS = ["orange", "amber", "green", "blue", "purple", "pink", "slate", "red"] as const;
export type SpaceColor = (typeof SPACE_COLORS)[number];
/** A plugin brings at most this many spaces. */
export const MAX_SPACES = 4;

/** The app's own spaces: their ids are taken. */
export const BASE_SPACE_IDS: readonly string[] = [
  "procurement", "manufacturing", "deployment", "operations", "rnd", "dodo",
];

/** Icon names the app draws (`GET /api/v1/platform/schemas/plugin-manifest.json` → `$defs.SpaceIcon.enum` is the server's). */
export const SPACE_ICONS: readonly string[] = [
  "activity", "app-window", "book-open", "bookmark", "bookmark-minus", "bot", "box", "boxes", "cable", "calendar",
  "calendar-range", "chart-line", "check", "circle", "clapperboard", "clipboard-list", "cloud", "columns-2",
  "copy", "cpu", "cuboid", "database", "download", "edit", "factory", "film", "flag", "flask", "folder", "gauge",
  "git-branch", "git-fork", "github", "glasses", "globe", "hammer", "heart", "kanban", "keyboard",
  "layout-dashboard", "layout-panel-top", "line-chart", "link", "list-ordered", "mail", "map", "map-pinned",
  "message-square", "monitor", "moon", "move-right", "network", "orbit", "package", "package-check", "panel-left",
  "pen-tool", "pencil", "pin", "pin-off", "plane", "plus", "receipt", "rocket", "rotate-ccw", "route", "rows",
  "scan-qr-code", "search", "settings", "sheet", "shield", "shopping-cart", "stamp", "star", "sun", "trash",
  "trash-2", "truck", "wrench", "x", "x-square", "zap",
];

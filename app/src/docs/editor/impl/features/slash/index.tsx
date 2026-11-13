// Feature "slash" (M2): "/" opens the insert menu (Confluence quick insert, Notion slash). Owner: the slash worker.
// The catalogue, its icons and the ranking load in their own chunk on first focus, so the editor chunk stays small.
import { Extension, type Extensions } from "@tiptap/core";
import type { Feature, FeatureCtx } from "../types";
import { suggestExtension } from "../../suggest";
import { slashAllows, newTrack, trackerExtension } from "./allow";
import { recentStore, type RecentStore } from "./rank";
import "./slash.css";

export const SLASH_LABEL = "Insert a block";

type MenuModule = typeof import("./menu");
let menu: Promise<MenuModule> | null = null;
let loaded: MenuModule | null = null;

export const loadSlashMenu = (): Promise<MenuModule> => (menu ??= import("./menu").then((m) => (loaded = m)));

const Preload = Extension.create({
  name: "osSlashPreload",
  onFocus: () => void loadSlashMenu(),
});

export function slashExtensions(ctx: Pick<FeatureCtx, "readOnly">, recent: RecentStore = recentStore()): Extensions {
  const track = newTrack();
  const matches = (q: string) => loaded?.anyMatch(q) ?? true;
  return [
    trackerExtension(track),
    Preload,
    suggestExtension({
      name: "slash",
      label: SLASH_LABEL,
      className: "os-slash-pop",
      char: "/",
      allowSpaces: true,
      items: async (query, editor) => (await loadSlashMenu()).slashEntries(query, editor, recent),
      empty: (query) => (query ? `No blocks match “${query}”` : undefined),
      allow: (_editor, range) => !ctx.readOnly() && slashAllows(track, range, matches),
    }).extend({ priority: 1000 }),
  ];
}

export const feature: Feature = { name: "slash", extensions: (ctx) => slashExtensions(ctx) };

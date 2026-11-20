// What a tab is, in words, wherever the shell draws one (sidebar, top bar, ⌘K, split pane head, menus).
// Built on the kit: a code becomes its short name ("Frame + brackets kit · P3 #0088"), the code moves to
// the tooltip, and the distinguishing tail ("for P3 #0088") is split off so truncation never eats it.
// Titles people typed or pages set in words come back as they are.

import { catalog, type Tab } from "../omega";
import { mirror, useRow, type MirrorType } from "../omega/data";
import { codeOf, explainCode, kindWord, looksLikeCode, recordTitle, shortenCodes, type TitleContext } from "../ui/human";
import { mirroredTitle } from "../pages/entity/frame/title";
import { ENTITIES, isEntityType } from "../pages/entity/kinds";
import { isLayoutPageKind } from "../platform/plugins/kinds";
import { currentLayout, useLayout } from "../platform/layout/hooks";
import { titledByPage } from "../platform/plugins/titles";
import { pageDef } from "./pageMeta";
import { distinctUnit, knownCode, useRecordCodes } from "./recordCodes";

type Row = Record<string, unknown>;
export type TabLike = Pick<Tab, "title" | "page">;

export interface TabTitle {
  /** The whole title in words. */
  title: string;
  /** `title` minus `tail`: the part that may be cut short. */
  lead: string;
  /** The part that tells this tab from its neighbours (" for P3 #0088"), never cut; "" when none. */
  tail: string;
  /** The code behind the title (lot code, serial number), for the tooltip; "" when none. */
  code: string;
}

/** A distinguishing tail: a unit ("for P3 #0088", "· P3 #0006", "of P3 #0094"), else a short last " · " part. */
const UNIT_TAIL = /\s(?:·|for|of|on)\s(?:[A-Z][\w+-]{0,10}\s)?#\d+(?:\s\([^)]{1,24}\))?$/;

export function splitTail(title: string): { lead: string; tail: string } {
  const m = title.match(UNIT_TAIL);
  if (m && m.index && m.index > 0) return { lead: title.slice(0, m.index), tail: title.slice(m.index) };
  const at = title.lastIndexOf(" · ");
  if (at > 0 && title.length - at - 3 <= 18 && title.length > 24) return { lead: title.slice(0, at), tail: title.slice(at) };
  return { lead: title, tail: "" };
}

const done = (title: string, code = ""): TabTitle => ({ title, code: code === title ? "" : code, ...splitTail(title) });

/** A code's short name in tab form ("Frame + brackets kit · P3 #0088"); null for ids, hashes and unknown shapes. */
function codeName(code: string): string | null {
  const info = explainCode(code);
  if (!info || info.kind === "uuid" || info.kind === "hash") return null;
  return info.short || null;
}

const kindLabel = (type: string) => (type ? kindWord(type).label : "Record");

/** The mirror's row for a record tab, when its type is mirrored. */
function entityRow(type: string, id: string | undefined): Row | null {
  if (!id || !isEntityType(type)) return null;
  const table = ENTITIES[type].mirror;
  return table ? (mirror.row(table, id) as Row | null) : null;
}

/** "github.com/Exowatt-PhysicalAI/omega-star" → "omega-star · GitHub"; an internal app's catalog title for its host. */
const SITES: Record<string, string> = {
  "github.com": "GitHub", "docs.google.com": "Google Docs", "drive.google.com": "Google Drive", "mail.google.com": "Gmail",
  "calendar.google.com": "Google Calendar", "app.slack.com": "Slack", "linear.app": "Linear", "www.notion.so": "Notion", "notion.so": "Notion", "figma.com": "Figma",
};
export function webTitle(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const host = u.host.replace(/^www\./, "");
  const q = /(^|\.)google\.[a-z.]+$/i.test(u.hostname) && u.pathname === "/search" ? u.searchParams.get("q")?.trim() : "";
  if (q) return `${q} · Google search`;
  const app = catalog.apps.find((a) => !a.page && a.url.includes(`//${u.host}/`));
  if (app) return app.title;
  const site = SITES[host] ?? host;
  const parts = u.pathname.split("/").filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  if (host === "github.com" && parts.length >= 2) return `${parts[0]}/${parts[1]} · ${site}`;
  const last = parts[parts.length - 1] ?? "";
  // Only a wordy last segment ("pricing", "release-notes"), never an id or a file name.
  const wordy = /^[a-z][a-z-_]{2,30}$/i.test(last) && !/^(edit|view|index|home|app|d|u|0)$/i.test(last);
  return wordy ? `${last.replace(/[-_]+/g, " ")} · ${site}` : site;
}

/** Catalog titles a page had before (tabs keep the title they opened with). */
const RETIRED_TITLES: Record<string, string[]> = {
  "space.home": ["Overview"],
  "exodyne.glance": ["At a glance"],
  changewatch: ["ChangeWatch"],
  "procurement.inbound": ["Inbound & receiving"],
  "mfg.sheet": ["Manufacturing sheet", "Manufacturing"],
  "deploy.timeline": ["Deployment timeline"],
  "ops.board": ["O&M board"],
  "exodyne.scenes": ["ExoDyne scenes"],
  "emu.twin": ["EMU site twin"],
  "emu.global": ["EMU Global"],
};

const isHostOnly = (title: string, url: string) => {
  try {
    const h = new URL(url).host;
    return title === h || title === h.replace(/^www\./, "");
  } catch {
    return false;
  }
};

/** An os.entity tab: words it already has stay (with the code in the tooltip); "Record" or a raw code gets a name. */
function entityTab(tab: TabLike, raw: string): TabTitle {
  const p = tab.page.params ?? {};
  const type = p.type ?? "";
  const row = entityRow(type, p.id);
  // Serials and documents aren't mirrored: their code comes from what this machine has seen of them.
  const code =
    (row && isEntityType(type) ? codeOf(type, row) || "" : "") ||
    knownCode(type, p.id) ||
    (type === "serial" && explainCode(raw)?.kind === "serial" ? raw : "");
  const generic = !raw || raw === "Record" || raw === pageDef("os.entity")?.title;
  if (!type && generic) return done("Find a record");
  // A unit tells its series apart ("P3 #0001 · Live demo 2", "P3 #0006 · QR bench"): four runs share each number.
  const unit = type === "serial" && code ? distinctUnit(code) : "";
  if (unit && (generic || raw === explainCode(code)?.short || raw === code)) return done(unit, code);
  if (!generic && !looksLikeCode(raw)) return done(shortenCodes(raw), code || (shortenCodes(raw) === raw ? "" : codesIn(raw)));
  const named = isEntityType(type) && p.id ? mirroredTitle(type, p.id) : null;
  if (named) return done(named, code || (generic ? "" : raw));
  if (!generic) return done(codeName(raw) ?? `${kindLabel(type)} ${raw}`, raw);
  return done(`${kindLabel(type)} …`);
}

/**
 * The words for a tab (`tabTitleFor(tab)`), or for a record about to become one (`tabTitleFor("lot", row, ctx)`,
 * for a page's `setTitle`: use `.title`).
 */
export function tabTitleFor(tab: TabLike): TabTitle;
export function tabTitleFor(type: string, row: Row | null | undefined, ctx?: TitleContext): TabTitle;
export function tabTitleFor(a: TabLike | string, row?: Row | null, ctx?: TitleContext): TabTitle {
  if (typeof a === "string") {
    if (!row) return done(`${kindLabel(a)} …`);
    const r = recordTitle(a, row, ctx);
    return done(looksLikeCode(r.title) ? (codeName(r.title) ?? r.title) : r.title, r.code);
  }
  const raw = (a.title ?? "").trim();
  const { kind, params } = a.page;
  if (kind === "os.entity") return entityTab(a, raw);
  const layout = layoutTab(a, raw);
  if (layout) return layout;
  if (kind === "web" && params?.url && (!raw || isHostOnly(raw, params.url))) return done(webTitle(params.url), params.url);
  // A record not drawn yet (opened in the background) reads by its code ("P3 #0004"), not "Unit".
  const def = pageDef(kind);
  if (def?.key && (!raw || raw === def.title)) {
    const code = def.key.map((k) => params?.[k] ?? "").find((v) => looksLikeCode(v));
    const name = code ? codeName(code) : null;
    if (name) return done(name, code);
  }
  if (!raw) return done(pageDef(kind)?.title ?? "Untitled");
  // A tab saved under a page's old catalog name reads as the page is called now.
  if (RETIRED_TITLES[kind]?.includes(raw)) return done(pageDef(kind)?.title ?? raw);
  // One word for boards (S27): older canvases were named "Untitled easel".
  if (kind === "canvas" && /^untitled easel$/i.test(raw)) return done("Untitled canvas");
  if (looksLikeCode(raw)) {
    const name = codeName(raw);
    if (name) return done(name, raw);
  }
  const words = shortenCodes(raw);
  return done(words, words === raw ? "" : codesIn(raw));
}

/** A `cfg:`/`plugin:` tab reads as its layout page is called now (renamed, or added after the tab opened),
 * unless its page set its own title; null for other kinds. */
function layoutTab(tab: TabLike, raw: string): TabTitle | null {
  const kind = tab.page.kind;
  if (!isLayoutPageKind(kind) || (raw && titledByPage((tab as Partial<Tab>).id))) return null;
  const title = currentLayout().pages[kind]?.title;
  return done(title || (raw && raw !== kind ? raw : "Page"));
}

/** The codes inside a title ("Journey · X04R1-QR-P3-0006" → "X04R1-QR-P3-0006"). */
const codesIn = (s: string) => s.split(/\s+/).filter((w) => looksLikeCode(w)).join(" ") || s;

/** The tab's title, kept current as the mirror learns the record it shows. */
export function useTabTitle(tab: TabLike): TabTitle {
  const p = tab.page.kind === "os.entity" ? tab.page.params : undefined;
  const table: MirrorType = (p?.type && isEntityType(p.type) && ENTITIES[p.type].mirror) || "lots";
  useRow(table, p?.id ?? null); // re-render when the row arrives or changes
  useRecordCodes(); // and when the code behind an unmirrored record is learned
  useLayout(); // and when the layout renames a cfg:/plugin: page
  return tabTitleFor(tab);
}

/** The tooltip: the title, the code behind it, and where the tab came from. */
export function tabTip(t: TabTitle, opts: { from?: string | null; space?: string | null } = {}): string {
  const head = t.code ? `${t.title}\n${t.code}` : t.title;
  return [head, opts.from ? `Opened from ${opts.from}` : "", opts.space ?? ""].filter(Boolean).join("\n");
}


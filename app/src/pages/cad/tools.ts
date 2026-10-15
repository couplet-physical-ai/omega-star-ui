// Page tools for the CAD viewer (kind "cad.viewer"): open a local file in a viewer tab and
// describe the model it shows. The model lives in the open page (three.js), not in the store,
// so both go through functions CadViewer.tsx exposes with useTabApi: "cad_load" {path} and
// "cad_info" (see omega/bridge › exposeTabApi). Lengths are millimetres, in the model's axes.

import type { Tab } from "../../omega/types";
import { TAB_ARG, type PageTool, type ToolContext } from "../tools";
import { EXTENSIONS, extOf } from "./formats";

const KIND = "cad.viewer";
const kinds = [KIND];

/** Rust gives a page request 30 s; answer before that even when the file is still loading. */
export const OPEN_WAIT_MS = 25_000;
/** At most this many parts in the tree an agent gets back. */
export const MAX_PARTS = 150;

type Vec3 = [number, number, number];

/** One node of the model tree as the page reports it (CadViewer.tsx › modelReport). */
export interface RawCadNode {
  name: string;
  mesh: boolean;
  triangles: number;
  /** mm, model axes; null for an empty group */
  box: { min: Vec3; max: Vec3 } | null;
  children: RawCadNode[];
}

/** What the page's "cad_info" / "cad_load" return. */
export type RawCadInfo =
  | { status: "empty" }
  | { status: "loading"; name: string; stage: string }
  | ({ status: "ready" | "error"; error?: string; name?: string } & Partial<RawCadModel>);

export interface RawCadModel {
  name: string;
  path?: string;
  format: string;
  unitsAssumed: boolean;
  meshes: number;
  triangles: number;
  /** the whole model (hidden parts included) */
  box: { min: Vec3; max: Vec3 } | null;
  /** what is visible now, when parts are hidden or isolated */
  visibleSize: Vec3 | null;
  tree: RawCadNode | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const v3 = (v: Vec3): Vec3 => [r3(v[0]), r3(v[1]), r3(v[2])];

export function boxOut(b: { min: Vec3; max: Vec3 } | null | undefined) {
  if (!b) return null;
  return { min: v3(b.min), max: v3(b.max), size: v3([b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]) };
}

interface PartOut {
  name: string;
  body?: true;
  triangles?: number;
  size?: Vec3;
  min?: Vec3;
  parts?: PartOut[];
  /** children left out to keep the answer short */
  more?: number;
}

const count = (n: RawCadNode): number => 1 + n.children.reduce((s, c) => s + count(c), 0);

/** The tree, at most `max` nodes, breadth first so the top of the assembly is always there. */
export function partsTree(root: RawCadNode, max = MAX_PARTS): { tree: PartOut; shown: number; total: number } {
  const total = count(root);
  const make = (n: RawCadNode): PartOut => {
    const b = boxOut(n.box);
    const o: PartOut = { name: n.name };
    if (n.mesh) o.body = true;
    if (n.triangles) o.triangles = n.triangles;
    if (b) {
      o.min = b.min;
      o.size = b.size;
    }
    return o;
  };
  const out = make(root);
  let shown = 1;
  const queue: [RawCadNode, PartOut][] = [[root, out]];
  while (queue.length) {
    const [n, o] = queue.shift()!;
    if (!n.children.length) continue;
    const room = Math.max(0, max - shown);
    const take = n.children.slice(0, room);
    if (take.length) o.parts = take.map((c) => make(c));
    shown += take.length;
    if (take.length < n.children.length) o.more = n.children.length - take.length;
    take.forEach((c, i) => queue.push([c, o.parts![i]]));
  }
  return { tree: out, shown, total };
}

/** The agent-facing answer for one tab. */
export function describeModel(tabId: string, raw: RawCadInfo) {
  if (raw.status === "empty") return { tab: tabId, status: "empty", note: "No model is open in this tab; use cad_open {path}." };
  if (raw.status === "loading") return { tab: tabId, status: "loading", file: raw.name, stage: raw.stage };
  const m = raw as Partial<RawCadModel> & { status: string; error?: string; name?: string };
  const out: Record<string, unknown> = { tab: tabId, status: m.status };
  if (m.error) out.error = m.error;
  if (!m.format) return out; // an error before anything loaded
  out.file = m.name;
  if (m.path) out.path = m.path;
  out.format = m.format;
  out.units = "mm";
  if (m.unitsAssumed) out.unitsNote = "This format carries no units; 1 file unit is assumed to be 1 mm.";
  out.bbox = boxOut(m.box);
  if (m.visibleSize && m.box) {
    const full = boxOut(m.box)!.size;
    const vis = v3(m.visibleSize);
    if (vis.some((x, i) => Math.abs(x - full[i]) > 1e-3)) out.visibleSize = vis;
  }
  out.meshes = m.meshes;
  out.triangles = m.triangles;
  if (m.tree) {
    const p = partsTree(m.tree);
    out.parts = p.tree;
    out.partCount = p.total;
    if (p.shown < p.total) out.partsNote = `Showing ${p.shown} of ${p.total} parts (breadth first); "more" counts the children left out.`;
  }
  return out;
}

function optStr(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new Error(`${name} must be a string`);
  return v;
}

const isAbsolute = (p: string) => /^(\/|~[\\/]|[A-Za-z]:[\\/]|\\\\)/.test(p);

async function viewerTab(ctx: ToolContext, tab: unknown): Promise<Tab> {
  const t = await ctx.findTab(KIND, optStr(tab, "tab"));
  if (!t) throw new Error(`No CAD viewer tab is open; open a file with cad_open {path}.`);
  return t;
}

const timeout = (ms: number) => new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms));

export const cadTools: PageTool[] = [
  {
    name: "cad_open",
    description:
      `Opens a local CAD or mesh file (${EXTENSIONS.map((x) => "." + x).join(" ")}) in the CAD viewer: in tab if given, else in a new CAD viewer tab. ` +
      "path must be absolute. STEP/IGES/BREP are tessellated on this machine and big ones can take a while. " +
      'Returns the same as cad_info once the model is shown; if it is still loading after ~25 s it returns {status: "loading"} and cad_info {tab} gives the model later.',
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path of the file, e.g. /Users/me/parts/bracket.step." },
        tab: { ...TAB_ARG, description: "A CAD viewer tab id (t-…) to open it in. Default: a new CAD viewer tab." },
        space: { type: "string", description: "The space to open the new tab in (a space id from omega_session). Default: the active space." },
      },
      required: ["path"],
      additionalProperties: false,
    },
    acts: true,
    kinds,
    async run(args, ctx) {
      const path = optStr(args.path, "path")?.trim();
      if (!path) throw new Error("path is required: the absolute path of a CAD file");
      if (!isAbsolute(path)) throw new Error(`path must be absolute (got ${path})`);
      const ext = extOf(path);
      if (ext && !EXTENSIONS.includes(ext))
        throw new Error(`.${ext} isn't a format the CAD viewer opens; it opens ${EXTENSIONS.map((x) => "." + x).join(" ")}`);
      const tabArg = optStr(args.tab, "tab");
      const tab = tabArg
        ? await viewerTab(ctx, tabArg)
        : await ctx.open({ kind: KIND, params: { path } }, { space: optStr(args.space, "space"), activate: true });
      const loaded = ctx.call(tab.id, "cad_load", { path }) as Promise<RawCadInfo>;
      const r = await Promise.race([loaded, timeout(OPEN_WAIT_MS)]).catch((e: unknown) => {
        throw new Error(`Couldn't open ${path} in tab ${tab.id}: ${e instanceof Error ? e.message : String(e)}`);
      });
      if (r === "timeout") {
        loaded.catch(() => {}); // the page shows its own error
        return { tab: tab.id, path, status: "loading", note: `Still loading; call cad_info {"tab": "${tab.id}"} in a little while.` };
      }
      return { ...describeModel(tab.id, r), path };
    },
  },
  {
    name: "cad_info",
    description:
      "Describes the model open in a CAD viewer tab: {tab, status, file, path, format, units, bbox: {min, max, size}, meshes, triangles, parts}. " +
      "Lengths are millimetres in the model's own axes; parts is the assembly tree with each part's min corner and size (capped, breadth first). " +
      'status is "empty" when no model is open, "loading" while one loads.',
    inputSchema: {
      type: "object",
      properties: { tab: TAB_ARG },
      additionalProperties: false,
    },
    acts: false,
    kinds,
    async run(args, ctx) {
      const tab = await viewerTab(ctx, args.tab);
      const raw = (await ctx.call(tab.id, "cad_info")) as RawCadInfo;
      return describeModel(tab.id, raw);
    },
  },
];

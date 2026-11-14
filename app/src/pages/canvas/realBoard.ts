// The shipped canvas.html, run for real in its own jsdom window and answered by the real host
// (canvasHost → room → socket), the way Board.tsx hosts it in an iframe. Imported by tests only.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as Y from "yjs";
import { CanvasLog, createCanvasHost, type BlobStore, type CanvasHost, type CopperCanvasApi } from "./canvasHost";
import type { RoomStatus } from "./room";
import type { SocketFactory } from "./socket";
import { memStore } from "./testBoard";
import { fromB64 } from "./yframes";

/** Another bundle (an older build, to show a test fails on it) by path; else the one the app ships. */
const HTML_PATH =
  process.env.CANVAS_HTML || ["public/canvas.html", "client/app/public/canvas.html"].map((p) => resolve(p)).find(existsSync) || "public/canvas.html";

interface PageWindow {
  eval(code: string): unknown;
  close(): void;
  document: Document;
  copperCanvas?: CopperCanvasApi & { apply(ops: unknown): string; select(ids: unknown): void };
  [k: string]: unknown;
}
interface Jsdom {
  JSDOM: new (html: string, o: object) => { window: PageWindow };
  VirtualConsole: new () => { on(ev: string, fn: (...a: unknown[]) => void): void };
}

let bundle: { shell: string; code: string } | null = null;

/** canvas.html split for jsdom: its module script runs as a classic one (jsdom runs no modules). */
function readBundle() {
  if (bundle) return bundle;
  const html = readFileSync(HTML_PATH, "utf8");
  const m = /<script type="module" crossorigin>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error(`${HTML_PATH}: no module script`);
  bundle = { shell: html.replace(m[0], ""), code: m[1].replaceAll("import.meta", "({url:location.href})") };
  return bundle;
}

const later = (ms = 0) => new Promise((r) => setTimeout(r, ms));

export type RealPage = Awaited<ReturnType<typeof bootPage>>;

/** One canvas.html window. Its messages go to `handle` once set (it says "ready" while it loads). */
export async function bootPage() {
  const name = "jsdom"; // no types shipped; resolved at run time
  const { JSDOM, VirtualConsole } = (await import(/* @vite-ignore */ name)) as Jsdom;
  const { shell, code } = readBundle();
  const quiet = new VirtualConsole();
  const errors: string[] = [];
  quiet.on("jsdomError", (e) => {
    const msg = String((e as Error).message);
    if (!/getContext\(\)|Not implemented: (window\.scrollTo|HTMLMediaElement)/.test(msg)) errors.push(msg);
  });
  const win = new JSDOM(shell, { runScripts: "outside-only", pretendToBeVisual: true, url: "https://canvas.local/", virtualConsole: quiet }).window;
  const queue: string[] = [];
  let handle: ((json: string) => unknown) | null = null;
  win.webkit = { messageHandlers: { canvas: { postMessage: (j: string) => (handle ? void handle(String(j)) : void queue.push(String(j))) } } };
  win.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  win.eval(code);
  const api = win.copperCanvas;
  if (!api) throw new Error("canvas.html didn't install copperCanvas");
  return {
    win,
    api,
    errors,
    /** Where its messages go from now on (and the ones it sent before). */
    listen(fn: (json: string) => unknown) {
      handle = fn;
      for (const j of queue.splice(0)) fn(j);
    },
    close: () => win.close(),
  };
}

/** A page hosted the way Omega Star hosts one: its log in `store`, its room on `connect` when online. */
export async function openRealBoard(o: { docId: string; store?: BlobStore; connect?: SocketFactory; me?: { id: string; name: string; color: string } }) {
  const page = await bootPage();
  const store = o.store ?? memStore();
  const log = new CanvasLog(store, `canvas/os/${o.docId}`);
  const statuses: RoomStatus[] = [];
  const host: CanvasHost = createCanvasHost(
    {
      api: () => page.api,
      log,
      docId: o.docId,
      name: "Real",
      me: o.me ?? { id: "me", name: "Me", color: "#FF7212" },
      ...(o.connect ? { online: { kind: "shared" as const, connect: o.connect, onStatus: (s: RoomStatus) => statuses.push(s) } } : {}),
    },
    log.load(),
  );
  page.listen((json) => host.handle(json));
  await later(20);
  return { page, host, log, store, statuses, last: () => statuses[statuses.length - 1] };
}

/** The board's shapes as the page's own document holds them (its Y.Doc, through exportState). */
export function pageDoc(page: RealPage): Y.Doc {
  const d = new Y.Doc();
  Y.applyUpdate(d, fromB64(page.api.exportState()));
  return d;
}

/** A shape's text in `doc` (a Y.Text for notes and text shapes). */
export function textOf(doc: Y.Doc, id: string): string | undefined {
  const m = doc.getMap("shapes").get(id);
  return m instanceof Y.Map ? String(m.get("text") ?? "") : undefined;
}

/** What the host kept for this board (snapshot + updates), as a document. */
export function storedDoc(log: CanvasLog): Y.Doc {
  const d = new Y.Doc();
  if (log.doc.snapshot) Y.applyUpdate(d, fromB64(log.doc.snapshot));
  for (const u of log.doc.updates) Y.applyUpdate(d, fromB64(u));
  return d;
}

/** Adds stickies through the page's own agent API. */
export function addStickies(page: RealPage, notes: Record<string, string>) {
  const ops = Object.entries(notes).map(([id, text], i) => ({ op: "add", shape: { type: "sticky", id, x: (i % 6) * 260, y: Math.floor(i / 6) * 260, text } }));
  const r = JSON.parse(page.api.apply(JSON.stringify({ ops }))) as { errors: unknown[] };
  if (r.errors.length) throw new Error(`apply: ${JSON.stringify(r.errors)}`);
}

/**
 * Types into a sticky the way a person does: select it, Enter opens its editor, the textarea's value becomes
 * `next` in one input event (a key, a paste, a deletion, an IME commit), Escape closes it.
 */
export async function typeInto(page: RealPage, id: string, next: string) {
  const { win } = page;
  page.api.select([id]);
  await later();
  const target = win.document.activeElement ?? win.document.body;
  const KeyboardEvent = win.KeyboardEvent as typeof globalThis.KeyboardEvent;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await later();
  const field = win.document.activeElement;
  const Area = win.HTMLTextAreaElement as typeof HTMLTextAreaElement;
  if (!(field instanceof Area)) throw new Error(`Enter on ${id} opened no text editor`);
  Object.getOwnPropertyDescriptor(Area.prototype, "value")!.set!.call(field, next);
  field.setSelectionRange(next.length, next.length);
  field.dispatchEvent(new (win.Event as typeof Event)("input", { bubbles: true }));
  await later();
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await later();
}

/** Waits until `ok()` or `ms` pass; says whether it held. */
export async function until(ok: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ok()) return true;
    await later(20);
  }
  return ok();
}

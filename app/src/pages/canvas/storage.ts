// Where easels (canvas documents) live. An easel is one Yjs document (./canvasHost.ts CanvasDoc)
// with a name; a canvas tab carries its document id in params.doc (a tab from before easels used
// its own id). Today the documents and the registry are in the page store (IndexedDB, local to
// this machine). Collin wants them powered by the Omegastar cloud (Felipe's hosted Omegastar on
// AWS): a backend that syncs them there plugs in through `setCanvasStorage` without touching the
// page; see docs/architecture.md › Easels for the endpoint shape it would need.

import { store } from "../../omega/store";
import { emptyDoc, normalizeDoc, type CanvasDoc } from "./canvasHost";

export interface EaselInfo {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface CanvasStorage {
  /** Every easel this person has, newest change first. */
  list(): Promise<EaselInfo[]>;
  /** Make sure an easel is registered under this id (a tab's params.doc), named `name` if new. */
  ensure(id: string, name: string): Promise<EaselInfo>;
  rename(id: string, name: string): Promise<EaselInfo | null>;
  /** Forget the easel and its document. */
  remove(id: string): Promise<void>;
  load(id: string): Promise<CanvasDoc>;
  save(id: string, doc: CanvasDoc): Promise<void>;
}

export const REGISTRY_KEY = "canvas/registry";
export const docKey = (id: string) => `canvas/${id}`;

interface Registry {
  v: 1;
  easels: EaselInfo[];
}

const now = () => new Date().toISOString();

/** A new board's name. Older builds named them "Untitled easel": read as this, never rewritten. */
export const UNTITLED = "Untitled canvas";
export const boardName = (name: string) => (!name.trim() || name.trim() === "Untitled easel" ? UNTITLED : name);

/** The page store on this machine (IndexedDB), as the Copper canvas folder would be. */
export class LocalCanvasStorage implements CanvasStorage {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly blobs: Pick<typeof store, "get" | "set" | "delete"> = store) {}

  private async registry(): Promise<Registry> {
    const raw = (await this.blobs.get(REGISTRY_KEY).catch(() => undefined)) as Partial<Registry> | undefined;
    const easels = Array.isArray(raw?.easels)
      ? raw!.easels
          .filter((e): e is EaselInfo => !!e && typeof e === "object" && typeof e.id === "string" && typeof e.name === "string")
          .map((e) => (boardName(e.name) === e.name ? e : { ...e, name: boardName(e.name) }))
      : [];
    return { v: 1, easels };
  }

  /** Registry edits one after another, so two tabs mounting at once don't lose each other. */
  private edit<T>(fn: (r: Registry) => T | Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const r = await this.registry();
      const out = await fn(r);
      await this.blobs.set(REGISTRY_KEY, r);
      return out;
    });
    this.queue = run.catch(() => {});
    return run;
  }

  async list() {
    const r = await this.registry();
    return [...r.easels].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  }

  ensure(id: string, name: string) {
    return this.edit((r) => {
      let e = r.easels.find((x) => x.id === id);
      if (!e) {
        const t = now();
        e = { id, name: boardName(name), createdAt: t, updatedAt: t };
        r.easels.push(e);
      }
      return e;
    });
  }

  rename(id: string, name: string) {
    return this.edit((r) => {
      const e = r.easels.find((x) => x.id === id);
      if (!e) return null;
      const n = name.trim();
      if (n && n !== e.name) {
        e.name = n;
        e.updatedAt = now();
      }
      return e;
    });
  }

  async remove(id: string) {
    await this.edit((r) => void (r.easels = r.easels.filter((x) => x.id !== id)));
    await this.blobs.delete(docKey(id), { origin: "tool" }).catch(() => {});
  }

  async load(id: string) {
    try {
      return normalizeDoc(await this.blobs.get(docKey(id)));
    } catch {
      return emptyDoc();
    }
  }

  async save(id: string, doc: CanvasDoc) {
    await this.blobs.set(docKey(id), doc);
    await this.edit((r) => {
      const e = r.easels.find((x) => x.id === id);
      if (e) e.updatedAt = now();
    });
  }
}

let current: CanvasStorage = new LocalCanvasStorage();

/** The storage every canvas tab and the easel tools use. */
export const canvasStorage = (): CanvasStorage => current;

/** Plug in another backend (the Omegastar cloud, once it has canvases). */
export function setCanvasStorage(s: CanvasStorage) {
  current = s;
}

/** The document id a canvas tab shows: params.doc for an easel, else the tab's own id (older tabs). */
export const docOfTab = (tab: { id: string; page: { params?: Record<string, string> } }) => tab.page.params?.doc || tab.id;

// Per-editor state the notice reads: text recovery could not put back. Lives in the extension's storage.
import type { Editor } from "@tiptap/core";

export interface Unplaced {
  id: number;
  text: string;
  /** The block may hold this text already (a rewrite copied it where recovery could not prove it): it was not put back. */
  doubt: boolean;
  /** The block it belonged in: its text now, or as last seen when it is gone ("" when it held only this text). */
  where: string;
}

const WHERE_MAX = 48;

/** The start of a block's text, cut on a code point boundary. */
export function excerpt(text: string): string {
  const cps = Array.from(text.trim());
  return cps.length > WHERE_MAX ? `${cps.slice(0, WHERE_MAX - 1).join("").trimEnd()}\u2026` : cps.join("");
}

export class RecoverStore {
  items: readonly Unplaced[] = [];
  /** Set by the notice while it is shown: moves focus into it (Mod-Alt-N). */
  focus: () => boolean = () => false;
  /** Set by the plugin: forget typing the server holds (see markSaved). */
  saved: () => void = () => {};
  private next = 1;
  private subs = new Set<() => void>();

  subscribe = (fn: () => void): (() => void) => {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  };

  get = (): readonly Unplaced[] => this.items;

  add(text: string, where: string, doubt = false): void {
    if (!text) return;
    this.items = [...this.items, { id: this.next++, text, doubt, where: excerpt(where) }];
    this.subs.forEach((fn) => fn());
  }

  dismiss(id: number): void {
    this.items = this.items.filter((n) => n.id !== id);
    this.subs.forEach((fn) => fn());
  }

  /** The host's signal that the server holds everything sent so far: older typing stops being tracked. */
  markSaved(): void {
    this.saved();
  }
}

export const storeOf = (editor: Editor): RecoverStore | undefined => (editor.storage as unknown as Record<string, { store?: RecoverStore }>).osRecover?.store;

// Shared suggestion machinery for every trigger character (/ slash, @ mention, [[ page link, : emoji, ...):
// Tiptap's Suggestion plugin drives a tiny store; one overlay renders whichever menu is open.
import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion, { exitSuggestion, type SuggestionOptions } from "@tiptap/suggestion";
import { useSyncExternalStore, type ReactNode } from "react";
import { MenuList, step, type MenuEntry } from "../../ui/MenuList";
import { Popover } from "../../ui/Popover";

export interface SuggestItem extends MenuEntry {
  /** Runs the pick: replace `range` (the trigger + query) with content. */
  run(editor: Editor, range: Range): void;
}

export interface SuggestState {
  name: string;
  label: string;
  query: string;
  items: SuggestItem[];
  active: number;
  loading: boolean;
  rect: (() => DOMRect | null) | null;
  pick: (item: SuggestItem) => void;
  empty?: ReactNode;
  footer?: ReactNode;
}

let state: SuggestState | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((fn) => fn());
const set = (s: SuggestState | null) => {
  state = s;
  emit();
};

export const suggestStore = {
  get: () => state,
  subscribe(fn: () => void) {
    subs.add(fn);
    return () => subs.delete(fn);
  },
  setActive(i: number) {
    if (state) set({ ...state, active: i });
  },
};

export interface SuggestConfig {
  name: string;
  /** Accessible name of the list ("Insert block", "Mention a person"). */
  label: string;
  char: string;
  startOfLine?: boolean;
  allowSpaces?: boolean;
  allowedPrefixes?: string[] | null;
  /** Characters that must follow the trigger before the menu opens (0 = at once). */
  minQueryLength?: number;
  items(query: string, editor: Editor): SuggestItem[] | Promise<SuggestItem[]>;
  empty?: (query: string) => ReactNode;
  footer?: (query: string) => ReactNode;
  /** Return false to keep the menu closed here (inside code, in read-only mode, ...). */
  allow?(editor: Editor, range: Range): boolean;
  /** Debounce for async sources (ms). */
  debounce?: number;
}

/** A Tiptap extension that opens the shared suggestion menu for `char`. */
export function suggestExtension(cfg: SuggestConfig) {
  const key = new PluginKey(`osSuggest-${cfg.name}`);
  return Extension.create({
    name: `osSuggest-${cfg.name}`,
    addProseMirrorPlugins() {
      const editor = this.editor;
      let current: SuggestState | null = null;
      const options: SuggestionOptions<SuggestItem, SuggestItem> = {
        editor,
        char: cfg.char,
        pluginKey: key,
        startOfLine: cfg.startOfLine ?? false,
        allowSpaces: cfg.allowSpaces ?? false,
        allowedPrefixes: cfg.allowedPrefixes === undefined ? [" ", "(", "\u00a0"] : cfg.allowedPrefixes,
        minQueryLength: cfg.minQueryLength,
        debounce: cfg.debounce,
        allow: ({ editor: ed, range }) => ed.isEditable && !ed.isActive("codeBlock") && (cfg.allow?.(ed, range) ?? true),
        items: ({ query, editor: ed }) => cfg.items(query, ed),
        command: ({ editor: ed, range, props }) => props.run(ed, range),
        render: () => {
          let pick: ((item: SuggestItem) => void) | null = null;
          const show = (p: { query: string; items: SuggestItem[]; clientRect?: (() => DOMRect | null) | null; command: (i: SuggestItem) => void }, loading: boolean) => {
            pick = p.command;
            const keep = current && current.query === p.query ? Math.min(current.active, Math.max(0, p.items.length - 1)) : 0;
            current = {
              name: cfg.name,
              label: cfg.label,
              query: p.query,
              items: p.items,
              active: p.items[keep]?.disabled ? step(p.items, keep, 1) : keep,
              loading,
              rect: p.clientRect ?? null,
              pick: (item) => pick?.(item),
              empty: cfg.empty?.(p.query),
              footer: cfg.footer?.(p.query),
            };
            set(current);
          };
          return {
            onStart: (p) => show(p, false),
            onUpdate: (p) => show(p, false),
            onExit: () => {
              current = null;
              if (state?.name === cfg.name) set(null);
            },
            onKeyDown: ({ event }) => {
              const s = state;
              if (!s || s.name !== cfg.name) return false;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                suggestStore.setActive(step(s.items, s.active, event.key === "ArrowDown" ? 1 : -1));
                return true;
              }
              if (event.key === "Enter" || event.key === "Tab") {
                const item = s.items[s.active];
                if (!item) return event.key === "Enter" ? false : true;
                s.pick(item);
                return true;
              }
              if (event.key === "Escape") {
                exitSuggestion(editor.view, key);
                set(null);
                return true;
              }
              return false;
            },
          };
        },
      };
      return [Suggestion(options)];
    },
  });
}

/** Renders the open suggestion menu, if any. Mounted once by the editor. */
export function SuggestOverlay() {
  const s = useSyncExternalStore(suggestStore.subscribe, suggestStore.get);
  const open = !!s && (s.items.length > 0 || !!s.empty || s.loading);
  return (
    <Popover open={open} anchor={s?.rect ?? null} placement="bottom-start" className="os-suggest" fitHeight>
      {s ? (
        <>
          <MenuList
            items={s.items}
            active={s.active}
            label={s.label}
            onActive={(i) => suggestStore.setActive(i)}
            onPick={(it) => s.pick(it as SuggestItem)}
            empty={s.loading ? "Searching…" : s.empty}
          />
          {s.footer ? <div className="os-suggest-foot">{s.footer}</div> : null}
        </>
      ) : null}
    </Popover>
  );
}

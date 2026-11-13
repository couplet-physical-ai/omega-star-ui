// Shared suggestion machinery for every trigger character (/ slash, @ mention, [[ page link, : emoji, ...):
// Tiptap's Suggestion plugin drives a tiny store; one overlay renders whichever menu is open.
import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey, type EditorState } from "@tiptap/pm/state";
import Suggestion, { exitSuggestion, type SuggestionOptions } from "@tiptap/suggestion";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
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
  className?: string;
  /** The editor's root: it carries the combobox ARIA while a menu is open. */
  dom: HTMLElement;
}

const LIST_ID = "os-suggest-list";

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
  /** `signal` aborts when the query changes again (cancel the fetch). */
  items(query: string, editor: Editor, signal?: AbortSignal): SuggestItem[] | Promise<SuggestItem[]>;
  empty?: (query: string) => ReactNode;
  footer?: (query: string) => ReactNode;
  /** Return false to keep the menu closed here. `state` is the new state (editor.state is the one before). */
  allow?(editor: Editor, range: Range, state: EditorState): boolean;
  /** Extra class on the popover (fixed sizes per menu). */
  className?: string;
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
        allow: ({ editor: ed, state: st, range }) => ed.isEditable && !st.selection.$from.parent.type.spec.code && (cfg.allow?.(ed, range, st) ?? true),
        items: ({ query, editor: ed, signal }) => cfg.items(query, ed, signal),
        command: ({ editor: ed, range, props }) => props.run(ed, range),
        render: () => {
          let pick: ((item: SuggestItem) => void) | null = null;
          const show = (p: { query: string; items: SuggestItem[]; clientRect?: (() => DOMRect | null) | null; command: (i: SuggestItem) => void }, loading: boolean) => {
            pick = p.command;
            const was = state?.name === cfg.name ? state.active : (current?.active ?? 0);
            const keep = current && current.query === p.query ? Math.min(was, Math.max(0, p.items.length - 1)) : 0;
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
              className: cfg.className,
              dom: editor.view.dom,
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
                if (!s.items.length) return false;
                suggestStore.setActive(step(s.items, s.active, event.key === "ArrowDown" ? 1 : -1));
                return true;
              }
              if (event.key === "Enter" || event.key === "Tab") {
                const item = s.items[s.active];
                if (!item) return false;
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

const ARIA = ["aria-expanded", "aria-controls", "aria-activedescendant", "aria-autocomplete"];

/** Combobox ARIA on the editor root while a menu is open, so screen readers follow the active option. */
function useComboboxAria(s: SuggestState | null, open: boolean): void {
  const dom = s?.dom ?? null;
  const active = s && s.items[s.active] ? `${LIST_ID}-${s.active}` : null;
  useEffect(() => {
    if (!dom || !open) return;
    dom.setAttribute("aria-expanded", "true");
    dom.setAttribute("aria-controls", LIST_ID);
    dom.setAttribute("aria-autocomplete", "list");
    return () => ARIA.forEach((a) => dom.removeAttribute(a));
  }, [dom, open]);
  useEffect(() => {
    if (!dom || !open) return;
    if (active) dom.setAttribute("aria-activedescendant", active);
    else dom.removeAttribute("aria-activedescendant");
  }, [dom, open, active]);
}

/** Renders the open suggestion menu, if any. Mounted once by the editor. */
export function SuggestOverlay() {
  const s = useSyncExternalStore(suggestStore.subscribe, suggestStore.get);
  const open = !!s && (s.items.length > 0 || !!s.empty || s.loading);
  useComboboxAria(s, open);
  return (
    <Popover open={open} anchor={s?.rect ?? null} placement="bottom-start" className={`os-suggest${s?.className ? ` ${s.className}` : ""}`} fitHeight>
      {s ? (
        <>
          <MenuList
            id={LIST_ID}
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

// A <textarea> code editor for OrbLang: a highlighted <pre> under a transparent textarea (the
// overlay technique), line numbers, Tab indents, Cmd/Ctrl+S saves.

import { forwardRef, useImperativeHandle, useMemo, useRef, type KeyboardEvent } from "react";
import { highlightHtml } from "./highlight";

export interface OrbEditorHandle {
  /** Put the caret at a 1-based line/column and scroll it into view. */
  goTo(line: number, col?: number): void;
  focus(): void;
}

interface Props {
  value: string;
  onChange(v: string): void;
  onSave?(): void;
  readOnly?: boolean;
  /** 1-based lines to mark (errors) */
  marks?: number[];
}

const LINE_H = 20; // px; must match .orb-code line-height

export const OrbEditor = forwardRef<OrbEditorHandle, Props>(function OrbEditor({ value, onChange, onSave, readOnly, marks = [] }, ref) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const html = useMemo(() => highlightHtml(value), [value]);
  const lines = useMemo(() => value.split("\n").length, [value]);
  const marked = useMemo(() => new Set(marks), [marks]);

  useImperativeHandle(ref, () => ({
    goTo(line, col = 1) {
      const t = ta.current;
      if (!t) return;
      const rows = t.value.split("\n");
      let pos = 0;
      for (let i = 0; i < Math.min(line - 1, rows.length); i++) pos += rows[i].length + 1;
      pos += Math.max(0, col - 1);
      t.focus();
      t.setSelectionRange(pos, pos);
      t.scrollTop = Math.max(0, (line - 1) * LINE_H - t.clientHeight / 3);
      sync();
    },
    focus: () => ta.current?.focus(),
  }));

  const sync = () => {
    const t = ta.current;
    if (!t) return;
    if (pre.current) {
      pre.current.style.transform = `translate(${-t.scrollLeft}px, ${-t.scrollTop}px)`;
    }
    if (gutter.current) gutter.current.style.transform = `translateY(${-t.scrollTop}px)`;
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const t = e.currentTarget;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      onSave?.();
      return;
    }
    if (readOnly) return;
    if (e.key === "Tab") {
      e.preventDefault();
      const { selectionStart: a, selectionEnd: b } = t;
      const v = t.value;
      if (a === b && !e.shiftKey) {
        edit(t, a, b, "  ");
        return;
      }
      // indent / outdent the selected lines
      const start = v.lastIndexOf("\n", a - 1) + 1;
      const block = v.slice(start, b);
      const next = e.shiftKey ? block.replace(/^ {1,2}/gm, "") : block.replace(/^/gm, "  ");
      edit(t, start, b, next, true);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      // keep the indent; one more after an opening brace
      const a = t.selectionStart;
      const v = t.value;
      const lineStart = v.lastIndexOf("\n", a - 1) + 1;
      const indent = /^[ \t]*/.exec(v.slice(lineStart, a))![0];
      const extra = /\{\s*$/.test(v.slice(lineStart, a)) ? "  " : "";
      e.preventDefault();
      edit(t, a, t.selectionEnd, "\n" + indent + extra);
    }
  };

  /** Replace a range through execCommand when possible, so the browser's undo stack keeps working. */
  const edit = (t: HTMLTextAreaElement, a: number, b: number, text: string, select = false) => {
    t.setSelectionRange(a, b);
    const ok = typeof document.execCommand === "function" && document.execCommand("insertText", false, text);
    if (!ok) {
      const v = t.value.slice(0, a) + text + t.value.slice(b);
      onChange(v);
      requestAnimationFrame(() => t.setSelectionRange(select ? a : a + text.length, a + text.length));
    } else if (select) t.setSelectionRange(a, a + text.length);
  };

  return (
    <div className={"orb-editor" + (readOnly ? " ro" : "")}>
      <div className="orb-gutter" aria-hidden>
        <div ref={gutter}>
          {Array.from({ length: lines }, (_, i) => (
            <div key={i} className={marked.has(i + 1) ? "mark" : undefined}>
              {i + 1}
            </div>
          ))}
        </div>
      </div>
      <div className="orb-code-wrap">
        <pre ref={pre} className="orb-code orb-hl" aria-hidden dangerouslySetInnerHTML={{ __html: html }} />
        <textarea
          ref={ta}
          className="orb-code orb-input"
          value={value}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
          onScroll={sync}
          onKeyDown={onKey}
          aria-label="OrbLang source"
        />
      </div>
    </div>
  );
});

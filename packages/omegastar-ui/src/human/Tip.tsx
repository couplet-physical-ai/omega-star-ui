// A small accessible tooltip: shown on hover (after a beat) and on keyboard focus, hidden on Escape,
// blur or pointer leave; drawn on document.body so tables and clipped titles never cut it off. The
// trigger gets aria-describedby while it is open. One tooltip at a time.

import { cloneElement, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

const DELAY_MS = 350;
let closeOpen: (() => void) | null = null;

interface TriggerProps {
  onPointerEnter?: (e: React.PointerEvent) => void;
  onPointerLeave?: (e: React.PointerEvent) => void;
  onFocus?: (e: React.FocusEvent) => void;
  onBlur?: (e: React.FocusEvent) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  "aria-describedby"?: string;
  ref?: React.Ref<HTMLElement>;
}

export function Tip({ content, children }: { content: ReactNode; children: ReactElement<TriggerProps> }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(false);
  }, []);
  const show = useCallback((now: boolean) => {
    window.clearTimeout(timer.current);
    const go = () => {
      if (closeOpen && closeOpen !== hide) closeOpen();
      closeOpen = hide;
      setOpen(true);
    };
    if (now) go();
    else timer.current = window.setTimeout(go, DELAY_MS);
  }, [hide]);
  useEffect(() => () => {
    window.clearTimeout(timer.current);
    if (closeOpen === hide) closeOpen = null;
  }, [hide]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && hide();
    addEventListener("keydown", esc);
    addEventListener("scroll", hide, true);
    return () => {
      removeEventListener("keydown", esc);
      removeEventListener("scroll", hide, true);
    };
  }, [open, hide]);
  if (!content || !isValidElement(children)) return children;
  const p = children.props;
  const trigger = cloneElement(children, {
    ref: (el: HTMLElement | null) => {
      anchor.current = el;
    },
    "aria-describedby": open ? id : p["aria-describedby"],
    onPointerEnter: (e: React.PointerEvent) => {
      p.onPointerEnter?.(e);
      if (e.pointerType !== "touch") show(false);
    },
    onPointerLeave: (e: React.PointerEvent) => {
      p.onPointerLeave?.(e);
      hide();
    },
    onFocus: (e: React.FocusEvent) => {
      p.onFocus?.(e);
      if (e.currentTarget.matches(":focus-visible")) show(true);
    },
    onBlur: (e: React.FocusEvent) => {
      p.onBlur?.(e);
      hide();
    },
  });
  return (
    <>
      {trigger}
      {open && anchor.current && <Bubble id={id} anchor={anchor.current} content={content} />}
    </>
  );
}

function Bubble({ id, anchor, content }: { id: string; anchor: HTMLElement; content: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean }>({ left: -9999, top: -9999, below: false });
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const b = ref.current?.getBoundingClientRect();
    const w = b?.width ?? 260;
    const h = b?.height ?? 40;
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8));
    const below = r.top - h - 8 < 4;
    setPos({ left, top: below ? r.bottom + 6 : r.top - h - 6, below });
  }, [anchor, content]);
  return createPortal(
    <div ref={ref} id={id} role="tooltip" className={`h-tip${pos.below ? " below" : ""}`} style={{ left: pos.left, top: pos.top }}>
      {content}
    </div>,
    document.body,
  );
}

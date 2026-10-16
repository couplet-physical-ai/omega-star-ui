// A record opened by a link lands at the top of its page, even when its tab was open and scrolled
// (Stage keeps recent pages mounted). Links ask by tab id; the page obeys once it is on screen.

import { useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react";

const asks = new Map<string, number>();
const subs = new Set<() => void>();
let seq = 0;

/** A link opened (or re-selected) this tab: its page goes back to the top, now or when next shown. */
export function askTop(tabId: string) {
  asks.set(tabId, ++seq);
  for (const f of subs) f();
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

function toTop(el: HTMLElement | null) {
  if (el && el.scrollTop !== 0) el.scrollTop = 0;
}

/** Scroll `scroller` to the top when a link asks for this tab and the page is visible. */
export function usePinTop(tabId: string, visible: boolean, scroller: RefObject<HTMLElement | null>) {
  const ask = useSyncExternalStore(subscribe, () => asks.get(tabId) ?? 0);
  const done = useRef(0);
  useLayoutEffect(() => {
    if (!visible || ask <= done.current) return;
    done.current = ask;
    toTop(scroller.current);
    // Once more after the frame: a pane shown in this commit may restore its old offset late.
    const raf = requestAnimationFrame(() => toTop(scroller.current));
    return () => cancelAnimationFrame(raf);
  }, [ask, visible, scroller]);
}

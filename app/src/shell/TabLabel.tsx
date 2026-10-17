// A tab's title as drawn: the lead may be cut short, the distinguishing tail ("· P3 #0088") never is.
// Classes are namespaced (tt-*): pages' global CSS (the Timeline's `.tl`) must not restyle the shell.

import type { TabTitle } from "./tabTitle";

/** The tail's unit number alone (" for P3 #0088" → " #0088"), for tabs too narrow for the words. */
export function compactTail(tail: string): string {
  const n = tail.match(/#\d+/);
  return n ? ` ${n[0]}` : tail;
}

export function TabLabel({ t, className = "tt", compact = false }: { t: TabTitle; className?: string; compact?: boolean }) {
  if (!t.tail) return <span className={className}>{t.title}</span>;
  return (
    <span className={`${className} tt-split`}>
      <span className="tt-lead">{t.lead}</span>
      <span className="tt-tail">{compact ? compactTail(t.tail) : t.tail}</span>
    </span>
  );
}

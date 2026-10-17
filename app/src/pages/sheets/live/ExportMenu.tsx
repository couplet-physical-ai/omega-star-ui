// "Export ▾": a secondary button that opens a small menu of formats (never the page's red primary).

import { useRef, useState } from "react";
import { ChevronDown, Download } from "lucide-react";
import { Menu, type MenuEntry } from "../../../shell/Menus";

export function ExportMenu({ items, disabled, title }: { items: MenuEntry[]; disabled?: boolean; title?: string }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const closedAt = useRef(0);
  const close = () => {
    closedAt.current = Date.now();
    setAt(null);
  };
  // The menu closes on mousedown outside it; the same click must not reopen it.
  const toggle = () => {
    if (at || Date.now() - closedAt.current < 250) return close();
    const r = btn.current?.getBoundingClientRect();
    if (r) setAt({ x: r.left, y: r.bottom + 4 });
  };
  return (
    <>
      <button ref={btn} type="button" className="btn" disabled={disabled} aria-haspopup="menu" aria-expanded={!!at} title={title} onClick={toggle}>
        <Download aria-hidden /> Export <ChevronDown aria-hidden />
      </button>
      {at && <Menu x={at.x} y={at.y} items={items} onClose={close} />}
    </>
  );
}

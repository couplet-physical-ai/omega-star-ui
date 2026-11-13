// The "Comment" button beside a text selection: in the right margin level with the selection, or just above its
// end when the window leaves no margin. It moves only when the selection does.

import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { InlineCommentButton } from "./comments";

type Spot = { top: number; left: number } | null;
const ROOM = 132;

/** Where the button goes for the current DOM selection, in `main`'s coordinates (it scrolls with the page). */
function spotFor(main: HTMLElement): Spot {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0).getBoundingClientRect();
  const box = main.getBoundingClientRect();
  const text = main.querySelector(".ProseMirror")?.getBoundingClientRect();
  if (!r.height || !text) return null;
  if (box.right - text.right >= ROOM) return { top: r.top - box.top, left: text.right - box.left + 12 };
  return { top: Math.max(0, r.top - box.top - 38), left: Math.max(0, Math.min(r.right - box.left, box.width - ROOM)) };
}

export function SelectionComment(props: ComponentProps<typeof InlineCommentButton>) {
  const holder = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot>(null);
  const { selection } = props;
  useLayoutEffect(() => {
    const main = holder.current?.parentElement;
    setSpot(main && selection && !selection.empty ? spotFor(main) : null);
  }, [selection]);
  return (
    <div ref={holder} className="dx-sel-comment" style={spot ? { top: spot.top, left: spot.left } : { display: "none" }}>
      {spot && <InlineCommentButton {...props} />}
    </div>
  );
}

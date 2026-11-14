// The editable image glue, kept out of static paint: handles shown while selected, hovered or dragging, and the
// caption slot that falls back to the figcaption while the chrome chunk loads.
import { lazy, Suspense, useEffect, useState } from "react";
import type { CaptionProps, ImageEditProps } from "../../../views/media";
import { loadChrome } from "./lazy";

const Handles = lazy(() => loadChrome().then((m) => ({ default: m.ImageHandles })));
const LazyCaption = lazy(() => loadChrome().then((m) => ({ default: m.Caption })));

/** Hover is read from the frame itself, as the frame's own pointer handlers did. */
function useHover(frame: ImageEditProps["frame"]): boolean {
  const [hover, setHover] = useState(false);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const on = () => setHover(true);
    const off = () => setHover(false);
    el.addEventListener("pointerenter", on);
    el.addEventListener("pointerleave", off);
    return () => {
      el.removeEventListener("pointerenter", on);
      el.removeEventListener("pointerleave", off);
    };
  }, [frame]);
  return hover;
}

export function ImageEdit({ selected, dragging, ...handles }: ImageEditProps) {
  const hover = useHover(handles.frame);
  if (!selected && !hover && !dragging) return null;
  return (
    <Suspense fallback={null}>
      <Handles {...handles} />
    </Suspense>
  );
}

export function Caption(props: CaptionProps) {
  const fig = props.attrs.caption ? <figcaption>{props.attrs.caption}</figcaption> : null;
  return (
    <Suspense fallback={fig}>
      <LazyCaption {...props} />
    </Suspense>
  );
}

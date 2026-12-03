import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

export const LONG_PRESS_MS = 500;
export const LONG_PRESS_MOVE_PX = 8;

export interface LongPressPoint {
  clientX: number;
  clientY: number;
}

interface Options {
  delay?: number;
  tolerance?: number;
}

/** Touch/pen long-press; movement cancels it and the click following a successful press is swallowed. */
export function useLongPress(onLongPress: (point: LongPressPoint) => void, options: Options = {}) {
  const callback = useRef(onLongPress);
  callback.current = onLongPress;
  const delay = options.delay ?? LONG_PRESS_MS;
  const tolerance = options.tolerance ?? LONG_PRESS_MOVE_PX;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const fired = useRef(false);
  const suppressClick = useRef(false);

  const clear = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  }, []);

  useEffect(() => clear, [clear]);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.pointerType !== "touch" && event.pointerType !== "pen")) return;
    clear();
    fired.current = false;
    suppressClick.current = false;
    const point = { id: event.pointerId, x: event.clientX, y: event.clientY };
    start.current = point;
    timer.current = setTimeout(() => {
      timer.current = null;
      fired.current = true;
      suppressClick.current = true;
      callback.current({ clientX: point.x, clientY: point.y });
    }, delay);
  }, [clear, delay]);

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const point = start.current;
    if (!point || point.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - point.x, event.clientY - point.y) > tolerance) clear();
  }, [clear, tolerance]);

  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (start.current?.id === event.pointerId) clear();
  }, [clear]);

  const onPointerCancel = useCallback(() => {
    clear();
    fired.current = false;
    suppressClick.current = false;
  }, [clear]);

  const onClickCapture = useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (!suppressClick.current) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick.current = false;
    fired.current = false;
  }, []);

  const onContextMenuCapture = useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (!fired.current) return;
    event.preventDefault();
    event.stopPropagation();
    fired.current = false;
  }, []);

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClickCapture, onContextMenuCapture };
}

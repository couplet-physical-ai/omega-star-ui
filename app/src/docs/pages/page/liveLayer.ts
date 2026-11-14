// The page's live layer (Yjs, the room, the disk copy, the live static view) loads after the page paints, in its
// own chunk: a viewer's first paint never waits for it. DocBody starts it; others use it once it is in.

export type LiveLayer = typeof import("./liveLayerImpl");

let mod: LiveLayer | null = null;
let loading: Promise<LiveLayer> | null = null;

/** The layer if it is in (nothing of a page is held before that). */
export const liveLayer = (): LiveLayer | null => mod;

export function loadLiveLayer(): Promise<LiveLayer> {
  loading ??= import("./liveLayerImpl").then((m) => (mod = m));
  return loading;
}

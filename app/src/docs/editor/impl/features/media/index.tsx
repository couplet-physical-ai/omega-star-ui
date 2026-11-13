// Feature "media" (M2): uploads (paste, drop, pickers), image controls and viewer, files, embeds, link cards.
// Owner: the media worker; see impl/features/README.md.
import { lazy, Suspense } from "react";
import type { Feature, OverlayProps } from "../types";
import { mediaChrome } from "../../../views/media";
import { mediaExtension } from "./extension";
import { loadChrome } from "./lazy";

const Overlay = lazy(() => import("./Overlay").then((m) => ({ default: m.MediaOverlay })));

/** The overlay (toolbar, prompts, drop line, viewer) is its own chunk, loaded as soon as the editor mounts. */
function MediaOverlay(props: OverlayProps) {
  return (
    <Suspense fallback={null}>
      <Overlay {...props} />
    </Suspense>
  );
}

mediaChrome.ImageHandles = lazy(() => loadChrome().then((m) => ({ default: m.ImageHandles })));
mediaChrome.Caption = lazy(() => loadChrome().then((m) => ({ default: m.Caption })));
mediaChrome.EmbedHandle = lazy(() => loadChrome().then((m) => ({ default: m.EmbedHandle })));

export const feature: Feature = {
  name: "media",
  extensions: (ctx) => [mediaExtension(ctx)],
  Overlay: MediaOverlay,
};

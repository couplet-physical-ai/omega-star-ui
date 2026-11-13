// Docs' shareable addresses: the https link for a space, a page or a block (what Copy link copies), on the server
// links point at (the web app's own origin, else Settings › Omegastar).

import { shareServer } from "../../shell/share/copy";
import { docsLinkPath } from "../../shell/deepLink";
import type { PageRef } from "../../omega";

export function docsWebLinkFor(ref: PageRef): string {
  return `${shareServer()}/app/${docsLinkPath(ref) ?? "docs"}`;
}

/** The https link of a page, or of an anchor in it (`h-<blockId>` heading, `b-<blockId>` block). */
export const docsWebLink = (spaceKey: string, pageId: string, anchor?: string | null) =>
  docsWebLinkFor({ kind: "docs.page", params: { ds: spaceKey, pg: pageId, ...(anchor ? { a: anchor } : {}) } });

/** The short link (`/d/{id}`): survives moves between spaces. */
export const docsShortLink = (pageId: string) => `${shareServer()}/d/${pageId}`;

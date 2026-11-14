// The one Docs data context per window: the transport, the typed API on it, the read cache and the event stream.
// Tests swap the transport for the in-memory fake (./fake.ts) with setDocsTransport.

import { DocsCache } from "./cache";
import { docsApi, type DocsApi } from "./client";
import { DocsEvents } from "./events";
import { liveTransport, type DocsTransport } from "./transport";
import { setKvOwner } from "./kv";
import { docsOwner } from "../../shell/docsHost";
import { onDocsPersonReplaced, watchDocsOwner } from "./person";

let transport: DocsTransport | null = null;
let api: DocsApi | null = null;
export const cache = new DocsCache();
export const events = new DocsEvents(cache, () => docsTransport().stream);
// Another person signed in, or the computer signed out: nothing read for the last one stays in memory.
onDocsPersonReplaced(() => cache.clear());
watchDocsOwner();

export function docsTransport(): DocsTransport {
  return (transport ??= liveTransport());
}

export function docs(): DocsApi {
  return (api ??= docsApi(docsTransport()));
}

/** Tests and harnesses: use this transport from now on (and start from an empty cache). */
export function setDocsTransport(t: DocsTransport | null) {
  transport = t;
  api = null;
  cache.clear();
}

/** Disk copies are per person: the signed-in person's id (from the platform's /me), or nobody yet. */
export function syncOwner(): string | null {
  const id = docsOwner();
  if (id) setKvOwner(id);
  return id;
}

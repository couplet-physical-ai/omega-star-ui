// GET /platform/layout, conditionally where it can be (CONTRACT §4): the web build sends If-None-Match and a 304
// costs nothing. The desktop app's Rust calls carry no headers, so there the store compares revisions instead.
import { isDesktop } from "../../omega";
import { ConnectError, devProxy, failure } from "../../omega/connect";
import { isWebDeploy } from "../../omega/platform";
import * as api from "../api";
import { isDemoMode } from "../../demo/mode";
import type { LayoutInputs } from "./types";

const PATH = "/api/v1/platform/layout";
const TIMEOUT_MS = 20_000;

/** The same-origin web build, not the dev proxy: the one place this window can send its own headers. */
const conditional = () => !isDemoMode() && isWebDeploy && !isDesktop && !devProxy();

/** The inputs, or null when the server says they are still `etag` (304). */
export async function fetchLayoutInputs(etag?: string): Promise<LayoutInputs | null> {
  if (!etag || !conditional()) return api.layoutInputs();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const headers = { Accept: "application/json", "If-None-Match": `"${etag}"` };
    const res = await fetch(PATH, { headers, credentials: "same-origin", cache: "no-store", signal: ctl.signal });
    if (res.status === 304) return null;
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) throw failure(res.status, body, 0);
    return body as LayoutInputs;
  } catch (e) {
    if (e instanceof ConnectError) throw e;
    throw new ConnectError({ code: "network", message: "Can't reach Omega Star", hint: "Check you're on the Exowatt network or VPN, then try again." });
  } finally {
    clearTimeout(timer);
  }
}

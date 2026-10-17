// One read-only `Call` over omega.data for pages whose pure loaders take `(method, path) => Reply`
// (At a glance, Wiring & cables, …). omega.data is the signed-in session the mirror already uses (the
// desktop's key, the web build's cookie, the dev server's proxy). Anything but GET is refused before it
// leaves the page. Not in the ui/human barrel on purpose: importing the kit must not pull in omega.data.
//
//   import { dataCall } from "../../ui/dataCall";
//   const call = dataCall({ page: "Wiring & cables", maxAgeMs: 5_000 });

import { ConnectError, type Method, type Reply } from "../omega/connect";
import { data, toOsError } from "../omega/data";
import type { Call } from "../omega/osRest";

/** "/api/v1/serials?part_id=x&limit=200" → ("/serials", { part_id: "x", limit: "200" }). */
export function splitPath(path: string): { path: string; query: Record<string, string> } {
  const [p, qs = ""] = path.split("?");
  const query: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(qs)) query[k] = v;
  return { path: p.replace(/^\/api\/v1(?=\/|$)/, "") || "/", query };
}

export interface DataCallOptions {
  /** Lets a refresh reuse a reply this many ms old (default 10 s). */
  maxAgeMs?: number;
  /** Names the page in the read-only refusal: "<page> only reads Omega Star." (default "This page"). */
  page?: string;
}

/** A `Call` over omega.data's signed-in session. A number is `maxAgeMs` (the old copies' signature). */
export function dataCall(opts: DataCallOptions | number = {}): Call {
  const o = typeof opts === "number" ? { maxAgeMs: opts } : opts;
  const maxAgeMs = o.maxAgeMs ?? 10_000;
  const page = o.page ?? "This page";
  return async (method: Method, raw: string): Promise<Reply> => {
    if (method !== "GET") throw new ConnectError({ code: "read_only", message: `${page} only reads Omega Star.`, status: 0 });
    const { path, query } = splitPath(raw);
    const t0 = Date.now();
    try {
      const body = await data.query<unknown>(path, query, { maxAgeMs });
      return { status: 200, body, contentType: "application/json", ms: Date.now() - t0 };
    } catch (e) {
      const err = toOsError(e);
      throw new ConnectError({ status: err.status, code: err.code ?? "error", message: err.message, hint: err.hint ?? "", ms: Date.now() - t0 });
    }
  };
}

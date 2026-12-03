// Who is at the board: the Omegastar sign-in (the desktop app, or the web app's SSO session), or nobody
// (a dev browser without a server, tests), in which case the Canvas page keeps its local, per-tab board.

import { isDemoMode } from "../../demo/mode";
import { isDesktop } from "../../omega";
import { isWebDeploy } from "../../omega/platform";
import { useOsStatus } from "../../omega/data/hooks";

export interface CanvasIdentity {
  signedIn: boolean;
  /** The board's `me`: the person id (lower case) is what chat mentions name. */
  me: { id: string; name: string; color: string } | null;
  /** The server's base URL, for links. */
  serverUrl: string;
}

const PRESENCE = ["#E5484D", "#F76B15", "#D6A400", "#30A46C", "#12A594", "#0090FF", "#3E63DD", "#8E4EC6", "#D6409F"];

/** Copper's presence colour for an id (FNV-1a over the lower-cased bytes), so every client agrees. */
export function stableColor(seed: string): string {
  let h = 2166136261;
  for (const b of new TextEncoder().encode(seed.toLowerCase())) h = Math.imul(h ^ b, 16777619) >>> 0;
  return PRESENCE[h % PRESENCE.length];
}

/** The web app's links start at this page's own origin until the status says otherwise. */
const ownOrigin = () => (isWebDeploy && typeof location !== "undefined" ? location.origin : "");

function useServerIdentity(): CanvasIdentity | null {
  const s = useOsStatus();
  const a = s.account;
  const id = a?.personId?.toLowerCase();
  const me = id ? { id, name: a?.name || a?.email || "You", color: stableColor(id) } : null;
  return { signedIn: s.signedIn && !!me, me, serverUrl: s.serverUrl || ownOrigin() };
}

const noIdentity = (): CanvasIdentity | null => null;

/** Whether this build reaches the server's canvases: the desktop app (through Rust) or the web app (same origin). */
export const reachesServer = (desktop = isDesktop, web = isWebDeploy) => desktop || web;

/** Demo boards always stay local; other builds keep their existing server reachability rule. */
export function useCanvasIdentity(): CanvasIdentity | null {
  const identity = reachesServer() ? useServerIdentity() : noIdentity();
  return isDemoMode() ? null : identity;
}

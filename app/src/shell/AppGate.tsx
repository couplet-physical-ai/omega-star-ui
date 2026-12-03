// The whole app sits behind Omegastar's Exowatt SSO: until someone signs in through it with an
// @exowatt.com account, the window shows only this card. A pasted key never opens it.

import { useState, type ReactNode } from "react";
import { isDesktop, omega } from "../omega";
import { isDemoMode } from "../demo/mode";
import { data, useMirrorMeta, useOsStatus, type OsStatus } from "../omega/data";
import { useAppearance } from "./appearance";
import { docsForget, docsLeaving } from "./docsLeave";
import { SignInCard } from "./SignInCard";
import { WindowControls, hasOwnWindowControls } from "./WindowControls";
import { isMobileApp } from "../omega/platform";
import "./signin.css";

export const EXOWATT_DOMAIN = "@exowatt.com";
/** How Omegastar names an SSO sign-in: the app's OAuth key, or the web build's Google SSO cookie session. */
const SSO_VIAS = ["oauth", "oauth_key", "oauthkey", "session"];
/** The browser dev build signs in with the dev proxy's key (vite.config.ts), never on desktop. */
const DEV_VIA = "dev";

export type AppGateState = "pending" | "signed-out" | "wrong-account" | "ok";

export const isExowattEmail = (email: string | null | undefined) => (email ?? "").trim().toLowerCase().endsWith(EXOWATT_DOMAIN);

/** Signed in through the SSO (on desktop), or through the dev proxy in a plain browser. */
export function isSsoSignIn(via: string | null, desktop: boolean): boolean {
  const v = (via ?? "").toLowerCase();
  return SSO_VIAS.includes(v) || (!desktop && v === DEV_VIA);
}

export function appGateState(s: OsStatus, known: boolean, desktop = omega.isDesktop, demoMode = isDemoMode()): AppGateState {
  if (!known) return "pending";
  if (!s.signedIn || !s.account) return "signed-out";
  const demo = demoMode && (s.via ?? "").toLowerCase() === "demo" && (s.account.email ?? "").trim().toLowerCase() === "demo@exowatt.com";
  return (demo || isSsoSignIn(s.via, desktop)) && isExowattEmail(s.account.email) ? "ok" : "wrong-account";
}

export function AppGate({ children }: { children: ReactNode }) {
  useAppearance(); // the theme applies before the shell exists
  const status = useOsStatus();
  const meta = useMirrorMeta();
  const state = appGateState(status, meta.statusKnown);
  if (state === "ok") return <>{children}</>;
  return (
    <div className={`app-gate${isMobileApp ? " is-mobile" : ""}`} data-tauri-drag-region>
      <div className="app-gate-bar" data-tauri-drag-region>
        {hasOwnWindowControls() && <WindowControls />}
      </div>
      {state !== "pending" && (
        <main className="os-gate-card" data-tauri-drag-region>
          {state === "signed-out" ? <SignInCard notice={status.error} /> : <WrongAccount status={status} />}
        </main>
      )}
    </div>
  );
}

/** Signed in, but not in a way that opens the app: another domain, or a pasted key. */
function WrongAccount({ status }: { status: OsStatus }) {
  const [busy, setBusy] = useState(false);
  const email = status.account?.email ?? "";
  const exowatt = isExowattEmail(email);
  const signOut = async () => {
    setBusy(true);
    try {
      // The person leaving: the same Docs removal as the account menu's sign-out (no dialog here).
      await docsForget(docsLeaving(isDesktop));
      await data.signOut();
    } finally {
      setBusy(false);
    }
  };
  return (
    <SignInCard
      title={exowatt ? "Sign in with Google to continue" : "Use your Exowatt account"}
      lead={
        exowatt ? (
          <p className="muted">You're signed in another way. Sign in with Google to continue.</p>
        ) : (
          <p className="muted">
            <span className="os-who">{email || "This account"}</span> isn't an Exowatt account. Use your {EXOWATT_DOMAIN} Google account.
          </p>
        )
      }
      extra={
        <button type="button" className="btn ghost os-secondary" disabled={busy} onClick={() => void signOut()}>
          Sign out
        </button>
      }
    />
  );
}

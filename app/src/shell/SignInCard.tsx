// The sign-in card: Sign in with Exowatt (Omegastar's Google SSO; in a plain browser, the dev
// server's key). No other way in: the app gate (./AppGate.tsx), pages and Settings use it.

import { useState, type ReactNode } from "react";
import { data, OsError, useOsStatus } from "../omega/data";
import { hostOf } from "./osFormat";
import { asset, isWebDeploy } from "../omega/platform";
import "./signin.css";

const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const message = (e: unknown) => {
  if (e instanceof OsError) return e.hint ? `${e.message}. ${e.hint}` : e.message;
  return e instanceof Error ? e.message : String(e);
};

interface CardProps {
  compact?: boolean;
  title?: string;
  /** Replaces the line about where the data comes from. */
  lead?: ReactNode;
  /** Under the sign-in button (the gate's Sign out). */
  extra?: ReactNode;
  /** A reason from before this card (the server refused the saved key). */
  notice?: string | null;
}

export function SignInCard({ compact = false, title = "Sign in to Omegastar", lead, extra, notice }: CardProps) {
  const status = useOsStatus();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const host = status.serverUrl ? hostOf(status.serverUrl) : "omegastar.exowatt.com";

  const signIn = async () => {
    setWaiting(true);
    setError(null);
    try {
      await data.signIn();
    } catch (e) {
      setError(message(e));
    } finally {
      setWaiting(false);
    }
  };
  const cancel = () => {
    setWaiting(false);
    void data.cancelSignIn();
  };

  return (
    <div className={`os-signin${compact ? " compact" : ""}`} role="group" aria-label="Sign in to Omegastar">
      {!compact && <img className="os-signin-mark" src={asset("/brand/logo-tile.svg")} alt="" draggable={false} />}
      {!compact && <h2>{title}</h2>}
      {lead ?? (
        <p className="muted">
          Use your @exowatt.com Google account. Parts, stock, builds, sites and faults come from the shared Omegastar at <span className="os-host">{host}</span>
          {isDesktop || isWebDeploy ? "." : ", through this dev server's key."}
        </p>
      )}
      {waiting ? (
        <div className="os-wait" role="status">
          <span className="os-spinner" aria-hidden />
          <span>{isDesktop ? "Waiting for your browser…" : "Signing in…"}</span>
          <button type="button" className="btn ghost" onClick={cancel}>
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" className="btn primary os-primary" onClick={() => void signIn()}>
          Sign in with Exowatt
        </button>
      )}
      {extra}
      {(error ?? notice) && (
        <p className="os-error" role="alert">
          {error ?? notice}
        </p>
      )}
    </div>
  );
}

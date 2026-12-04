// The sign-in card: one "Sign in with Google" button (Omegastar's Google SSO in the default
// browser, where Google's session already is; Omegastar's consent page is skipped, prompt=login;
// in a plain browser, the dev server's key). No other way in: the app gate (./AppGate.tsx), pages and Settings use it.
// The words: Omega Star is the app; the server is never named on screen unless it isn't production.

import { useState, type ReactNode } from "react";
import { data, OsError, useOsStatus } from "../omega/data";
import { hostOf } from "./osFormat";
import { asset, isMobileApp, isWebDeploy } from "../omega/platform";
import { DemoEntry } from "../demo/DemoEntry";
import "./signin.css";

const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
/** Closing the sign-in window (or Cancel) isn't an error worth a red line. */
const cancelled = (e: unknown) => e instanceof OsError && e.code === "cancelled";
const raw = (e: unknown) => {
  if (e instanceof OsError) return e.hint ? `${e.message}. ${e.hint}` : e.message;
  return e instanceof Error ? e.message : String(e);
};
/** The production server: anything else gets a small "Test server" chip under the button. */
export const PRODUCTION_HOST = "omegastar.exowatt.com";

/** A sign-in failure in three plain cases; the raw text goes behind Details. */
export function signInError(e: unknown): { line: string; details: string } {
  const details = raw(e);
  const code = e instanceof OsError ? e.code ?? "" : "";
  const status = e instanceof OsError ? e.status : 0;
  if (/cancel/i.test(code) || /cancel(l)?ed|closed the (window|tab)|user denied|access_denied/i.test(details))
    return { line: "Google sign-in was cancelled.", details };
  if (/bad_gateway|network|unreachable|timeout/i.test(code) || status === 502 || status === 503 || status === 504 ||
      /failed to fetch|networkerror|load failed|could not connect|connection (refused|reset)|timed? ?out|dns|unreachable|offline|error sending request/i.test(details))
    return { line: "Can't reach Omega Star. Check you're on the Exowatt network or VPN.", details };
  return { line: "Sign-in didn't work. Try again.", details };
}

/** Why a saved sign-in stopped working (the gate's notice), in words. */
export function signInNotice(notice: string | null | undefined): { line: string; details: string } | null {
  if (!notice) return null;
  if (/refused|revoked|expired|unauthori[sz]ed|401/i.test(notice)) return { line: "Your sign-in expired. Sign in again to continue.", details: notice };
  return signInError(new Error(notice));
}

/** Google's "G", as on its sign-in buttons. */
export function GoogleG({ size = 16 }: { size?: number }) {
  return (
    <svg className="google-g" width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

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

export function SignInCard({ compact = false, title = "Sign in to Omega Star", lead, extra, notice }: CardProps) {
  const status = useOsStatus();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<{ line: string; details: string } | null>(null);
  const host = status.serverUrl ? hostOf(status.serverUrl) : PRODUCTION_HOST;
  const testServer = host !== PRODUCTION_HOST;
  const shown = error ?? signInNotice(notice);

  const signIn = async () => {
    setWaiting(true);
    setError(null);
    try {
      await data.signIn();
    } catch (e) {
      if (!cancelled(e)) setError(signInError(e));
    } finally {
      setWaiting(false);
    }
  };
  const cancel = () => {
    setWaiting(false);
    void data.cancelSignIn();
  };

  return (
    <div className={`os-signin${compact ? " compact" : ""}`} role="group" aria-label={title}>
      {!compact && <img className="os-signin-mark" src={asset("/brand/logo-tile.svg")} alt="" draggable={false} />}
      {!compact && <h2>{title}</h2>}
      {lead ?? <p className="muted">{isMobileApp ? "For Exowatt employees: sign in with your @exowatt.com account." : "Sign in with your Exowatt Google account."}</p>}
      {waiting ? (
        <div className="os-wait" role="status">
          <span className="os-spinner" aria-hidden />
          <span>{isMobileApp ? "Waiting for Google…" : isDesktop ? "Finish in your browser…" : "Signing in…"}</span>
          <button type="button" className="btn ghost" onClick={cancel}>
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" className="btn primary os-primary os-google" onClick={() => void signIn()}>
          <GoogleG />
          Sign in with Google
        </button>
      )}
      {!compact && !waiting && <DemoEntry />}
      {extra}
      {shown && (
        <div className="os-error" role="alert">
          <p>{shown.line}</p>
          {shown.details && shown.details !== shown.line && (
            <details className="os-error-details">
              <summary>Details</summary>
              <p>{shown.details}</p>
            </details>
          )}
        </div>
      )}
      {testServer && !compact && (
        <p className="os-server-chip" title={status.serverUrl ?? undefined}>
          {isDesktop || isWebDeploy ? "Test server" : "Test server (this dev build)"}: <span className="os-host">{host}</span>
        </p>
      )}
    </div>
  );
}

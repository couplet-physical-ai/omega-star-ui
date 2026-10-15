// The sign-in card: Sign in with Exowatt (browser SSO; in a plain browser, the dev server's
// key), or paste an API key, or carry on without server data. Used by the gate and Settings.

import { useId, useState } from "react";
import { KeyRound } from "lucide-react";
import { data, OsError, useOsStatus } from "../omega/data";
import { hostOf } from "./osFormat";
import { isWebDeploy } from "../omega/platform";
import { skipSignIn } from "./signInSkip";
import "./signin.css";

const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const message = (e: unknown) => {
  if (e instanceof OsError) return e.hint ? `${e.message}. ${e.hint}` : e.message;
  return e instanceof Error ? e.message : String(e);
};

function KeyForm({ onError }: { onError(m: string | null): void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  const go = async () => {
    setBusy(true);
    onError(null);
    try {
      await data.signInWithKey(key.trim());
      setKey("");
    } catch (e) {
      onError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
    <form className="os-key" onSubmit={(e) => (e.preventDefault(), key.trim() && void go())}>
      <label htmlFor={id} className="sr-only">API key</label>
      <input id={id} className="field mono" type="password" autoComplete="off" spellCheck={false} placeholder="os_…" value={key} autoFocus onChange={(e) => setKey(e.target.value)} />
      <button type="submit" className="btn" disabled={busy || !key.trim()}>
        {busy ? "Checking…" : "Sign in"}
      </button>
    </form>
    <p className="os-key-note">{isDesktop ? "Kept in the keychain as the Omegastar key (Settings › Connections)." : "Used for this browser session only."}</p>
    </>
  );
}

export function SignInCard({ compact = false }: { compact?: boolean }) {
  const status = useOsStatus();
  const [waiting, setWaiting] = useState(false);
  const [withKey, setWithKey] = useState(false);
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
      {!compact && <img className="os-signin-mark" src={`${import.meta.env.BASE_URL}brand/mark-192.png`} alt="" draggable={false} />}
      {!compact && <h2>Sign in to Omegastar</h2>}
      <p className="muted">
        Parts, stock, builds, sites and faults come from the shared Omegastar at <span className="os-host">{host}</span>
        {isDesktop || isWebDeploy ? "." : ", through this dev server's key."}
      </p>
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
      {isWebDeploy ? null : withKey ? (
        <KeyForm onError={setError} />
      ) : (
        <button type="button" className="btn ghost os-secondary" onClick={() => setWithKey(true)}>
          <KeyRound aria-hidden /> Use an API key
        </button>
      )}
      {error && (
        <p className="os-error" role="alert">
          {error}
        </p>
      )}
      {!compact && (
        <button type="button" className="os-skip" onClick={skipSignIn}>
          Continue without data
        </button>
      )}
    </div>
  );
}

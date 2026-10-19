// A sync or load failure in people's words: what happened, how old the data on screen is, and the
// one thing to do (Retry, plus the settings page that matches the error). Status · code is in Details.

import { RotateCcw, Settings2 } from "lucide-react";
import type { OsError } from "../../../omega/data";
import { openAccountSettings } from "../../../shell/osFormat";
import { isWebDeploy } from "../../../omega/platform";
import { ErrorNote, When } from "../../../ui/human";

const openConnections = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "connections" } }));
const capital = (s: string) => (/^[a-z]/.test(s) ? s[0].toUpperCase() + s.slice(1) : s);

export type ErrorKind = "network" | "signin" | "forbidden" | "conflict" | "rejected" | "other";
const NETWORK = /\b(fetch|network|connect(ion)?|timed? ?out|unreachable|dns|offline|refused to connect)\b/i;

/** Text errors (sync status, commands) carry no HTTP status: their code and wording say what kind. */
export function errorKind(e: OsError): ErrorKind {
  const c = e.code ?? "";
  if (e.status === 401 || /unauthori[sz]ed|unauthenticated|expired/.test(c)) return "signin";
  if (e.status === 403 || c === "forbidden") return "forbidden";
  if (e.status === 409 || c === "conflict") return "conflict";
  if (e.status === 400 || e.status === 422 || c === "invalid" || c === "validation") return "rejected";
  if (!e.status && (c === "network" || NETWORK.test(e.message))) return "network";
  return "other";
}
type Kind = ErrorKind;

const HEADLINE: Record<Kind, string> = {
  network: "Can't reach Omega Star",
  signin: "Omega Star needs you to sign in again",
  forbidden: "This account can't read this from Omega Star",
  conflict: "Couldn't load the latest from Omega Star",
  rejected: "Couldn't load the latest from Omega Star",
  other: "Couldn't load the latest from Omega Star",
};

function SettingsAction({ kind }: { kind: Kind }) {
  if (kind === "signin")
    return (
      <button type="button" className="btn ghost" onClick={openAccountSettings}>
        <Settings2 aria-hidden /> Account settings
      </button>
    );
  if (kind === "network" && !isWebDeploy)
    return (
      <button type="button" className="btn ghost" onClick={openConnections}>
        <Settings2 aria-hidden /> Connection settings
      </button>
    );
  return null;
}

/**
 * `since`: when the data on screen was last loaded ("Showing data from 5 min ago"). `title` overrides the headline.
 * `stale`: rows are still on screen; without a `since` the card says "Showing the last loaded data".
 */
export function ErrorCard({ error, onRetry, title, since, stale }: { error: OsError; onRetry(): void; title?: string; since?: string | null; stale?: boolean }) {
  const kind = errorKind(error);
  const tag = [error.status || "", error.code ?? ""].filter(Boolean).join(" · ");
  const headline = title && title !== "Omega Star" ? title : HEADLINE[kind];
  return (
    <ErrorNote
      className="lt-error-note"
      title={headline}
      detail={`${capital(error.message)}${tag ? ` (${tag})` : ""}`}
      action={
        <>
          <button type="button" className="btn" onClick={onRetry}>
            <RotateCcw aria-hidden /> Retry
          </button>
          <SettingsAction kind={kind} />
        </>
      }
    >
      {since ? (
        <>
          Showing data from <When ts={since} />.{" "}
        </>
      ) : stale ? (
        "Showing the last loaded data. "
      ) : null}
      {error.hint ? `${capital(error.hint)}.`.replace(/([.!?])\.$/, "$1") : null}
    </ErrorNote>
  );
}

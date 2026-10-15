// The server's error as a card: message, status · code, its hint, and what to do next (Retry,
// Settings › Account for the sign-in, Settings › Connections for a pasted key or the URL).

import { RotateCcw, Settings2 } from "lucide-react";
import type { OsError } from "../../../omega/data";
import { openAccountSettings } from "../../../shell/osFormat";
import { isWebDeploy } from "../../../omega/platform";

const openConnections = () => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "connections" } }));
const capital = (s: string) => (/^[a-z]/.test(s) ? s[0].toUpperCase() + s.slice(1) : s);

export function ErrorCard({ error, onRetry, title }: { error: OsError; onRetry(): void; title?: string }) {
  const tag = [error.status || "", error.code ?? ""].filter(Boolean).join(" · ");
  return (
    <div className="lt-error" role="alert">
      <div className="lt-error-head">
        <strong>
          {title ? `${title}: ` : ""}
          {capital(error.message)}
        </strong>
        {tag && <span className="lt-error-code">{tag}</span>}
      </div>
      {error.hint && <p className="lt-error-hint">{error.hint}</p>}
      <div className="lt-error-actions">
        <button type="button" className="btn" onClick={onRetry}>
          <RotateCcw aria-hidden /> Retry
        </button>
        <button type="button" className="btn ghost" onClick={openAccountSettings}>
          <Settings2 aria-hidden /> Settings › Account
        </button>
        {!isWebDeploy && (
          <button type="button" className="btn ghost" onClick={openConnections}>
            Settings › Connections
          </button>
        )}
      </div>
    </div>
  );
}

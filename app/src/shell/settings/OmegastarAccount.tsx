// Settings › Account: who is signed in (picture from Bingo when connected, else initials; their
// Bingo page), then one status line — "Up to date · 3,412 records saved on this computer · synced
// 2 min ago" — with Sync now. How many of each kind, the server and the sign-in method are under
// "Show details"; Re-download all data and Sign out ask first in the app's own dialog.

import { useState } from "react";
import { isDesktop } from "../../omega";
import { data, useOsStatus, type OsStatus } from "../../omega/data";
import { openInWindow } from "../../pages/embed/embed";
import { ConfirmDialog, humanError, kindWord } from "../../ui/human";
import { Avatar } from "../account/AccountRow";
import { useIdentity } from "../account/identity";
import { useSignOut } from "../account/SignOut";
import { Callout } from "../agent/SettingsKit";
import { PRODUCTION_HOST, SignInCard } from "../SignInCard";
import { agoWords, hostOf, syncLabel, syncTone, viaLabel } from "../osFormat";
import "../signin.css";

/** A mirror table's name ("bom_lines") as the things it holds ("BOM lines"). */
export function tableWords(table: string, n: number): string {
  if (table === "people") return n === 1 ? "Person" : "People";
  const one = table.replace(/ies$/, "y").replace(/(ch|sh|x)es$/, "$1").replace(/s$/, "");
  const word = kindWord(one).label;
  return n === 1 ? word : /s$/.test(word) ? word : `${word}s`;
}

/** "just now", "2 min ago", "3 hours ago", or the clock for older (osFormat; re-exported for callers here). */
export { agoWords };

function Counts({ counts }: { counts: Record<string, number> }) {
  const entries = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([t, n]) => [tableWords(t, n), n] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return <p className="muted">Nothing saved yet.</p>;
  return (
    <dl className="os-counts" aria-label="Saved on this computer">
      {entries.map(([t, n]) => (
        <div key={t}>
          <dt>{t}</dt>
          <dd>{n.toLocaleString()}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Who: the picture (from Bingo, when connected) or initials, the name and email, their Bingo page. */
function Who() {
  const me = useIdentity();
  return (
    <div className="set-account-who os-who-head">
      <Avatar name={me.name} email={me.email} picture={me.picture} size={40} />
      <span className="os-who-text">
        <span className="set-account-name">{me.name || "—"}</span>
        <span className="set-sub">{me.email}</span>
      </span>
      {me.profileUrl && (
        <button type="button" className="btn ghost" onClick={() => void openInWindow(me.profileUrl!, me.name ?? "Bingo", isDesktop)}>
          Open Bingo profile
        </button>
      )}
    </div>
  );
}

function SignedIn({ s, run, busy }: { s: OsStatus; run(fn: () => Promise<unknown>): void; busy: boolean }) {
  const tone = syncTone(s);
  const total = Object.values(s.counts).reduce((a, n) => a + n, 0);
  const out = useSignOut();
  const [redownload, setRedownload] = useState(false);
  const host = s.serverUrl ? hostOf(s.serverUrl) : PRODUCTION_HOST;
  return (
    <>
      <Who />
      <div className="os-status-line" role="status">
        <span className={`os-dot ${tone}${s.syncing ? " syncing" : ""}`} aria-hidden />
        <span>
          <strong>{syncLabel(s)}</strong>
          <span className="muted">
            {" "}· {total.toLocaleString()} {total === 1 ? "record" : "records"} saved on this computer · synced {agoWords(s.lastSyncAt)}
          </span>
        </span>
        <button type="button" className="btn" disabled={busy || s.syncing} onClick={() => run(() => data.syncNow())}>
          Sync now
        </button>
      </div>
      <details className="os-details">
        <summary>Show details</summary>
        <Counts counts={s.counts} />
        <p className="set-sub">
          {host !== PRODUCTION_HOST && (
            <>
              Server: <span className="os-host">{host}</span> ·{" "}
            </>
          )}
          Signed in with {viaLabel(s.via)}
        </p>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => setRedownload(true)}>
          Re-download all data
        </button>
      </details>
      <div className="row">
        <button type="button" className="btn ghost" disabled={busy} onClick={out.ask}>
          Sign out
        </button>
      </div>
      {out.dialog}
      <ConfirmDialog
        open={redownload}
        title="Re-download all data?"
        verb="Re-download"
        onCancel={() => setRedownload(false)}
        onConfirm={() => {
          setRedownload(false);
          run(() => data.clearCache());
        }}
      >
        Fixes stale or missing records. Takes about a minute.
      </ConfirmDialog>
    </>
  );
}

export function OmegastarAccount() {
  const s = useOsStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const problem = error ?? (s.signedIn && s.error ? new Error(s.error) : null);
  const words = problem ? humanError(problem) : null;
  return (
    <div className="ag-set os-account" aria-label="Your account">
      {s.signedIn ? <SignedIn s={s} run={(fn) => void run(fn)} busy={busy} /> : <SignInCard compact notice={s.error} />}
      {words && (
        <Callout>
          {words.title}. {words.line}
          {words.details && (
            <details className="os-error-details">
              <summary>Details</summary>
              <p>{words.details}</p>
            </details>
          )}
        </Callout>
      )}
    </div>
  );
}

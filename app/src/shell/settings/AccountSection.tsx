// Settings › Account: the shared Omegastar this app reads — server, who is signed in and how,
// live sync state (seq, last sync, rows per type), Sync now, Sign out and Clear cache.

import { useState, type ReactNode } from "react";
import { data, useOsStatus, type OsStatus } from "../../omega/data";
import { Callout } from "../agent/SettingsKit";
import { SignInCard } from "../SignInCard";
import { unskipSignIn } from "../signInSkip";
import { clock, syncLabel, syncTone, viaLabel } from "../osFormat";
import "../signin.css";

const Row = ({ k, children }: { k: string; children: ReactNode }) => (
  <tr>
    <td style={{ width: 120 }} className="muted">{k}</td>
    <td>{children}</td>
  </tr>
);

function Counts({ counts }: { counts: Record<string, number> }) {
  const entries = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return <p className="muted">Nothing mirrored yet.</p>;
  return (
    <dl className="os-counts" aria-label="Rows per type">
      {entries.map(([t, n]) => (
        <div key={t}>
          <dt>{t.replace(/_/g, " ")}</dt>
          <dd>{n.toLocaleString()}</dd>
        </div>
      ))}
    </dl>
  );
}

function SignedIn({ s, run, busy }: { s: OsStatus; run(fn: () => Promise<unknown>): void; busy: boolean }) {
  const tone = syncTone(s);
  return (
    <>
      <table className="table">
        <tbody>
          <Row k="Account">
            {s.account?.name || "—"} <span className="muted">{s.account?.email}</span>
          </Row>
          <Row k="Server"><span className="mono">{s.serverUrl}</span></Row>
          <Row k="Signed in with">{viaLabel(s.via)}</Row>
          <Row k="Sync">
            <span className="os-sync">
              <span className={`os-dot ${tone}${s.syncing ? " syncing" : ""}`} aria-hidden />
              {syncLabel(s)}
              <span className="muted">· seq {s.seq.toLocaleString()} · last {clock(s.lastSyncAt)}</span>
            </span>
          </Row>
        </tbody>
      </table>
      <h3>On this machine</h3>
      <Counts counts={s.counts} />
      <div className="row">
        <button type="button" className="btn" disabled={busy} onClick={() => run(() => data.syncNow())}>
          Sync now
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => confirm("Drop the local copy and download everything again?") && run(() => data.clearCache())}>
          Clear cache
        </button>
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={() => confirm("Sign out of Omegastar on this machine? The key is revoked; pages show no server data until you sign in again.") && run(async () => (await data.signOut(), unskipSignIn()))}
        >
          Sign out
        </button>
      </div>
    </>
  );
}

export function AccountSection() {
  const s = useOsStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ag-set os-account" aria-label="Account settings">
      {s.signedIn ? (
        <SignedIn s={s} run={(fn) => void run(fn)} busy={busy} />
      ) : (
        <>
          {s.serverUrl && (
            <p className="ag-set-hint">
              Server <span className="mono">{s.serverUrl}</span>
            </p>
          )}
          <SignInCard compact />
        </>
      )}
      {(error || s.error) && <Callout>{error ?? s.error}</Callout>}
    </div>
  );
}

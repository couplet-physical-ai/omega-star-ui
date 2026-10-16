// Settings › Account › Omegastar: who is signed in (picture from Bingo when connected, else
// initials; their Bingo page), the server this app reads and how it signed in, live sync state
// (seq, last sync, rows per type), Sync now, Sign out and Clear cache.

import { useState, type ReactNode } from "react";
import { isDesktop } from "../../omega";
import { data, useOsStatus, type OsStatus } from "../../omega/data";
import { openInWindow } from "../../pages/embed/embed";
import { Avatar } from "../account/AccountRow";
import { useIdentity } from "../account/identity";
import { Callout } from "../agent/SettingsKit";
import { SignInCard } from "../SignInCard";
import { clock, SIGN_OUT_CONFIRM, syncLabel, syncTone, viaLabel } from "../osFormat";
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
  return (
    <>
      <Who />
      <table className="table">
        <tbody>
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
          onClick={() => confirm(SIGN_OUT_CONFIRM) && run(() => data.signOut())}
        >
          Sign out
        </button>
      </div>
    </>
  );
}

export function OmegastarAccount() {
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
    <div className="ag-set os-account" aria-label="Omegastar account">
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

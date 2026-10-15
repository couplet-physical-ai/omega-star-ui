// SignInGate: wraps the body of a server-backed page. Signed out → the sign-in card; signed in
// with nothing mirrored yet → a skeleton (after 120 ms, so a fast load never flashes); offline
// → the page plus a slim "showing data from 10:42" banner. The shell and local pages never wait.

import { useEffect, useState, type ReactNode } from "react";
import { data, mirror, useMirrorMeta, useOsStatus, type OsStatus } from "../omega/data";
import { SignInCard } from "./SignInCard";
import { useSignInSkipped } from "./signInSkip";
import { clock, openAccountSettings } from "./osFormat";
import "./signin.css";

export type GateState = "pending" | "signed-out" | "skipped" | "syncing" | "offline" | "ready";

export interface OsGate {
  state: GateState;
  status: OsStatus;
  /** Render the page body (with mirror data, possibly stale). */
  show: boolean;
  signedIn: boolean;
}

const SKELETON_DELAY_MS = 120;

/** Signed in with nothing to show yet: the first mirror load or snapshot is still on its way. */
const awaitingData = (s: OsStatus, loaded: boolean) => !loaded || (mirror.seq === 0 && s.seq === 0 && s.online && (s.syncing || !s.lastSyncAt));

function gateState(status: OsStatus, known: boolean, loaded: boolean, skipped: boolean): GateState {
  if (!known) return "pending";
  if (!status.signedIn) return skipped ? "skipped" : "signed-out";
  if (awaitingData(status, loaded)) return "syncing";
  return status.online ? "ready" : "offline";
}

/** The gate's view for pages that draw their own states. */
export function useOsGate(): OsGate {
  const status = useOsStatus();
  const meta = useMirrorMeta();
  const skipped = useSignInSkipped();
  const state = gateState(status, meta.statusKnown, meta.loaded, skipped);
  return { state, status, show: state === "ready" || state === "offline" || state === "skipped", signedIn: status.signedIn };
}

/** Renders `children` only after `ms`: a load faster than that shows nothing at all. */
export function Delayed({ ms = SKELETON_DELAY_MS, children }: { ms?: number; children: ReactNode }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return on ? <>{children}</> : null;
}

export function GateSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="os-skeleton" aria-busy="true" aria-label="Loading Omegastar data">
      <div className="os-sk os-sk-title" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="os-sk os-sk-row" style={{ width: `${92 - ((i * 13) % 30)}%` }} />
      ))}
    </div>
  );
}

function Banner({ gate }: { gate: OsGate }) {
  if (gate.state === "offline")
    return (
      <div className="os-banner offline" role="status">
        <span className="os-dot offline" aria-hidden />
        <span>Offline — showing data from {clock(gate.status.lastSyncAt)}</span>
        <button type="button" className="os-banner-act" onClick={() => void data.syncNow()}>
          Retry
        </button>
      </div>
    );
  return (
    <div className="os-banner out" role="status">
      <span className="os-dot out" aria-hidden />
      <span>Signed out — no Omegastar data</span>
      <button type="button" className="os-banner-act" onClick={openAccountSettings}>
        Sign in
      </button>
    </div>
  );
}

export function SignInGate({ children, skeleton }: { children: ReactNode; skeleton?: ReactNode }) {
  const gate = useOsGate();
  if (gate.state === "pending" || gate.state === "syncing") return <Delayed>{skeleton ?? <GateSkeleton />}</Delayed>;
  if (gate.state === "signed-out")
    return (
      <div className="os-gate-card">
        <SignInCard />
      </div>
    );
  const banner = gate.state === "offline" || gate.state === "skipped";
  return (
    <div className="os-gate">
      {banner ? <Banner gate={gate} /> : null}
      <div className="os-gate-body">{children}</div>
    </div>
  );
}

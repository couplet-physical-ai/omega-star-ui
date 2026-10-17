// "● Live" / "Offline · updated 3 min ago": the sync state of a live sheet, as the kit's one LivePill
// (R5 F20). The server address stays out of the UI (Settings › Connections has it).

import type { OsGate } from "../../../shell/SignInGate";
import { LivePill } from "../../../ui/human";
import "./LiveStatus.css";

export function LiveStatus({ gate, error, className }: { gate: OsGate; error?: boolean; className?: string }) {
  if (!gate.signedIn) return null;
  const s = gate.status;
  return <LivePill streaming at={s.lastSyncAt ?? null} offline={!s.online} error={error ? "not updating" : null} className={["lt-live", className].filter(Boolean).join(" ")} />;
}

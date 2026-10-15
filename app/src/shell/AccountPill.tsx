// The account pill (top bar, sidebar foot): initials and a sync dot, green live, amber
// offline, grey signed out. Click opens Settings › Account. Re-renders only on os_status.

import { memo } from "react";
import { UserRound } from "lucide-react";
import { useOsStatus } from "../omega/data";
import { initials, openAccountSettings, syncLabel, syncTone } from "./osFormat";
import "./signin.css";

export const AccountPill = memo(function AccountPill() {
  const s = useOsStatus();
  const tone = syncTone(s);
  const who = s.account ? s.account.name || s.account.email : "Omegastar";
  const label = `${who}: ${syncLabel(s)}`;
  return (
    <button type="button" className={`os-pill ${tone}`} title={`${label} · Account settings`} aria-label={`Account, ${label}`} onClick={openAccountSettings}>
      <span className="os-avatar" aria-hidden>
        {s.account ? initials(s.account.name, s.account.email) : <UserRound size={13} />}
      </span>
      <span className={`os-dot ${tone}${s.syncing ? " syncing" : ""}`} aria-hidden />
    </button>
  );
});

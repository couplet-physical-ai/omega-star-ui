// The account pill in the top bar (tabs across the top; the sidebar's account row does the same
// job in column layout): the person signed in to Omegastar (picture or initials) with the sync
// dot, green live, amber offline, grey signed out. Signed in, it opens the account menu; signed
// out, Settings › Account (with Omegastar's sign-in).

import { memo, useRef, useState } from "react";
import { AccountMenu, Face } from "./account/AccountRow";
import { useIdentity } from "./account/identity";
import { openAccountSettings, syncLabel, syncTone } from "./osFormat";
import { useSignOut } from "./account/SignOut";
import "./signin.css";

export const AccountPill = memo(function AccountPill() {
  const me = useIdentity();
  const ref = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const out = useSignOut();
  const tone = syncTone(me.status);
  const label = `${me.signedIn ? me.name || me.email : "Account"}: ${syncLabel(me.status)}`;
  const open = menu && me.signedIn && ref.current;
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`os-pill ${tone}`}
        title={me.signedIn ? [label, me.email].filter(Boolean).join(" · ") : `${label} · Account settings`}
        aria-label={`Account, ${label}`}
        aria-haspopup={me.signedIn ? "menu" : undefined}
        aria-expanded={me.signedIn ? !!open : undefined}
        onClick={() => (me.signedIn ? setMenu((m) => !m) : openAccountSettings())}
      >
        <Face me={me} size={22} />
      </button>
      {open && <AccountMenu anchor={ref.current!} onClose={() => setMenu(false)} onSignOut={out.ask} />}
      {out.dialog}
    </>
  );
});

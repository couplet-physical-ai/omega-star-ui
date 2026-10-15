// Settings › Account: the one account, Omegastar's (its Exowatt Google SSO is what opens the
// app): who, the server and how it signed in, live sync, Sync now / Clear cache / Sign out. Under
// it, one line: the profile picture from Bingo (Exowatt's people directory). Omegastar copies
// Bingo's people without their pictures, so the desktop app connects Bingo from the Omegastar
// sign-in on its own (a read-only Bingo key for this computer, in the keychain; no second
// sign-in). Disconnect keeps it off until Connect Bingo.

import { isWebDeploy } from "../../omega/platform";
import { useOsStatus } from "../../omega/data";
import { sameEmail } from "../account/identity";
import { canSignIn, refresh, signIn, signOut, useAccount } from "../account/state";
import { Card, Line } from "./Card";
import { OmegastarAccount } from "./OmegastarAccount";

const ago = (iso: string | null) => {
  if (!iso) return null;
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(min)) return null;
  if (min < 2) return "just now";
  if (min < 90) return `${min} minutes ago`;
  const h = Math.round(min / 60);
  return h < 36 ? `${h} hours ago` : `${Math.round(h / 24)} days ago`;
};

/** "Profile picture from Bingo": connected on its own from the Omegastar sign-in; Disconnect / Connect. */
function BingoPicture() {
  const a = useAccount();
  const os = useOsStatus();
  const email = os.signedIn ? os.account?.email : null;
  if (!a.signedIn) {
    return (
      <Line
        title="Profile picture from Bingo"
        sub={
          a.signingIn
            ? "Finish in the Bingo window."
            : a.connecting
              ? "Connecting from your Omegastar sign-in…"
              : `${a.note ? `${a.note} ` : ""}${a.error ? `Couldn't connect just now (${a.error}). ` : ""}${
                  canSignIn()
                    ? "Bingo (Exowatt's people directory) connects from your Omegastar sign-in, no second sign-in, and shows your picture instead of initials. Omega Star keeps a read-only Bingo key for this computer in the keychain."
                    : "In the Omega Star desktop app."
                }`
        }
      >
        <button type="button" className="btn ghost" disabled={!canSignIn() || !!a.connecting} onClick={() => void signIn().catch(() => {})}>
          {a.signingIn ? "Show the window" : "Connect Bingo"}
        </button>
      </Line>
    );
  }
  const linked = sameEmail(a.email, email);
  const key = `${a.keyName ?? "A Bingo key"}${a.keyPrefix ? ` (${a.keyPrefix}…)` : ""}`;
  return (
    <>
      <Line
        title="Profile picture from Bingo"
        sub={
          linked || !email
            ? `Connected as ${a.email} · ${key}, read-only, in the keychain${ago(a.checkedAt) ? ` · checked ${ago(a.checkedAt)}` : ""}`
            : `Connected as ${a.email}, not ${email}, so its picture isn't used. Disconnect, then connect as ${email}.`
        }
      >
        <button type="button" className="btn ghost" onClick={() => void refresh().catch(() => {})}>
          Check now
        </button>
        <button type="button" className="btn ghost" onClick={() => void signOut().catch(() => {})}>
          Disconnect
        </button>
      </Line>
      {a.error && <p className="set-note warn">Couldn't check with Bingo just now ({a.error}); still connected.</p>}
    </>
  );
}

export function AccountSection() {
  return (
    <div className="set-page" aria-label="Account">
      <Card title="Omegastar" id="omegastar">
        <OmegastarAccount />
        {!isWebDeploy && <BingoPicture />}
      </Card>
    </div>
  );
}

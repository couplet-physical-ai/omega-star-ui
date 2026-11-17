// Settings › Account: the one account (the Exowatt Google sign-in is what opens the app): who, one
// status line with Sync now, details folded away, Sign out. Under
// it, one line: the profile picture from Bingo (Exowatt's people directory). Omegastar copies
// Bingo's people without their pictures, so the desktop app connects Bingo from the Omegastar
// sign-in on its own (a read-only Bingo key for this computer, in the keychain; no second
// sign-in). Disconnect keeps it off until Connect Bingo. The web app shows the photo Omegastar
// synced from Bingo (/api/v1/me/photo): nothing to connect there.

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
    // Only the desktop app can connect Bingo: elsewhere there's nothing to offer.
    if (!canSignIn()) return null;
    return (
      <Line
        title="Photo from Bingo"
        sub={
          a.signingIn
            ? "Finish in the Bingo window."
            : a.connecting
              ? "Connecting…"
              : `${a.note ? `${a.note} ` : ""}${a.error ? "Couldn't connect just now. " : ""}Shows your photo instead of initials. No second sign-in.`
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
        title="Photo from Bingo"
        sub={
          linked || !email ? (
            <span title={`${key}, read-only, in the keychain`}>
              Connected as {a.email}
              {ago(a.checkedAt) ? ` · checked ${ago(a.checkedAt)}` : ""}
            </span>
          ) : (
            `Connected as ${a.email}, not ${email}, so its photo isn't used. Disconnect, then connect as ${email}.`
          )
        }
      >
        <button type="button" className="btn ghost" onClick={() => void refresh().catch(() => {})}>
          Check now
        </button>
        <button type="button" className="btn ghost" onClick={() => void signOut().catch(() => {})}>
          Disconnect
        </button>
      </Line>
      {a.error && <p className="set-note warn" title={a.error}>Couldn't check with Bingo just now; still connected.</p>}
    </>
  );
}

/** The web app: Omegastar brings the photo from Bingo, so there is nothing to connect. */
function WebPicture() {
  return <Line title="Photo" sub="Your photo comes from Bingo, Exowatt's people directory. Change it there." />;
}

export function AccountSection({ web = isWebDeploy }: { web?: boolean } = {}) {
  return (
    <div className="set-page" aria-label="Account">
      <Card title="You" id="omegastar">
        <OmegastarAccount />
        {web ? <WebPicture /> : <BingoPicture />}
      </Card>
    </div>
  );
}

// Settings › Account: who is signed in to Omega Star (through Bingo, Exowatt's people directory),
// the read-only key this computer keeps for it, and signing in or out. The same state as the
// account row above the Spaces Manager (../account). Omegastar's own sign-in sits below it.

import { isDesktop } from "../../omega";
import { openInWindow } from "../../pages/embed/embed";
import { Avatar, GoogleG } from "../account/AccountRow";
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

export function AccountSection() {
  const a = useAccount();
  return (
    <div className="set-page" aria-label="Account">
      <Card title="Bingo">
        {a.signedIn ? (
          <>
            <Line
              title={
                <span className="set-account-who">
                  <Avatar name={a.name} email={a.email} picture={a.picture} size={32} />
                  <span>
                    <span className="set-account-name">{a.name}</span>
                    <span className="set-sub">{a.email}</span>
                  </span>
                </span>
              }
            >
              {a.profileUrl && (
                <button type="button" className="btn ghost" onClick={() => void openInWindow(a.profileUrl!, a.name ?? "Bingo", isDesktop)}>
                  Open Bingo profile
                </button>
              )}
              <button type="button" className="btn" onClick={() => void signOut().catch(() => {})}>
                Sign out
              </button>
            </Line>
            <Line
              title="This computer's key"
              sub={`${a.keyName ?? "A Bingo key"}${a.keyPrefix ? ` (${a.keyPrefix}…)` : ""} · read-only, kept in the keychain${ago(a.checkedAt) ? ` · checked ${ago(a.checkedAt)}` : ""}`}
            >
              <button type="button" className="btn ghost" onClick={() => void refresh().catch(() => {})}>
                Check now
              </button>
            </Line>
          </>
        ) : (
          <Line
            title={a.signingIn ? "Finish signing in in the Bingo window" : "Not signed in"}
            sub={
              canSignIn()
                ? "Sign in with your Exowatt Google account. Omega Star keeps a read-only Bingo key for this computer in the keychain."
                : "Signing in to Bingo needs the Omega Star desktop app."
            }
          >
            <button type="button" className="btn account-signin" disabled={!canSignIn()} onClick={() => void signIn().catch(() => {})}>
              <GoogleG />
              <span>{a.signingIn ? "Show the window" : "Sign in with Google"}</span>
            </button>
          </Line>
        )}
      </Card>
      {a.note && <p className="set-note">{a.note}</p>}
      {a.signedIn && a.error && <p className="set-note warn">Couldn't check with Bingo just now ({a.error}); still signed in.</p>}
      <p className="set-note">
        Bingo is Exowatt's people directory ({a.bingoUrl.replace(/^https:\/\//, "")}). Agents can ask who is signed in
        (omega_account_status) and sign out, but never see the key; signing in is always yours.
      </p>
      <Card title="Omegastar" id="omegastar">
        <OmegastarAccount />
      </Card>
    </div>
  );
}

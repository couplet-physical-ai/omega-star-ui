// The account row, at the very bottom of the sidebar: on the left the person signed in to
// Omegastar (a round picture or initials on one fixed colour, Omegastar's sync dot on it, and
// their name; email and sync state in the tooltip), on the far right the Settings gear. Clicking
// the person opens a small menu: who, Open Bingo profile, Account settings, Sign out (Omegastar).
// Signed out of Omegastar (the app gate normally prevents it), the left is Omegastar's own
// "Sign in with Exowatt". There is no other sign-in here: Bingo only lends the picture
// (Settings › Account), see ./identity.ts.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, LogOut, Settings, UserRound } from "lucide-react";
import { isDesktop } from "../../omega";
import { asset } from "../../omega/platform";
import { data } from "../../omega/data";
import { openInWindow } from "../../pages/embed/embed";
import { openAccountSettings, SIGN_OUT_CONFIRM, syncLabel, syncTone } from "../osFormat";
import { modKey } from "../session";
import { useIdentity, type Identity } from "./identity";
import { initials, signIn as connectBingo } from "./state";
import "../signin.css";
import "./account.css";

/** Round: the picture (Bingo), else initials on one fixed colour. */
export function Avatar({ name, email, picture, size = 26 }: { name: string | null; email: string | null; picture: string | null; size?: number }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [picture]);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.42) };
  if (picture && !broken)
    return <img className="avatar" src={picture} alt="" style={style} draggable={false} onError={() => setBroken(true)} />;
  return (
    <span className="avatar initials" style={style} aria-hidden>
      {initials(name, email)}
    </span>
  );
}

/** The avatar with Omegastar's sync dot on its corner: green live, amber offline, grey signed out. */
export function Face({ me, size = 26 }: { me: Identity; size?: number }) {
  const tone = syncTone(me.status);
  return (
    <span className="account-face" aria-hidden>
      {me.signedIn ? (
        <Avatar name={me.name} email={me.email} picture={me.picture} size={size} />
      ) : (
        <span className="avatar initials out" style={{ width: size, height: size }}>
          <UserRound size={Math.round(size * 0.55)} />
        </span>
      )}
      <span className={`os-dot ${tone}${me.status.syncing ? " syncing" : ""}`} />
    </span>
  );
}

const signOutOfOmegastar = () => {
  if (confirm(SIGN_OUT_CONFIRM)) void data.signOut().catch(() => {});
};

/** Opens away from the anchor's edge: upwards from the sidebar foot, downwards from the top bar.
 *  Drawn on document.body, like the app's other menus, so it takes the page's theme rather than
 *  the dark chrome's (galactic) colours. */
export function AccountMenu({ anchor, onClose }: { anchor: HTMLElement; onClose(): void }) {
  const me = useIdentity();
  const ref = useRef<HTMLDivElement>(null);
  const place = () => {
    const r = anchor.getBoundingClientRect();
    const w = ref.current?.getBoundingClientRect().width ?? 240;
    const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
    return r.top > innerHeight / 2 ? { left, bottom: innerHeight - r.top + 6 } : { left, top: r.bottom + 6 };
  };
  const [pos, setPos] = useState<{ left: number; bottom?: number; top?: number }>(place);
  useLayoutEffect(() => setPos(place()), [anchor]);
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e.type === "mousedown" && (ref.current?.contains(e.target as Node) || anchor.contains(e.target as Node))) return;
      onClose();
    };
    addEventListener("mousedown", close);
    addEventListener("keydown", close);
    addEventListener("blur", close);
    return () => {
      removeEventListener("mousedown", close);
      removeEventListener("keydown", close);
      removeEventListener("blur", close);
    };
  }, [anchor, onClose]);
  useEffect(() => ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus(), []);
  const item = (run: () => void) => () => {
    onClose();
    run();
  };
  const tone = syncTone(me.status);
  return createPortal(
    <div className={`menu account-menu${pos.top !== undefined ? " down" : ""}`} ref={ref} role="menu" aria-label="Account" style={pos}>
      <div className="account-menu-head">
        <Avatar name={me.name} email={me.email} picture={me.picture} size={36} />
        <div className="account-menu-who">
          <div className="account-menu-name">{me.name}</div>
          <div className="account-menu-email">{me.email}</div>
          <div className="account-menu-sync">
            <span className={`os-dot ${tone}${me.status.syncing ? " syncing" : ""}`} aria-hidden />
            Omegastar · {syncLabel(me.status)}
          </div>
        </div>
      </div>
      <div className="menu-sep" />
      {me.profileUrl && (
        <button role="menuitem" className="menu-item" onClick={item(() => void openInWindow(me.profileUrl!, me.name ?? "Bingo", isDesktop))}>
          <ExternalLink size={14} aria-hidden />
          Open Bingo profile
        </button>
      )}
      <button role="menuitem" className="menu-item" onClick={item(openAccountSettings)}>
        <Settings size={14} aria-hidden />
        Account settings
      </button>
      <button role="menuitem" className="menu-item" onClick={item(signOutOfOmegastar)}>
        <LogOut size={14} aria-hidden />
        Sign out
      </button>
    </div>,
    document.body,
  );
}

/** Omegastar's own sign-in, compact: desktop opens the browser for Exowatt SSO, the web build its login page. */
function SignInButton() {
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = () => {
    if (waiting) {
      setWaiting(false);
      void data.cancelSignIn();
      return;
    }
    setWaiting(true);
    setError(null);
    void data
      .signIn()
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setWaiting(false));
  };
  return (
    <button
      type="button"
      className="account-signin"
      title={error ?? (waiting ? "Waiting for your browser… (click to cancel)" : "Sign in to Omegastar with your @exowatt.com Google account")}
      onClick={go}
    >
      <img src={asset("/brand/mark-192.png")} alt="" width={16} height={16} draggable={false} />
      <span>{waiting ? "Waiting for your browser…" : "Sign in with Exowatt"}</span>
    </button>
  );
}

/** Bingo's picture is the avatar: once per install, signed in to Omegastar without Bingo, connect it. */
const BINGO_AUTO = "omega-star.bingo-auto-connect";

export function AccountRow({ onSettings }: { onSettings(): void }) {
  const me = useIdentity();
  const who = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!me.signedIn) setMenu(false);
  }, [me.signedIn]);
  // The Bingo window rides the same Google SSO, so when its session is still good it finishes on
  // its own; otherwise it's one sign-in. Tried once (never again after a close or a sign-out).
  useEffect(() => {
    if (!isDesktop || !me.signedIn || me.bingoLinked || localStorage.getItem(BINGO_AUTO)) return;
    localStorage.setItem(BINGO_AUTO, new Date().toISOString());
    void connectBingo().catch(() => {});
  }, [me.signedIn, me.bingoLinked]);

  const sync = syncLabel(me.status);
  return (
    <div className="account-row">
      {me.signedIn ? (
        <button
          ref={who}
          className={`account-who${menu ? " open" : ""}`}
          title={[me.name, me.email, `Omegastar: ${sync}`].filter(Boolean).join(" · ")}
          aria-label={`Account: ${me.name ?? me.email}, ${sync}`}
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu((m) => !m)}
        >
          <Face me={me} />
          <span className="account-name">{me.name ?? me.email}</span>
        </button>
      ) : (
        <SignInButton />
      )}
      <span className="account-spacer" />
      <button className="account-settings" title={`Settings (${modKey},)`} aria-label="Settings" onClick={onSettings}>
        <Settings size={17} />
      </button>
      {menu && who.current && <AccountMenu anchor={who.current} onClose={() => setMenu(false)} />}
    </div>
  );
}

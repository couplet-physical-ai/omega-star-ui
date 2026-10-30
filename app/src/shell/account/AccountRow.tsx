// The account row, at the very bottom of the sidebar: on the left the person signed in to
// Omegastar (a round picture or initials on one fixed colour, Omegastar's sync dot on it, and
// their name; email and sync state in the tooltip), on the far right the Settings gear. Clicking
// the person opens a small menu: who, Open Bingo profile, Account settings, Sign out (Omegastar).
// Signed out of Omegastar (the app gate normally prevents it), the left is Omegastar's own
// "Sign in with Google". There is no other sign-in: Bingo (the picture, the profile link)
// connects from that one on its own, in Rust (crates/omega-account, Account::follow), with no
// window; see ./identity.ts.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, LogOut, Settings, SlidersHorizontal, UserRound } from "lucide-react";
import { isDesktop } from "../../omega";
import { GoogleG, signInError } from "../SignInCard";
import { data } from "../../omega/data";
import { openInWindow } from "../../pages/embed/embed";
import { openAccountSettings, syncLabel, syncTone } from "../osFormat";
import { startCustomize } from "../../platform/customize";
import { keys as shortcut } from "../../ui/human";
import { useSignOut } from "./SignOut";
import { useIdentity, type Identity } from "./identity";
import { initials } from "./state";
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

/** The avatar with the sync dot on its corner: green up to date, amber offline, grey signed out. */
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

/** Opens away from the anchor's edge: upwards from the sidebar foot, downwards from the top bar.
 *  Drawn on document.body, like the app's other menus, so it takes the page's theme rather than
 *  the dark chrome's (galaxy) colours. */
export function AccountMenu({ anchor, onClose, onSignOut }: { anchor: HTMLElement; onClose(): void; onSignOut(): void }) {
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
            {syncLabel(me.status)}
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
      <button role="menuitem" className="menu-item" onClick={item(() => startCustomize({ kind: "me" }))}>
        <SlidersHorizontal size={14} aria-hidden />
        Customize…
      </button>
      <button role="menuitem" className="menu-item" onClick={item(onSignOut)}>
        <LogOut size={14} aria-hidden />
        Sign out
      </button>
    </div>,
    document.body,
  );
}

/** Omegastar's own sign-in, compact: desktop opens Google sign-in in the default browser, the web build its login page. */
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
      .catch((e) => (e as { code?: string })?.code !== "cancelled" && setError(signInError(e).line))
      .finally(() => setWaiting(false));
  };
  return (
    <button
      type="button"
      className="account-signin"
      title={error ?? (waiting ? "Finish in your browser… (click to cancel)" : "Sign in with your Exowatt Google account")}
      onClick={go}
    >
      <GoogleG />
      <span>{waiting ? "Finish in your browser…" : "Sign in with Google"}</span>
    </button>
  );
}

/** Before the name arrives (the people row, a moment after sign-in), a quiet bar, not the email's first half. */
const NAME_WAIT_MS = 1500;

export function AccountRow({ onSettings }: { onSettings(): void }) {
  const me = useIdentity();
  const who = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const out = useSignOut();
  useEffect(() => {
    if (!me.signedIn) setMenu(false);
  }, [me.signedIn]);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!me.signedIn || me.named) return;
    const t = setTimeout(() => setWaited(true), NAME_WAIT_MS);
    return () => clearTimeout(t);
  }, [me.signedIn, me.named]);
  const loading = me.signedIn && !me.named && !waited;

  const sync = syncLabel(me.status);
  return (
    <div className="account-row">
      {loading ? (
        <span className="account-who skeleton" aria-busy="true" aria-label="Loading your account">
          <span className="avatar skeleton-dot" />
          <span className="skeleton-bar" />
        </span>
      ) : me.signedIn ? (
        <button
          ref={who}
          className={`account-who${menu ? " open" : ""}`}
          title={[me.name, me.email, sync].filter(Boolean).join(" · ")}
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
      <button className="account-settings" title={`Settings (${shortcut("mod+,")})`} aria-label="Settings" onClick={onSettings}>
        <Settings size={17} />
      </button>
      {menu && who.current && <AccountMenu anchor={who.current} onClose={() => setMenu(false)} onSignOut={out.ask} />}
      {out.dialog}
    </div>
  );
}

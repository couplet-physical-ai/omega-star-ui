// The account row, directly above the Spaces Manager: on the left the person signed in to Bingo
// (a round picture, or initials on the space's colour, and their name), on the far right the
// Settings gear. Signed out, the left is "Sign in with Google" (Bingo's SSO, in a window of its
// own: app/src-tauri/src/account.rs). Clicking the person opens a small menu: who, their Bingo
// profile, Sign out.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, LogOut, Settings } from "lucide-react";
import { isDesktop } from "../../omega";
import { isWebDeploy } from "../../omega/platform";
import { openInWindow } from "../../pages/embed/embed";
import { modKey } from "../session";
import { canSignIn, initials, signIn, signOut, useAccount } from "./state";
import "./account.css";

/** Google's "G", as on its sign-in buttons. */
export function GoogleG({ size = 16 }: { size?: number }) {
  return (
    <svg className="google-g" width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** Round: the Bingo picture, else initials on the space's colour. */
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

function AccountMenu({ anchor, onClose }: { anchor: HTMLElement; onClose(): void }) {
  const a = useAccount();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; bottom: number }>(() => {
    const r = anchor.getBoundingClientRect();
    return { left: r.left, bottom: innerHeight - r.top + 6 };
  });
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const w = ref.current?.getBoundingClientRect().width ?? 240;
    setPos({ left: Math.max(8, Math.min(r.left, innerWidth - w - 8)), bottom: innerHeight - r.top + 6 });
  }, [anchor]);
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
  return (
    <div className="menu account-menu" ref={ref} role="menu" aria-label="Account" style={{ left: pos.left, bottom: pos.bottom }}>
      <div className="account-menu-head">
        <Avatar name={a.name} email={a.email} picture={a.picture} size={36} />
        <div className="account-menu-who">
          <div className="account-menu-name">{a.name}</div>
          <div className="account-menu-email">{a.email}</div>
        </div>
      </div>
      <div className="menu-sep" />
      {a.profileUrl && (
        <button role="menuitem" className="menu-item" onClick={item(() => void openInWindow(a.profileUrl!, a.name ?? "Bingo", isDesktop))}>
          <ExternalLink size={14} aria-hidden />
          Open Bingo profile
        </button>
      )}
      <button role="menuitem" className="menu-item" onClick={item(() => void signOut().catch(() => {}))}>
        <LogOut size={14} aria-hidden />
        Sign out
      </button>
    </div>
  );
}

export function AccountRow({ onSettings, extra }: { onSettings(): void; extra?: ReactNode }) {
  const a = useAccount();
  const who = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!a.signedIn) setMenu(false);
  }, [a.signedIn]);

  let left;
  if (a.signedIn) {
    left = (
      <button
        ref={who}
        className={`account-who${menu ? " open" : ""}`}
        title={[a.name, a.email].filter(Boolean).join(" · ")}
        aria-label={`Account: ${a.name ?? a.email}`}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((m) => !m)}
      >
        <Avatar name={a.name} email={a.email} picture={a.picture} />
        <span className="account-name">{a.name ?? a.email}</span>
      </button>
    );
  } else if (canSignIn()) {
    const waiting = a.signingIn || busy;
    left = (
      <button
        className="account-signin"
        title={waiting ? "Finish signing in in the Bingo window" : "Sign in to Bingo, Exowatt's people directory, with your Google account"}
        onClick={() => {
          setBusy(true);
          void signIn()
            .catch(() => {})
            .finally(() => setBusy(false));
        }}
      >
        <GoogleG />
        <span>{a.signingIn ? "Finish signing in…" : "Sign in with Google"}</span>
      </button>
    );
  } else if (isWebDeploy) {
    // The web build has no Bingo sign-in; the Omegastar pill (`extra`) shows who is signed in.
    left = null;
  } else {
    left = (
      <button className="account-signin" disabled title="Signing in to Bingo needs the Omega Star desktop app">
        <GoogleG />
        <span>Sign in (desktop app)</span>
      </button>
    );
  }

  return (
    <div className="account-row">
      {left}
      <span className="account-spacer" />
      {extra}
      <button className="account-settings" title={`Settings (${modKey},)`} aria-label="Settings" onClick={onSettings}>
        <Settings size={17} />
      </button>
      {menu && who.current && <AccountMenu anchor={who.current} onClose={() => setMenu(false)} />}
    </div>
  );
}

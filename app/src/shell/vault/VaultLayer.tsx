// The page side of saved logins in the shell (Copper's picker and save offer):
// * runs the field watcher (crates/omega-vault/js/detect.js) over Omega Star's own pages — only
//   sign-in forms that name their site with `data-omega-site` count (see docs/passwords.md);
// * shows the picker when Rust answers a focused field (`vault_ui` picker): under the field for
//   our own pages, docked at the top of the window for a live web tab (a native webview draws
//   over the shell, so nothing can sit on it);
// * shows the save offer after a sign-in went through.
// A pick asks Rust to fill (`vault_fill`); the value goes from Rust straight into the field.
// In a browser, `?vault=demo&vaultPop=picker|offer` shows made-up ones for screenshots.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CreditCard, KeyRound, Lock, MapPin, ShieldCheck, Timer, X } from "lucide-react";
import { isDesktop } from "../../omega";
import { openSettings } from "../agent/store";
import detectSrc from "../../../../crates/omega-vault/js/detect.js?raw";
import { SOURCE_TITLE, vaultApi, type Offer, type Picker, type Source, type UiEvent } from "./api";
import "./vault.css";

type Detect = (post: (e: unknown) => void, opts?: { scoped: boolean }) => void;

/** Start the watcher over the main window's own pages (once). */
export function installWatcher(post: (e: unknown) => void) {
  const run = new Function("var f = " + detectSrc + "\nreturn f;")() as Detect;
  run(post, { scoped: true });
}

const pickKind = (field: Picker["field"]) => (field === "otp" ? "otp" : field === "card" ? "card" : field === "identity" ? "identity" : "password");

function demo(search: string): { picker: Picker | null; offer: Offer | null } {
  const q = new URLSearchParams(search);
  const pop = q.get("vaultPop");
  if (!q.get("vault") || !pop) return { picker: null, offer: null };
  const picker: Picker = {
    label: pop === "webpicker" ? "web-t-demo" : "main",
    host: "github.com",
    field: "password",
    rect: { x: 420, y: 260, w: 280, h: 32 },
    logins: [
      { id: "bw:demo-1", source: "bitwarden", host: "github.com", user: "jev-bot@example.com", name: "GitHub", sites: [], hasTotp: true, used: null, folder: "Agents", agentHint: "allow" },
      { id: "kc:github.com\u0001someone@example.com", source: "keychain", host: "github.com", user: "someone@example.com", name: "github.com", sites: [], hasTotp: false, used: null, folder: null, agentHint: "none" },
    ],
    cards: [],
    identities: [],
    locked: ["onepassword"],
  };
  const offer: Offer = { id: "offer-demo", label: "web-t-demo", host: "vendor-portal.example.com", user: "purchasing@example.com", to: "bitwarden", update: false };
  return { picker: pop === "picker" || pop === "webpicker" ? picker : null, offer: pop === "offer" ? offer : null };
}

function PickerView({ p, onClose }: { p: Picker; onClose(): void }) {
  const [error, setError] = useState<string | null>(null);
  const docked = p.label !== "main" || !p.rect;
  const style = docked ? { top: 8, left: "50%", transform: "translateX(-50%)" } : { top: (p.rect!.y + p.rect!.h + 4), left: Math.max(8, p.rect!.x) };
  const pick = async (id: string) => {
    setError(null);
    try {
      const r = await vaultApi.fill(p.label, id, pickKind(p.field));
      if (r.error) setError(r.error);
      else onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const sourceNote = Array.from(new Set(p.logins.map((l) => SOURCE_TITLE[l.source] as string)));
  return (
    <div className="vault-pop" role="listbox" aria-label={`Saved logins for ${p.host}`} style={style} onMouseDown={(e) => e.preventDefault()}>
      <div className="vault-pop-head">
        <KeyRound size={12} aria-hidden />
        <span>{p.field === "otp" ? "Two-step code" : p.field === "card" ? "Cards" : p.field === "identity" ? "Addresses" : `Saved for ${p.host}`}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn icon ghost" aria-label="Close" onClick={onClose}>
          <X size={12} />
        </button>
      </div>
      {p.logins.map((l) => (
        <button key={l.id} type="button" role="option" aria-selected={false} className="vault-pick" onClick={() => pick(l.id)}>
          {p.field === "otp" ? <Timer size={14} aria-hidden /> : <KeyRound size={14} aria-hidden />}
          <span className="vault-pick-text">
            <span className="vault-pick-main">{p.field === "otp" ? `Code for ${l.user}` : l.user || "(no username)"}</span>
            <span className="vault-pick-sub">
              {l.host} · {SOURCE_TITLE[l.source]}
            </span>
          </span>
          {l.agentHint === "allow" && <ShieldCheck size={12} aria-label="Shared with agents" />}
        </button>
      ))}
      {p.cards.map((c) => (
        <button key={c.id} type="button" role="option" aria-selected={false} className="vault-pick" onClick={() => pick(c.id)}>
          <CreditCard size={14} aria-hidden />
          <span className="vault-pick-text">
            <span className="vault-pick-main">{c.name}</span>
            <span className="vault-pick-sub">
              {[c.brand, c.last4 ? `•••• ${c.last4}` : null, c.expires].filter(Boolean).join(" · ")}
            </span>
          </span>
        </button>
      ))}
      {p.identities.map((i) => (
        <button key={i.id} type="button" role="option" aria-selected={false} className="vault-pick" onClick={() => pick(i.id)}>
          <MapPin size={14} aria-hidden />
          <span className="vault-pick-text">
            <span className="vault-pick-main">{i.name}</span>
            <span className="vault-pick-sub">{i.summary}</span>
          </span>
        </button>
      ))}
      {p.locked.map((s: Source) => (
        <button key={s} type="button" className="vault-pick" onClick={() => (openSettings("passwords"), onClose())}>
          <Lock size={14} aria-hidden />
          <span className="vault-pick-text">
            <span className="vault-pick-main">Unlock {SOURCE_TITLE[s]}…</span>
          </span>
        </button>
      ))}
      {sourceNote.length > 0 && <div className="vault-pop-head">From {sourceNote.join(", ")}</div>}
      {error && (
        <div className="vault-pop-head" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

function OfferView({ o, onClose }: { o: Offer; onClose(): void }) {
  const [error, setError] = useState<string | null>(null);
  const answer = async (action: "save" | "never" | "dismiss") => {
    try {
      await vaultApi.answerOffer(o.id, action);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="vault-pop vault-offer" role="dialog" aria-label="Save password">
      <p>
        {o.update ? "Update the password for " : "Save the password for "}
        <b>{o.user || "this account"}</b> on <b>{o.host}</b>?
      </p>
      <div className="row">
        <button type="button" className="btn ghost" onClick={() => answer("never")}>
          Never for this site
        </button>
        <button type="button" className="btn" onClick={() => answer("dismiss")}>
          Not now
        </button>
        <button type="button" className="btn primary" onClick={() => answer("save")}>
          {o.update ? `Update in ${SOURCE_TITLE[o.to]}` : `Save to ${SOURCE_TITLE[o.to]}`}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/** Mounted once in the shell (App.tsx). */
export function VaultLayer() {
  const [picker, setPicker] = useState<Picker | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!isDesktop) {
      const d = typeof window !== "undefined" ? demo(window.location.search) : { picker: null, offer: null };
      setPicker(d.picker);
      setOffer(d.offer);
      return;
    }
    if (!started.current) {
      started.current = true;
      installWatcher((e) => void vaultApi.pageEvent(e).catch(() => {}));
    }
    return vaultApi.onUi((e: UiEvent) => {
      if (e.kind === "picker") {
        const { kind: _k, ...p } = e;
        setPicker(p);
      } else if (e.kind === "closePicker") {
        // A web page loses focus when the person reaches for the docked picker: keep that one.
        setPicker((cur) => (cur && cur.label === e.label && e.label === "main" ? null : cur));
      } else {
        const { kind: _k, ...o } = e;
        setOffer(o);
      }
    });
  }, []);

  useEffect(() => {
    if (!picker && !offer) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPicker(null);
      }
    };
    window.addEventListener("keydown", key);
    const t = offer ? setTimeout(() => setOffer(null), 60_000) : undefined;
    return () => {
      window.removeEventListener("keydown", key);
      if (t) clearTimeout(t);
    };
  }, [picker, offer]);

  if (!picker && !offer) return null;
  return createPortal(
    <>
      {picker && <PickerView p={picker} onClose={() => setPicker(null)} />}
      {offer && <OfferView o={offer} onClose={() => setOffer(null)} />}
    </>,
    document.body,
  );
}

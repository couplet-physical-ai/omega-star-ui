// The handoff screen, drawn straight on document.body before (and over) the shell. Two ways in:
// - launch (this browser has seen the app answer): "Opening in Omega Star…", the app is asked at once;
// - offer (the server only knows this person has the app on this OS): the person chooses first.
// "Opened" only once the app echoes the link's nonce (`answer`), never because the window lost focus.

import { asset } from "../../omega/platform";
import type { DeepLink } from "../deepLink";
import "./share.css";

export interface HandoffScreen {
  link: DeepLink;
  /** What it is, before the server names it ("Serial", "Sites"). */
  label: string;
  /** The omegastar:// address to open (with its handoff nonce). */
  app: string;
  /** How long to wait for the app's answer. */
  wait: number;
  /** Ask the person first instead of launching straight away. */
  offer?: boolean;
  /** Resolves true once the desktop app has answered this link. */
  answer(): Promise<boolean>;
  /** The app answered (true) or a launch went unanswered (false): remembered per browser. */
  answered?(yes: boolean): void;
  /** Open the link here: the app didn't answer, or the person chose this browser. */
  here(): void;
  /** "Open here" on an offer (default: `here`). */
  decline?(): void;
  /** Open here, and always from now on. */
  always(): void;
  /** Tests: what asking the app does (default: go to the omegastar:// address). */
  launch?(app: string): void;
}

/** QA on a dev build: "opened" acts out the app answering, "none" a computer without the app. */
export const DEBUG_LAUNCH_KEY = "omega-star.links.debug-launch";

const debugLaunch = () => (import.meta.env.DEV ? localStorage.getItem(DEBUG_LAUNCH_KEY) : null);

function launch(app: string) {
  if (debugLaunch()) return;
  window.location.href = app;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

interface Unfurled {
  headline?: string;
  kindLabel?: string;
  lede?: string;
}

/** The record in words (the unfurl's `headline`, then "kindLabel · lede"); the label until then. */
async function nameOf(link: DeepLink): Promise<{ title: string; sub: string } | null> {
  if (link.kind !== "entity") return null;
  const { data } = await import("../../omega/data/client");
  const u = await data.query<Unfurled>("/unfurl", { url: `omegastar://open/${link.type}/${link.id}` });
  return u?.headline ? { title: u.headline, sub: [u.kindLabel, u.lede].filter(Boolean).join(" · ") } : null;
}

function answerOf(h: HandoffScreen): () => Promise<boolean> {
  const qa = debugLaunch();
  if (qa === "opened") return () => new Promise((r) => setTimeout(() => r(true), 700));
  if (qa === "none") return () => new Promise((r) => setTimeout(() => r(false), h.wait));
  return h.answer;
}

/** Draw it, then launch (or offer), and wait for the app's answer. Returns a remover (tests). */
export function showHandoff(h: HandoffScreen): () => void {
  const root = el("div", "handoff");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "handoff-title");
  const card = el("section", "handoff-card");
  const bar = el("div", "handoff-bar");
  bar.style.setProperty("--handoff-wait", `${h.wait}ms`);
  const logo = el("img", "handoff-logo");
  logo.src = asset("/brand/logo-tile.svg");
  logo.alt = "";
  const status = el("p", "handoff-status", h.offer ? "Omega Star link" : "Opening in Omega Star…");
  status.setAttribute("role", "status");
  const title = el("h1", "handoff-title", h.label);
  title.id = "handoff-title";
  const sub = el("p", "handoff-sub", "");
  const note = el("p", "handoff-note", h.offer ? "Open it in the Omega Star desktop app, or here in the browser." : "");
  const actions = el("div", "handoff-actions");
  const inApp = el("button", "btn primary handoff-app", "Open in the desktop app");
  const here = el("button", h.offer ? "btn handoff-here" : "btn ghost handoff-here", h.offer ? "Open here" : "Open here instead");
  const always = el("button", "handoff-always", "Always open links in the browser");
  inApp.type = here.type = always.type = "button";
  if (h.offer) (actions.classList.add("on"), actions.append(inApp, here, always));
  else actions.append(here);
  card.append(bar, logo, status, title, sub, note, actions);
  root.append(card);
  root.dataset.state = h.offer ? "offer" : "opening";
  document.body.append(root);

  let state: "offer" | "opening" | "opened" | "unanswered" | "gone" = h.offer ? "offer" : "opening";
  const remove = () => {
    state = "gone";
    root.remove();
  };
  const opened = () => {
    state = "opened";
    root.dataset.state = "opened";
    status.textContent = "Opened in the Omega Star app";
    note.textContent = "You can close this tab.";
    actions.classList.add("on");
    here.className = "btn handoff-here";
    here.textContent = "Open here instead";
    actions.replaceChildren(here, always);
  };
  // Asked from an offer: the app may have opened without answering (signed out), so say so, don't jump.
  const unanswered = () => {
    state = "unanswered";
    root.dataset.state = "unanswered";
    status.textContent = "The desktop app didn't answer";
    note.textContent = "If it opened, you can close this tab. If not, open the link here.";
    here.className = "btn primary handoff-here";
    here.textContent = "Open here";
    actions.replaceChildren(here, always);
  };
  const stay = (fn: () => void) => () => (remove(), fn());
  const ask = h.launch ?? launch;
  const wait = answerOf(h);
  const go = (fromOffer: boolean) => {
    state = "opening";
    root.dataset.state = "opening";
    status.textContent = "Opening in Omega Star…";
    if (fromOffer) (note.textContent = "", actions.replaceChildren(here), (here.className = "btn ghost handoff-here"), (here.textContent = "Open here instead"));
    ask(h.app);
    void wait()
      .catch(() => false)
      .then((yes) => {
        if (state !== "opening") return;
        h.answered?.(yes);
        if (yes) opened();
        else if (fromOffer) unanswered();
        else stay(h.here)();
      });
  };
  inApp.addEventListener("click", () => go(true));
  here.addEventListener("click", () => stay(state === "offer" ? (h.decline ?? h.here) : h.here)());
  always.addEventListener("click", stay(h.always));
  root.addEventListener("keydown", (e) => e.key === "Escape" && stay(state === "offer" ? (h.decline ?? h.here) : h.here)());

  void nameOf(h.link)
    .then((n) => {
      if (!n || state === "gone") return;
      title.textContent = n.title;
      sub.textContent = n.sub;
    })
    .catch(() => {});
  (h.offer ? inApp : here).focus({ preventScroll: true });
  // Painted first, then the app is asked (launch mode only; an offer waits for the person).
  if (!h.offer) requestAnimationFrame(() => requestAnimationFrame(() => state === "opening" && go(false)));
  return remove;
}

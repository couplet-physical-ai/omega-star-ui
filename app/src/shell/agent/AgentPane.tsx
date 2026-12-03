// The pane beside the stage (⌘E): one conversation with whoever has hands on the workspace
// (port of Copper's AgentPane.swift). Your questions on the right in soft bubbles; the agent's
// answers full width, as markdown; between them one quiet row for what it did (Activity). When
// something else drives a page — Jev, Claude Code on the MCP server — it arrives here too, as a
// live card where it happened (DriverCard), with its steps and a Stop. No JSON reaches it.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, EyeOff, Puzzle, Sparkles, Square, SquarePen, TriangleAlert, X } from "lucide-react";
import { DictateButton } from "../dictation/DictateButton";
import type { ShellContext } from "../extensions";
import { activeTab } from "../session";
import { TabGlyph } from "../Favicon";
import { openOutside } from "../external";
import { agentApi } from "./api";
import type { AgentItem, AgentState, DriverRun, ModelTier } from "./types";
import { Activity, Thinking, blockKey, buildBlocks, type Block } from "./Activity";
import { DriverCard } from "./DriverCard";
import { renderMarkdown } from "./markdown";
import { TIERS, WEB_PANE_NOTE, accessLine, sentName, suggestionsFor, tierTitle } from "./format";
import { keys as shortcut } from "../../ui/human";
import {
  FOCUS_EVENT, REVEAL_EVENT, driverStore, findRun, openSettings, pending, useAgentState, useDrivers, useSettings,
} from "./store";
import "./agent.css";

/** Close a popover on a click outside it or Escape. */
function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open, ref, close]);
}

/** Links in answers open outside the window, never in it. */
function openLink(e: ReactMouseEvent) {
  const a = (e.target as HTMLElement).closest?.("a");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href");
  if (!href) return;
  if (/^https?:\/\//i.test(href)) openOutside(href);
  else window.open(href, "_blank", "noopener,noreferrer");
}

const Answer = memo(function Answer({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  // Sanitized by renderMarkdown (escaped raw HTML + allowlist): see markdown.ts.
  return <div className="ag-answer ag-md" onClick={openLink} dangerouslySetInnerHTML={{ __html: html }} />;
});

function Note({ item }: { item: AgentItem }) {
  if (item.ok)
    return (
      <div className="ag-note" role="note">
        <span className="ag-note-line" />
        <span className="ag-note-text">{item.text}</span>
        <span className="ag-note-line" />
      </div>
    );
  return (
    <div className="ag-callout" role="alert">
      <TriangleAlert size={13} aria-hidden />
      <span>{item.text}</span>
    </div>
  );
}

/** "Check again": asks for model access now; if it still isn't there, Settings › Intelligence says why. */
function CheckAgain() {
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const check = async () => {
    setBusy(true);
    try {
      await agentApi.intelligenceRefresh();
    } catch {
      /* the line in Settings says why */
    } finally {
      setBusy(false);
      setTried(true);
    }
  };
  return (
    <>
      <button type="button" className="ag-pill-btn primary" disabled={busy} onClick={() => void check()}>
        {busy ? "Checking…" : "Check again"}
      </button>
      {tried && !busy && (
        <button type="button" className="ag-link" onClick={() => openSettings("intelligence")}>
          Still waiting? See why
        </button>
      )}
    </>
  );
}

function ModelMenu({ state, onPick }: { state: AgentState; onPick(t: ModelTier): void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, ref, close);
  const [settings] = useSettings();
  const name = settings ? sentName(settings, state.lane, state.tier) : state.model;
  const access = accessLine(state.lane);
  return (
    <div className="ag-pop-wrap" ref={ref}>
      <button type="button" className="ag-model" aria-haspopup="menu" aria-expanded={open} aria-label={`Model: ${tierTitle(state.tier)}`} onClick={() => setOpen((o) => !o)}>
        {tierTitle(state.tier)}
        <ChevronDown size={10} aria-hidden />
      </button>
      {open && (
        <div className="ag-pop" role="menu" aria-label="Model">
          {TIERS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="menuitemradio"
              aria-checked={t.id === state.tier}
              className="ag-pop-item"
              onClick={() => {
                onPick(t.id);
                setOpen(false);
              }}
            >
              <span className="ag-pop-check">{t.id === state.tier && <Check size={12} aria-hidden />}</span>
              <span>
                <span className="ag-pop-title">{t.title}</span>
                <span className="ag-pop-blurb">{t.blurb}</span>
              </span>
            </button>
          ))}
          <div className="ag-pop-sep" />
          <div className="ag-pop-line" title={`Sends ${name}`}>{access}</div>
          {state.answeredBy && state.answeredBy !== name && <div className="ag-pop-line">Answered by {state.answeredBy}</div>}
          <button type="button" role="menuitem" className="ag-pop-item plain" onClick={() => (setOpen(false), openSettings("intelligence"))}>
            Model access…
          </button>
        </div>
      )}
    </div>
  );
}

function ServersChip({ state }: { state: AgentState }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, ref, close);
  const tools = state.servers.filter((s) => s.state === "ready").reduce((n, s) => n + s.tools, 0);
  return (
    <div className="ag-pop-wrap" ref={ref}>
      <button
        type="button"
        className="ag-chip"
        aria-label={`${tools} extra ${tools === 1 ? "tool" : "tools"}`}
        aria-expanded={open}
        title="Extra tools from your developer tools (MCP)"
        onClick={() => setOpen((o) => !o)}
      >
        <Puzzle size={11} aria-hidden />
        {tools}
      </button>
      {open && (
        <div className="ag-pop right" role="dialog" aria-label="Extra tools">
          {state.servers.map((s) => (
            <div key={s.name} className="ag-pop-line">
              <span className="ag-pop-title">{s.name}</span> · {s.state === "ready" ? `${s.tools} tool${s.tools === 1 ? "" : "s"}` : s.state}
            </div>
          ))}
          {state.serversTrouble && <div className="ag-pop-line ag-bad">{state.serversTrouble}</div>}
          <div className="ag-pop-sep" />
          <button type="button" className="ag-pop-item plain" onClick={() => (setOpen(false), openSettings("agents"))}>
            Developer tools…
          </button>
        </div>
      )}
    </div>
  );
}

export function AgentPane({ ctx, onClose }: { ctx: ShellContext; onClose(): void }) {
  const [state, setState] = useAgentState();
  const drivers = useDrivers();
  const [settings, patchSettings] = useSettings();
  const [draft, setDraft] = useState("");
  const [withPage, setWithPage] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);
  const [showJump, setShowJump] = useState(false);
  const [reveal, setReveal] = useState<{ id: string | null } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const atBottom = useRef(true);

  const tab = ctx.session ? activeTab(ctx.session) : null;
  const { items, busy, ready, status } = state;

  // The page chip follows Settings (agent.pageContext) until the user flips it here.
  useEffect(() => {
    if (settings) setWithPage(settings.agent.pageContext);
  }, [settings?.agent.pageContext]);

  // Cards: drive items and runs nested under a step are tied to the transcript; other outside
  // drivers (not the pane's own run, which has the composer's Stop) get a card where they began.
  const untied = useMemo(() => {
    const tied = new Set(items.map((i) => i.run).filter(Boolean) as string[]);
    return [...drivers.ended, ...drivers.live].filter((r) => r.kind !== "pane" && !tied.has(r.id)).sort((a, b) => a.since.localeCompare(b.since));
  }, [items, drivers]);
  const blocks = useMemo(() => buildBlocks(items, busy, untied), [items, busy, untied]);
  const empty = items.length === 0 && !busy && untied.length === 0 && errors.length === 0;

  // ---- focus and reveal requests (from ⌘⇧E, ⌥⌘J and the pill), also those made before mount
  useEffect(() => {
    const focus = (withPageToo: boolean) => {
      pending.focus = null;
      if (withPageToo) setWithPage(true);
      input.current?.focus();
    };
    const onFocus = (e: Event) => focus(!!(e as CustomEvent<{ withPage?: boolean }>).detail?.withPage);
    const onReveal = (e: Event) => {
      pending.reveal = null;
      setReveal({ id: (e as CustomEvent<{ id: string | null }>).detail?.id ?? null });
    };
    if (pending.focus) focus(pending.focus.withPage);
    else input.current?.focus();
    if (pending.reveal) {
      setReveal(pending.reveal);
      pending.reveal = null;
    }
    window.addEventListener(FOCUS_EVENT, onFocus);
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => {
      window.removeEventListener(FOCUS_EVENT, onFocus);
      window.removeEventListener(REVEAL_EVENT, onReveal);
    };
  }, []);

  useEffect(() => {
    if (!reveal) return;
    const cards = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-run]") ?? [])];
    const card = reveal.id ? cards.find((c) => c.dataset.run === reveal.id) : cards[cards.length - 1];
    if (card) {
      card.scrollIntoView?.({ block: "start", behavior: "smooth" });
      setReveal(null);
      return;
    }
    const t = setTimeout(() => setReveal(null), 1500); // the card may land a moment later
    return () => clearTimeout(t);
  }, [reveal, blocks]);

  // ---- following the conversation
  const toBottom = () => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    atBottom.current = true;
    setShowJump(false);
  };
  const progress = items.length * 1000 + items.filter((i) => i.running).length * 7 + (items[items.length - 1]?.text.length ?? 0) + status.length + (busy ? 1 : 0) + untied.reduce((n, r) => n + r.steps.length, 0);
  useLayoutEffect(() => {
    if (atBottom.current || items[items.length - 1]?.kind === "user") toBottom();
    else setShowJump(true);
  }, [progress]);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (atBottom.current) setShowJump(false);
  };

  // ---- the composer
  const grow = () => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    const line = parseFloat(getComputedStyle(el).lineHeight) || 20;
    el.style.height = `${Math.min(el.scrollHeight, line * 8 + 8)}px`;
  };
  useLayoutEffect(grow, [draft]);

  const send = (text = draft) => {
    const t = text.trim();
    if (!t || busy || !ready) return;
    setDraft("");
    setErrors([]);
    atBottom.current = true;
    agentApi.ask(t, withPage && !!tab).catch((e) => setErrors((x) => [...x, e instanceof Error ? e.message : String(e)]));
  };
  const pick = (tier: ModelTier) => {
    setState((s) => ({ ...s, tier }));
    agentApi.setSettings({ agent: { model: tier } }).catch(() => {});
  };
  const togglePage = () => {
    const v = !withPage;
    setWithPage(v);
    patchSettings({ agent: { pageContext: v } }).catch(() => {});
  };
  const newChat = () => {
    setErrors([]);
    driverStore.clearEnded();
    agentApi.newChat().catch(() => {});
  };

  const placeholder = !ready
    ? "Getting the agent ready…"
    : tab && withPage
      ? "Ask about this page…"
      : "Ask anything, or say what to do…";
  const canSend = ready && !busy && draft.trim().length > 0;

  const view = (b: Block) => {
    switch (b.type) {
      case "user":
        return (
          <div className="ag-user">
            <div className="ag-bubble">{b.item.text}</div>
          </div>
        );
      case "answer":
        return <Answer text={b.item.text} />;
      case "note":
        return <Note item={b.item} />;
      case "activity":
        return <Activity group={b.group} status={status} />;
      case "thinking":
        return <Thinking started={b.started} status={status} />;
      case "run":
        return <DriverCard run={b.run} />;
      case "drive": {
        const run: DriverRun | undefined = findRun(drivers, b.item.run);
        return run ? (
          <DriverCard run={run} />
        ) : (
          <div className="drive-card ended" data-run={b.item.run ?? b.item.id}>
            <div className="dc-name">{b.item.title || "A driver"}</div>
            {b.item.text && <div className="dc-goal">{b.item.text}</div>}
          </div>
        );
      }
    }
  };

  return (
    <div className="agent-pane" role="complementary" aria-label="Agent">
      <header className="ag-head">
        <span className="ag-title">Agent</span>
        <ModelMenu state={state} onPick={pick} />
        <span className="ag-spacer" />
        {state.servers.length > 0 && <ServersChip state={state} />}
        <button type="button" className="btn icon ghost" aria-label="New chat" title="New chat" disabled={items.length === 0 && !busy} onClick={newChat}>
          <SquarePen aria-hidden />
        </button>
        <button type="button" className="btn icon ghost" aria-label="Close" title={`Close (${shortcut("mod+e")})`} onClick={onClose}>
          <X aria-hidden />
        </button>
      </header>

      {empty ? (
        <div className="ag-empty">
          <div className="ag-empty-mid">
            <span className="ag-orb" aria-hidden>
              <Sparkles size={17} />
            </span>
            <h2>{ready ? "What should we do?" : "Getting the agent ready…"}</h2>
            <p>
              {ready
                ? "It reads the page in front, works with its data, and does what you ask, step by step."
                : "This takes a few seconds after you sign in."}
            </p>
            {ready && !agentApi.isDesktop && <p className="ag-web-note">{WEB_PANE_NOTE}</p>}
            {!ready && (
              <div className="ag-setup" role="group" aria-label="Set up a model">
                <CheckAgain />
              </div>
            )}
          </div>
          {ready && (
            <div className="ag-suggestions" role="group" aria-label="Suggestions">
              {suggestionsFor(tab?.page.kind).map((s) => (
                <button key={s} type="button" className="ag-suggestion" onClick={() => send(s)}>
                  <span>{s}</span>
                  <ArrowUp size={11} className="ag-suggestion-go" aria-hidden />
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="ag-scroll-wrap">
          <div className="ag-scroll" ref={scroller} onScroll={onScroll} role="log" aria-label="Conversation">
            {blocks.map((b) => (
              <div key={blockKey(b)} className={`ag-block ag-block-${b.type}`}>
                {view(b)}
              </div>
            ))}
            {errors.map((e, i) => (
              <div key={`err-${i}`} className="ag-block">
                <Note item={{ id: `err-${i}`, kind: "note", text: e, tool: "", ok: false, ms: 0, at: "", aside: false, running: false, title: "", warning: "" }} />
              </div>
            ))}
          </div>
          {showJump && (
            <button type="button" className="ag-jump" onClick={toBottom}>
              <ArrowDown size={11} aria-hidden /> Jump to latest
            </button>
          )}
        </div>
      )}

      <div
        className={`ag-composer ${ready ? "" : "off"}`}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest(".dictate-control")) return;
          input.current?.focus();
        }}
      >
        <textarea
          ref={input}
          rows={1}
          aria-label="Message"
          placeholder={placeholder}
          disabled={!ready}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="ag-composer-row">
          {tab && (
            <button
              type="button"
              className={`ag-page-chip ${withPage ? "on" : ""}`}
              aria-pressed={withPage}
              aria-label={`Page: ${tab.title}`}
              title={withPage ? "This page goes in front of every question — click to leave it out" : "Left out — click to put this page in front of every question"}
              onClick={(e) => (e.stopPropagation(), togglePage())}
            >
              {withPage ? <TabGlyph tab={tab} size={11} className="" /> : <EyeOff size={11} aria-hidden />}
              <span>{tab.title || "This page"}</span>
            </button>
          )}
          <DictateButton targetRef={input} label="message" disabled={!ready} />
          <span className="ag-spacer" />
          {busy ? (
            <button type="button" className="ag-send stop" aria-label="Stop" title="Stop" onClick={(e) => (e.stopPropagation(), void agentApi.stop())}>
              <Square size={9} fill="currentColor" aria-hidden />
            </button>
          ) : (
            ready && (
              <button type="button" className={`ag-send ${canSend ? "on" : ""}`} aria-label="Send" title="Send (Return)" disabled={!canSend} onClick={(e) => (e.stopPropagation(), send())}>
                <ArrowUp size={13} aria-hidden />
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}

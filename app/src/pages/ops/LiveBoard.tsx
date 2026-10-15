// The O&M board when Omegastar is connected (./live.ts), in three columns: what needs attention
// (open and acknowledged faults, work not started), what is in progress, and what is done (folded
// to a count). Cards lead with plain titles and a source icon; simulated work wears a small "sim"
// tag, and many simulated builds fold into one card. Actions are Omegastar's lifecycle moves.

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Bot, ChevronRight, Clock, FlaskConical, MapPin, RefreshCw, RotateCcw, Settings2, User, Wrench, Zap } from "lucide-react";
import type { ConnectError } from "../../omega/connect";
import type { Settings } from "../../omega/settings";
import type { PageProps } from "../types";
import {
  explainLive,
  fetchLive,
  filterLive,
  omegastarCall,
  omegastarHost,
  runAction,
  sourceLabel,
  boardSentence,
  columns,
  foldSimBuilds,
  subscribeLive,
  toLiveCards,
  type LiveAction,
  type LiveCard,
} from "./live";
import "./OpsBoard.css";

function ago(iso: string | null): string {
  if (!iso) return "—";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(s)) return iso;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
}

/** Opens the Unit page for a card's unit (the board's `open`, without threading it through every column). */
const OpenUnit = createContext<(c: LiveCard) => void>(() => {});

export default function LiveBoard({ space, visible, settings, open }: PageProps & { settings: Settings | null }) {
  const [cards, setCards] = useState<LiveCard[] | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [site, setSite] = useState("");
  const [kind, setKind] = useState<"" | LiveCard["kind"]>("");
  const [busy, setBusy] = useState<string | null>(null);
  const [actError, setActError] = useState<{ id: string; error: ConnectError } | null>(null);
  const host = omegastarHost(settings);

  const seen = useRef(false);
  useEffect(() => {
    if (visible && seen.current) setReloads((n) => n + 1);
    seen.current = true;
  }, [visible]);
  // A tool that acted on a card: read again.
  useEffect(() => subscribeLive(() => setReloads((n) => n + 1)), []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchLive(omegastarCall).then(
      (snap) => alive && (setCards(toLiveCards(snap)), setError(null), setLoading(false)),
      (e) => alive && (setError(explainLive(e)), setLoading(false)),
    );
    return () => {
      alive = false;
    };
  }, [reloads, host]);

  const all = cards ?? [];
  const shown = useMemo(() => filterLive(all, { kind: kind || null, site: site || null }), [all, kind, site]);
  const sites = useMemo(() => [...new Set(all.map((c) => c.site).filter((s): s is string => !!s))].sort(), [all]);
  const cols = useMemo(() => columns(shown), [shown]);

  const act = async (card: LiveCard, a: LiveAction) => {
    setBusy(card.id);
    setActError(null);
    try {
      await runAction(omegastarCall, card, a);
      setReloads((n) => n + 1);
    } catch (e) {
      setActError({ id: card.id, error: explainLive(e) });
    } finally {
      setBusy(null);
    }
  };

  const openUnit = (c: LiveCard) => c.unit && open({ kind: "deploy.unit", params: c.unit });
  return (
    <OpenUnit.Provider value={openUnit}>
      <div className="page ops-board">
        <div className="page-pad ops-pad">
          <header className="page-head ops-head">
            <div className="ops-head-text">
              <div className="eyebrow">{space.name}</div>
              <h1>O&amp;M board</h1>
              <p className="sub">{cards ? boardSentence(shown) : "Faults and work orders from Omegastar."}</p>
            </div>
            <div className="ops-head-actions">
              <span className="pill ok">Live · Omegastar {host}</span>
              <button className="btn" onClick={() => setReloads((n) => n + 1)} aria-label="Refresh">
                <RefreshCw className={loading ? "ops-spin" : undefined} /> Refresh
              </button>
            </div>
          </header>

          {error && (
            <div className="ops-banner ops-live-error" role="alert">
              <strong>{error.message}</strong>{" "}
              <span className="muted">
                {error.status ? `${error.status} · ` : ""}
                {error.code}
              </span>
              {error.hint && <div>{error.hint}</div>}
              <div className="ops-live-error-acts">
                <button className="btn" onClick={() => setReloads((n) => n + 1)}>
                  <RotateCcw /> Retry
                </button>
                <button className="btn ghost" onClick={() => dispatchEvent(new CustomEvent("omega:open-settings", { detail: { section: "connections" } }))}>
                  <Settings2 /> Settings › Connections
                </button>
              </div>
            </div>
          )}

          <div className="ops-filters">
            <div className="ops-seg" role="group" aria-label="Show">
              {(
                [
                  ["", "All"],
                  ["fault", "Faults"],
                  ["work_order", "Work orders"],
                ] as ["" | LiveCard["kind"], string][]
              ).map(([v, label]) => (
                <button key={v || "all"} className={`btn ghost${kind === v ? " on" : ""}`} aria-pressed={kind === v} onClick={() => setKind(v)}>
                  {label}
                </button>
              ))}
            </div>
            {sites.length > 1 && (
              <label className="ops-filter">
                <span className="eyebrow">Site</span>
                <select className="field" aria-label="Filter by site" value={site} onChange={(e) => setSite(e.target.value)}>
                  <option value="">All sites</option>
                  {sites.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {cards === null && !error ? (
            <div className="card muted">Loading faults and work orders…</div>
          ) : (
            <div className="ops-cols ops-cols-live">
              <Column
                title="Needs attention"
                dot="planned"
                cards={cols.attention}
                empty="Nothing needs attention"
                busy={busy}
                actError={actError}
                onAct={act}
              />
              <Column title="In progress" dot="in_progress" cards={cols.inProgress} empty="Nothing in progress" busy={busy} actError={actError} onAct={act} />
              <Done cards={cols.done} />
            </div>
          )}
        </div>
      </div>
    </OpenUnit.Provider>
  );
}

interface ColumnProps {
  title: string;
  dot: string;
  cards: LiveCard[];
  empty: string;
  busy: string | null;
  actError: { id: string; error: ConnectError } | null;
  onAct(card: LiveCard, a: LiveAction): void;
}

function Column({ title, dot, cards, empty, busy, actError, onAct }: ColumnProps) {
  const { cards: own, folds } = foldSimBuilds(cards);
  return (
    <section className="ops-col" aria-label={`${title} column`}>
      <header className="ops-col-head">
        <span className={`ops-dot ${dot}`} />
        <h2>{title}</h2>
        <span className="ops-count" aria-label={`${cards.length} cards`}>
          {cards.length}
        </span>
      </header>
      <div className="ops-col-body">
        {own.map((c) => (
          <Card key={c.id} card={c} busy={busy === c.id} error={actError?.id === c.id ? actError.error : null} onAct={(a) => onAct(c, a)} />
        ))}
        {folds.map((f) => (
          <Fold key={f.key} label={f.label} cards={f.cards} busy={busy} actError={actError} onAct={onAct} />
        ))}
        {cards.length === 0 && <div className="ops-col-empty">{empty}</div>}
      </div>
    </section>
  );
}

/** Many simulated builds in one column: one card with the count, opening to the builds. */
function Fold({ label, cards, busy, actError, onAct }: { label: string; cards: LiveCard[] } & Omit<ColumnProps, "title" | "dot" | "cards" | "empty">) {
  const [open, setOpen] = useState(false);
  return (
    <article className="ops-card ops-live ops-fold">
      <button className="ops-fold-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ChevronRight className="ops-fold-chev" />
        <span className="ops-card-title">{label}</span>
        <span className="ops-sim">sim</span>
      </button>
      {open && (
        <div className="ops-fold-body">
          {cards.map((c) => (
            <Card key={c.id} card={c} busy={busy === c.id} error={actError?.id === c.id ? actError.error : null} onAct={(a) => onAct(c, a)} />
          ))}
        </div>
      )}
    </article>
  );
}

/** Done, folded to a count (the last 24 h), opening to a short list. */
function Done({ cards }: { cards: LiveCard[] }) {
  const [open, setOpen] = useState(false);
  const sim = cards.filter((c) => c.sim).length;
  return (
    <section className="ops-col ops-done" aria-label="Done column">
      <header className="ops-col-head">
        <span className="ops-dot done" />
        <h2>Done</h2>
        <span className="ops-count" aria-label={`${cards.length} cards`}>
          {cards.length}
        </span>
        <span className="ops-col-hours muted">last 24 h</span>
      </header>
      <div className="ops-col-body">
        {cards.length === 0 ? (
          <div className="ops-col-empty">Nothing closed in the last 24 h</div>
        ) : (
          <>
            <button className="ops-done-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              <ChevronRight className="ops-fold-chev" />
              {cards.length} closed or finished{sim ? `, ${sim === cards.length ? "all" : sim} simulated` : ""}
            </button>
            {open && (
              <ul className="ops-done-list">
                {cards.map((c) => (
                  <li key={c.id}>
                    <SourceIcon card={c} />
                    <span className="ops-done-title">{c.title}</span>
                    {c.sim && <span className="ops-sim">sim</span>}
                    <span className="muted">{ago(c.closedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function SourceIcon({ card }: { card: LiveCard }) {
  const Icon =
    card.kind === "work_order"
      ? Wrench
      : card.source === "robot"
        ? Bot
        : card.source === "ems"
          ? Zap
          : card.source === "human"
            ? User
            : card.source === "sim"
              ? FlaskConical
              : AlertTriangle;
  return (
    <span className="ops-src" title={sourceLabel(card.source)}>
      <Icon aria-label={sourceLabel(card.source)} />
    </span>
  );
}

function Card({ card, busy, error, onAct }: { card: LiveCard; busy: boolean; error: ConnectError | null; onAct(a: LiveAction): void }) {
  const openUnit = useContext(OpenUnit);
  return (
    <article
      className={`ops-card ops-live${card.status === "acknowledged" ? " acked" : ""}`}
      data-card-id={card.id}
      aria-label={`${card.title}, ${card.site ?? "no site"}`}
    >
      <div className="ops-live-title">
        <SourceIcon card={card} />
        <span className="ops-card-title">{card.title}</span>
        {card.sim && (
          <span className="ops-sim" title={card.scenario ? `Simulated (scenario ${card.scenario})` : "Simulated"}>
            sim
          </span>
        )}
      </div>
      <div className="ops-card-meta">
        {(card.siteName || card.site) && (
          <span title={card.site ?? undefined}>
            <MapPin /> {card.siteName ?? card.site}
            {card.location && <span className="ops-ref">{card.location}</span>}
          </span>
        )}
        <span title={new Date(card.openedAt).toLocaleString()}>
          <Clock /> {card.status === "acknowledged" ? "acknowledged · " : ""}
          {card.kind === "work_order" && card.status === "in_progress" ? "started " : "opened "}
          {ago(card.openedAt)}
        </span>
        {(card.severity === "critical" || card.severity === "major") && (
          <span className="ops-sev" data-sev={card.severity}>
            {card.severity}
          </span>
        )}
      </div>
      {card.ref && <div className="ops-ref">{card.ref}</div>}
      {(card.actions.length > 0 || card.unit) && (
        <div className="ops-live-acts">
          {card.unit && (
            <button className="btn ghost ops-unit" onClick={() => openUnit(card)} aria-label={`Open the unit for ${card.title}`}>
              Unit ↗
            </button>
          )}
          {card.actions.map((a) => (
            <button key={a.verb} className="btn" disabled={busy} onClick={() => onAct(a)} aria-label={`${a.label} ${card.title}`}>
              {a.label}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p className="ops-live-act-error" role="alert">
          {error.message}
          {error.hint ? ` ${error.hint}` : ""}
        </p>
      )}
    </article>
  );
}

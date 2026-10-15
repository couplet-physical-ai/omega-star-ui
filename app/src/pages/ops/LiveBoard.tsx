// The O&M board when Omegastar is connected (./live.ts): faults and work orders in four columns,
// each card with where it is (site, functional location), who raised it, its scenario when a
// simulation did, and the moves Omegastar allows (acknowledge, close, start, complete).

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Bot, Clock, FlaskConical, MapPin, RefreshCw, RotateCcw, Settings2, Wrench } from "lucide-react";
import type { ConnectError } from "../../omega/connect";
import type { Settings } from "../../omega/settings";
import type { PageProps } from "../types";
import { STATUSES, type Status } from "./board";
import {
  LIVE_LABEL,
  explainLive,
  fetchLive,
  filterLive,
  omegastarCall,
  omegastarHost,
  runAction,
  sourceLabel,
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

export default function LiveBoard({ space, visible, settings }: PageProps & { settings: Settings | null }) {
  const [cards, setCards] = useState<LiveCard[] | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [site, setSite] = useState("");
  const [source, setSource] = useState("");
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
  const shown = useMemo(() => filterLive(all, { kind: kind || null, site: site || null, source: source || null }), [all, kind, site, source]);
  const sites = useMemo(() => [...new Set(all.map((c) => c.site).filter((s): s is string => !!s))].sort(), [all]);
  const sources = useMemo(() => [...new Set(all.map((c) => c.source))].sort(), [all]);
  const open = shown.filter((c) => c.column !== "done");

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

  return (
    <div className="page ops-board">
      <div className="page-pad ops-pad">
        <header className="page-head ops-head">
          <div className="ops-head-text">
            <div className="eyebrow">{space.name}</div>
            <h1>O&amp;M board</h1>
            <p className="sub">Open faults and work orders in Omegastar, raised by the EMS, robots, simulations and people.</p>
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
          <label className="ops-filter">
            <span className="eyebrow">Raised by</span>
            <select className="field" aria-label="Filter by source" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">Everyone</option>
              {sources.map((s) => (
                <option key={s} value={s}>
                  {sourceLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <div className="ops-summary muted">
            <span>{open.length} open</span>
            {open.some((c) => c.severity === "critical") && <span className="pill bad">{open.filter((c) => c.severity === "critical").length} critical</span>}
            {open.some((c) => c.scenario) && <span className="pill warn">{open.filter((c) => c.scenario).length} simulated</span>}
          </div>
        </div>

        {cards === null && !error ? (
          <div className="card muted">Loading faults and work orders…</div>
        ) : (
          <div className="ops-cols">
            {STATUSES.map((status) => (
              <Column key={status} status={status} cards={shown.filter((c) => c.column === status)} busy={busy} actError={actError} onAct={act} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface ColumnProps {
  status: Status;
  cards: LiveCard[];
  busy: string | null;
  actError: { id: string; error: ConnectError } | null;
  onAct(card: LiveCard, a: LiveAction): void;
}

function Column({ status, cards, busy, actError, onAct }: ColumnProps) {
  return (
    <section className="ops-col" aria-label={`${LIVE_LABEL[status]} column`} data-status={status}>
      <header className="ops-col-head">
        <span className={`ops-dot ${status}`} />
        <h2>{LIVE_LABEL[status]}</h2>
        <span className="ops-count" aria-label={`${cards.length} cards`}>
          {cards.length}
        </span>
        {status === "done" && <span className="ops-col-hours muted">last 7 days</span>}
      </header>
      <div className="ops-col-body">
        {cards.map((c) => (
          <Card key={c.id} card={c} busy={busy === c.id} error={actError?.id === c.id ? actError.error : null} onAct={(a) => onAct(c, a)} />
        ))}
        {cards.length === 0 && <div className="ops-col-empty">Nothing here</div>}
      </div>
    </section>
  );
}

function Card({ card, busy, error, onAct }: { card: LiveCard; busy: boolean; error: ConnectError | null; onAct(a: LiveAction): void }) {
  const Icon = card.kind === "work_order" ? Wrench : card.source === "robot" || card.source === "sim" ? Bot : AlertTriangle;
  return (
    <article
      className={`ops-card ops-live${card.column === "done" ? " done" : ""}`}
      data-card-id={card.id}
      aria-label={`${card.title}, ${card.site ?? "no site"}`}
    >
      <div className="ops-card-title">{card.title}</div>
      <div className="ops-card-meta">
        {card.site && (
          <span title={card.siteName ?? undefined}>
            <MapPin /> <span className="mono">{card.site}</span>
          </span>
        )}
        {card.location && <span className="mono ops-fl">{card.location}</span>}
        <span title={new Date(card.openedAt).toLocaleString()}>
          <Clock /> {card.column === "done" ? `closed ${ago(card.closedAt)}` : `opened ${ago(card.openedAt)}`}
        </span>
      </div>
      <div className="ops-card-foot">
        <span className="ops-who robot" title="Raised by">
          <Icon /> {sourceLabel(card.source)}
        </span>
        {card.severity && (
          <span className="ops-sev" data-sev={card.severity}>
            {card.severity}
          </span>
        )}
        {card.code && card.kind === "fault" && <span className="ops-tag mono">{card.code}</span>}
        {card.scenario && (
          <span className="ops-tag ops-scn" title="Raised by a simulation run (scenario)">
            <FlaskConical /> {card.scenario}
          </span>
        )}
      </div>
      {card.actions.length > 0 && (
        <div className="ops-live-acts">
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

// mfg.journey: one P3 from raw parts to operating at the site (params {serial}: number or id). Without
// a serial it lists P3s from tested to operating; picking one keeps it in the tab's params.

import { useEffect, useMemo, useState } from "react";
import { useQuery, type Page } from "../../omega/data";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import type { PageProps } from "../types";
import { isJourney, JourneyView, useJourney } from "./Journey";
import { openFromPage } from "./open";
import { EntityNav, Section, StatusPill } from "./parts";
import { utc } from "./JourneySections";
import type { EntityType } from "./kinds";
import "./entity.css";

const PICK_STATUSES = ["in_transit", "shipped", "tested", "in_deployment", "installed", "operating"];

interface SerialRow {
  id: string;
  serial_no: string;
}

export default function JourneyPage(props: PageProps) {
  const serial = props.tab.page.params?.serial ?? "";
  const { open, setParams, setTitle } = props;
  const spaceId = props.space.id;
  const nav = useMemo(
    () => ({
      open: (t: EntityType, i: string) => void openFromPage(spaceId, t, i, open),
      openUrl: (url: string) => open({ kind: "app", params: { url } }),
      openTransit: (shipment: string) => open({ kind: "deploy.transit", params: { shipment } }),
    }),
    [open, spaceId],
  );
  useEffect(() => {
    setTitle(serial ? `Journey · ${serial}` : "P3 journey");
  }, [serial, setTitle]);
  return (
    <div className="page ent-page">
      <EntityNav.Provider value={nav}>
        <SignInGate skeleton={<div className="page-pad"><GateSkeleton rows={10} /></div>}>
          <div className="page-pad ent-pad">
            <Picker current={serial} pick={(s) => setParams({ serial: s })} />
            {serial ? <SerialJourneyFull serial={serial} /> : null}
          </div>
        </SignInGate>
      </EntityNav.Provider>
    </div>
  );
}

function SerialJourneyFull({ serial }: { serial: string }) {
  const q = useJourney(serial);
  if (!isJourney(q.data)) {
    if (q.loading) return <GateSkeleton rows={8} />;
    const missing = q.error?.status === 404;
    return <p className="ent-empty bad">{missing ? `No serial ${serial}, or this Omegastar has no journey endpoint yet.` : `Couldn't load: ${q.error?.message ?? ""}`}</p>;
  }
  const j = q.data;
  return (
    <>
      <header className="ent-head">
        <div className="ent-head-text">
          <div className="ent-eyebrow">
            <span className="eyebrow">P3 journey · {j.part_number}</span>
            <StatusPill status={j.journey_status} />
            {j.classification && <span className="pill">{j.classification}</span>}
          </div>
          <h1><span className="ent-code">{j.serial_no}</span><span className="ent-title">{j.part_name}{j.status_since ? ` · since ${utc(j.status_since)}` : ""}</span></h1>
        </div>
      </header>
      <JourneyView j={j} />
    </>
  );
}

const isTopUnit = (r: SerialRow) => !/-(BB|LENS-\d+|SA-.+)$/.test(r.serial_no);
const useStatus = (status: string) => useQuery<Page<SerialRow>>("/serials", { status, limit: 25 }, { types: ["serials"] });

function usePickList() {
  const lists = [
    useStatus(PICK_STATUSES[0]), useStatus(PICK_STATUSES[1]), useStatus(PICK_STATUSES[2]),
    useStatus(PICK_STATUSES[3]), useStatus(PICK_STATUSES[4]), useStatus(PICK_STATUSES[5]),
  ];
  return PICK_STATUSES.map((status, i) => ({ status, rows: (lists[i].data?.items ?? []).filter(isTopUnit) }));
}

function Picker({ current, pick }: { current: string; pick(s: string): void }) {
  const groups = usePickList().filter((g) => g.rows.length);
  const [text, setText] = useState(current);
  return (
    <Section title="P3s from the factory to the site" count={groups.reduce((n, g) => n + g.rows.length, 0)}>
      <form className="jr-pick" onSubmit={(e) => (e.preventDefault(), text.trim() && pick(text.trim()))}>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Serial number or id" aria-label="Serial" />
        <button type="submit" className="btn">Open</button>
      </form>
      {groups.map((g) => (
        <div key={g.status} className="jr-pick">
          <StatusPill status={g.status} />
          {g.rows.map((r) => (
            <button key={r.id} type="button" className={`btn ghost${r.serial_no === current ? " on" : ""}`} onClick={() => pick(r.serial_no)}>
              {r.serial_no}
            </button>
          ))}
        </div>
      ))}
    </Section>
  );
}

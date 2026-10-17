// mfg.journey: one P3 from raw parts to operating at the site (params {serial}: number or id). Without a
// serial it lists every P3 (stage chips with true counts, search, paging); with one, the picker folds to
// "Change unit" in the header so the journey is the first screen.

import { Link2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { GateSkeleton, SignInGate } from "../../shell/SignInGate";
import { copyViewLink } from "../../shell/share";
import { humanTitle, Problem } from "../../ui/human";
import type { PageProps } from "../types";
import { isJourney, JourneyView, useJourney } from "./Journey";
import { ChangeUnit, NotFound, UnitPicker } from "./journey/Picker";
import { unitTitle } from "./journey/words";
import { openFromPage } from "./open";
import { EntityNav } from "./parts";
import type { EntityType } from "./kinds";
import "./entity.css";
import "./journey.css";

/** The view params a unit's journey carries; picking another unit clears them. */
const VIEW = { section: "", unit: "", tl: "", tlsub: "", tlall: "" };

export default function JourneyPage(props: PageProps) {
  const params = props.tab.page.params ?? {};
  const serial = params.serial ?? "";
  const { open, setParams, setTitle } = props;
  const spaceId = props.space.id;
  const nav = useMemo(
    () => ({
      open: (t: EntityType, i: string) => void openFromPage(spaceId, t, i, open),
      openUrl: (url: string) => open({ kind: "app", params: { url } }),
      openTransit: (shipment: string) => open({ kind: "deploy.transit", params: { shipment } }),
      openUnit: (serialNo: string) => open({ kind: "deploy.unit", params: { serial: serialNo } }),
      openPage: open,
    }),
    [open, spaceId],
  );
  const pick = (s: string) => setParams({ serial: s, ...VIEW });
  const browse = () => setParams({ serial: "", ...VIEW });
  return (
    <div className="page ent-page">
      <EntityNav.Provider value={nav}>
        <SignInGate skeleton={<div className="page-pad"><GateSkeleton rows={10} /></div>}>
          <div className="page-pad ent-pad">
            {serial ? (
              <UnitJourney key={serial} serial={serial} params={params} setParams={setParams} setTitle={setTitle} pick={pick} browse={browse} page={props.tab.page} />
            ) : (
              <Titled title="P3 units" setTitle={setTitle}>
                <UnitPicker params={params} setParams={setParams} pick={pick} />
              </Titled>
            )}
          </div>
        </SignInGate>
      </EntityNav.Provider>
    </div>
  );
}

function Titled({ title, setTitle, children }: { title: string; setTitle(t: string): void; children: ReactNode }) {
  useEffect(() => {
    setTitle(title);
  }, [title, setTitle]);
  return <>{children}</>;
}

interface UnitProps {
  serial: string;
  params: Record<string, string>;
  setParams(p: Record<string, string>): void;
  setTitle(t: string): void;
  pick(serial: string): void;
  browse(): void;
  page: PageProps["tab"]["page"];
}

/** "Retry" remounts the body: its query starts over (a failed read is never cached). */
function UnitJourney(props: UnitProps) {
  const [tries, setTries] = useState(0);
  return <UnitBody key={tries} {...props} retry={() => setTries((n) => n + 1)} />;
}

function UnitBody({ serial, params, setParams, setTitle, pick, browse, page, retry }: UnitProps & { retry(): void }) {
  const q = useJourney(serial);
  const j = isJourney(q.data) ? q.data : null;
  // The tab reads like the page: "P3 #0088 · journey", from the same words as the h1.
  const title = j ? unitTitle(j.serial_no, j.part_name) : humanTitle("serial", { serial_no: serial });
  useEffect(() => {
    setTitle(`${title} · journey`);
  }, [title, setTitle]);
  const actions = (
    <>
      <ChangeUnit current={j?.serial_no ?? serial} pick={pick} browse={browse} />
      <button type="button" className="btn ghost" onClick={() => void copyViewLink({ page })} title="Copy a link to this view">
        <Link2 aria-hidden /> Copy link
      </button>
    </>
  );
  if (!j) {
    if (q.loading || (!q.error && !q.data)) return <GateSkeleton rows={8} />;
    if (q.error?.status === 404) return <NotFound serial={serial} pick={pick} browse={browse} />;
    return <Problem error={q.error ?? new Error("The server answered without a journey.")} what={`the journey of ${serial}`} onRetry={retry} />;
  }
  return <JourneyView j={j} params={params} setParams={setParams} actions={actions} />;
}

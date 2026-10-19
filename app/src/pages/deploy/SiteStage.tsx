// A site's stage badge, one set of words on Sites, Timeline and Wiring: the build-out stage its units
// say (commission/sitesModel siteStageOf: Planned · Building · Commissioning · Operating), the record's
// own status in the tip when it lags.

import { Badge, StatusBadge, toneOf } from "../../ui/flow";
import { statusWord } from "../../ui/human";
import { lagging, SITE_STAGES, siteStageOf } from "../commission/sitesModel";

type Units = Parameters<typeof siteStageOf>[1];

/** The stage's 1-word label ("Building"), else the glossary's words for an off-ladder status. */
export const siteStageLabel = (stage: string) => SITE_STAGES.find((s) => s.key === stage)?.label ?? statusWord("site", stage).label;

export function SiteStageBadge({ status, units, plain }: { status: string; units: Units; plain?: boolean }) {
  const stage = siteStageOf(status, units);
  if (!lagging(status, stage)) return <StatusBadge entity="site" value={stage} label={siteStageLabel(stage)} plain={plain} />;
  const w = statusWord("site", stage);
  return (
    <Badge tone={toneOf(w.tone)} plain={plain} tip={`Its units say ${siteStageLabel(stage)}; the site's record still says ${siteStageLabel(status)}.`}>
      {siteStageLabel(stage)}
    </Badge>
  );
}

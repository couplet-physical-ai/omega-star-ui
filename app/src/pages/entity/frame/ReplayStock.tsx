// A replayed serial's "Lots in stock" card only when some lot was in by then and not yet used: an
// empty card ("0 · No lots received for this unit yet") is a "no record" line (DESIGN §1.6).

import { useMemo } from "react";
import { mirror, useQuery, useTypeVersion, type Lot } from "../../../omega/data";
import { useAsOf } from "../../../omega/replay/context";
import { lotsAsOf, ReplayLots } from "../../../omega/replay/ReplayLots";
import { GENEALOGY, TREE_PARAMS, tracePath, type Trace } from "../Genealogy";

export function ReplayStock({ serialId }: { serialId: string }) {
  const at = useAsOf(serialId)?.at;
  const trace = useQuery<Trace>(tracePath(serialId), TREE_PARAMS, { types: GENEALOGY }).data;
  const v = useTypeVersion("lots");
  const waiting = useMemo(() => {
    void v;
    return at === undefined ? 0 : lotsAsOf(trace?.nodes ?? [], (id) => mirror.row("lots", id) as Lot | null, at).filter((r) => !r.consumedAt).length;
  }, [trace, at, v]);
  return waiting ? <ReplayLots serialId={serialId} /> : null;
}

// A serial's chip in words ("P3 #0088", "Black box for P3 #0088"), its number in the tooltip.

import { EntityChip } from "../parts";
import { useEntity } from "../useEntity";
import { unitWords } from "./words";

export function SerialChip({ id }: { id: string }) {
  const { row } = useEntity<{ serial_no?: string }>("serial", id);
  const no = row?.serial_no;
  if (!no) return <EntityChip type="serial" id={id} />;
  return <EntityChip type="serial" id={id} label={unitWords(no)} />;
}

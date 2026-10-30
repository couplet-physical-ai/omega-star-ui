// owned by T-12
// Band renderers for SectionList: how neighbouring sections that share `props.band` are laid out together.
import type { ReactNode } from "react";
import { Columns } from "../../ui/flow";
import type { SectionSlotEl } from "./SectionList";

/** `band: "columns"`: main column, then `props.column: "side"` ones in the side column (none → one column). */
export function columnsBand(slots: SectionSlotEl[]): ReactNode {
  const side = slots.filter((s) => s.node.props?.column === "side").map((s) => s.el);
  const main = slots.filter((s) => s.node.props?.column !== "side").map((s) => s.el);
  return <Columns main={main} side={side.length ? side : undefined} />;
}

/** A band that wraps its sections in one element, e.g. `wrapBand("ent-main")`. */
export function wrapBand(className: string): (slots: SectionSlotEl[]) => ReactNode {
  return (slots) => <div className={className}>{slots.map((s) => s.el)}</div>;
}

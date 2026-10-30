// os.tabs (children become tabs), os.grid (children in 1–4 columns) and os.page (a cfg: page's frame:
// header from the page node, then its sections in layout order) — CONTRACT §6.4.
import { Tabs } from "@exowatt/omegastar-ui";
import type { CSSProperties } from "react";
import { Icon } from "../../shell/Icon";
import { FlowPage, PageHeader, Panel } from "../../ui/flow";
import { pageAddress } from "../layout/address";
import type { HostedPageProps } from "../pageHost";
import { SectionList } from "../sections/SectionList";
import { ChildNode, visibleChildren } from "./Child";
import { humanize } from "./fields";
import { useNodeProps, type SectionProps } from "./types";

export function OsTabs(props: SectionProps) {
  const kids = visibleChildren(props.node);
  if (!kids.length) return null;
  const tabs = kids.map((k) => ({ id: k.id, label: k.title ?? k.label ?? humanize(k.id) }));
  return (
    <Tabs tabs={tabs} label={props.node.title ?? "Views"}>
      {(id) => {
        const kid = kids.find((k) => k.id === id);
        return kid ? <ChildNode node={kid} from={props} /> : null;
      }}
    </Tabs>
  );
}

export function OsGrid(props: SectionProps) {
  const { columns } = useNodeProps<{ columns?: number }>(props);
  const n = Math.max(1, Math.min(4, Math.trunc(Number(columns) || 2)));
  return (
    <div className="nc-grid" style={{ "--nc-cols": n } as CSSProperties}>
      {visibleChildren(props.node).map((k) => (
        <div key={k.id} className="nc-grid-cell">
          {k.title ? (
            <Panel title={k.title}>
              <ChildNode node={k} from={props} />
            </Panel>
          ) : (
            <ChildNode node={k} from={props} />
          )}
        </div>
      ))}
    </div>
  );
}

/** The frame of a `cfg:<slug>` page: its sections render through SectionList, so overlays can rearrange them. */
export function OsPage({ node, tab }: HostedPageProps) {
  const params = tab.page.params ?? {};
  return (
    <FlowPage width="wide" className="nc-page">
      <PageHeader title={node.title} icon={node.icon ? <Icon name={node.icon} size={18} /> : undefined} tip={node.description} />
      <SectionList address={pageAddress(node.id)} render={{}} ctx={{ params }} />
    </FlowPage>
  );
}

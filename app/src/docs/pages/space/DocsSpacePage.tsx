// One doc space: its home page and tree.

import type { PageProps } from "../../../pages/types";
import { useDocsView } from "../../shell/view";
import { DocsEmpty } from "../../shell/ui";

export default function DocsSpacePage(props: PageProps) {
  useDocsView(props, { title: "Doc space", trail: [{ label: "Doc space" }] });
  return (
    <div className="page dx-view">
      <DocsEmpty title="Doc space">Coming in this build.</DocsEmpty>
    </div>
  );
}

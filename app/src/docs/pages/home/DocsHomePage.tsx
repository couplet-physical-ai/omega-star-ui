// Docs home: recent, starred, spaces, updates.

import type { PageProps } from "../../../pages/types";
import { useDocsView } from "../../shell/view";
import { DocsEmpty } from "../../shell/ui";

export default function DocsHomePage(props: PageProps) {
  useDocsView(props, { title: "Docs", trail: [{ label: "Docs" }] });
  return (
    <div className="page dx-view">
      <DocsEmpty title="Docs">Coming in this build.</DocsEmpty>
    </div>
  );
}

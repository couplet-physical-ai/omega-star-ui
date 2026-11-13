// Search every page you can read.

import type { PageProps } from "../../../pages/types";
import { useDocsView } from "../../shell/view";
import { DocsEmpty } from "../../shell/ui";

export default function DocsSearchPage(props: PageProps) {
  useDocsView(props, { title: "Search docs", trail: [{ label: "Search docs" }] });
  return (
    <div className="page dx-view">
      <DocsEmpty title="Search docs">Coming in this build.</DocsEmpty>
    </div>
  );
}

// Page templates.

import type { PageProps } from "../../../pages/types";
import { useDocsView } from "../../shell/view";
import { DocsEmpty } from "../../shell/ui";

export default function DocsTemplatesPage(props: PageProps) {
  useDocsView(props, { title: "Templates", trail: [{ label: "Templates" }] });
  return (
    <div className="page dx-view">
      <DocsEmpty title="Templates">Coming in this build.</DocsEmpty>
    </div>
  );
}

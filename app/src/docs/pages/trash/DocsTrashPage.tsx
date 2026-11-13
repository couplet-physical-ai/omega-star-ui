// Pages in the trash.

import type { PageProps } from "../../../pages/types";
import { useDocsView } from "../../shell/view";
import { DocsEmpty } from "../../shell/ui";

export default function DocsTrashPage(props: PageProps) {
  useDocsView(props, { title: "Trash", trail: [{ label: "Trash" }] });
  return (
    <div className="page dx-view">
      <DocsEmpty title="Trash">Coming in this build.</DocsEmpty>
    </div>
  );
}

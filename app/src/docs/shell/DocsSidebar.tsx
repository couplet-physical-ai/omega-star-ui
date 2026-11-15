// Docs' column in the sidebar (shell/Sidebar.tsx shows it in Docs mode): a lazy chunk of its own, so the Apps
// first load carries none of it.

import type { Session } from "../../omega";
import type { Actions } from "../../shell/actions";
import { useDocsEvents } from "../data/hooks";
import { DocsSidebarBody } from "./sidebar/DocsSidebarBody";

export default function DocsSidebar({ session, actions }: { session: Session; actions: Actions }) {
  useDocsEvents();
  return <DocsSidebarBody session={session} actions={actions} />;
}

// What the shell mounts for the admin portal: the sidebar row, the layer over the stage and the palette command.
// All of them check `me.can.admin_portal`; for anyone else they render nothing and fetch nothing.
import { lazy, Suspense, useEffect } from "react";
import { Icon } from "../../shell/Icon";
import type { Command } from "../../shell/Palette";
import { useMe } from "../layout/hooks";
import type { PlatformMe } from "../types";
import { canAdmin, closeAdmin, openAdmin, useAdminOpen, useAdminRequest } from "./route";
import "./shell.css";

export { adminLink, closeAdmin, closingAdmin, isAdminLink, openAdmin, requestAdmin, useAdminOpen } from "./route";

const AdminPage = lazy(() => import("./AdminPage"));

/** True while the portal is in front: open and the caller is a super admin. */
export function useAdminShown(): boolean {
  const open = useAdminOpen();
  const me = useMe();
  return open && canAdmin(me);
}

/** The web app's address while the portal is in front (`/app/admin`), so a reload comes back to it. */
function useAdminAddress(shown: boolean, web: boolean): void {
  useEffect(() => {
    if (!shown || !web) return;
    const want = `${(import.meta.env.BASE_URL ?? "/").replace(/\/?$/, "/")}admin`;
    if (location.pathname + location.search !== want) history.replaceState(history.state, "", want);
  }, [shown, web]);
}

/** The layer over the stage. `onHome` shows Home when someone else follows an admin link. */
export function AdminHost({ onHome, web }: { onHome(): void; web: boolean }) {
  const me = useMe();
  const open = useAdminOpen();
  const shown = open && canAdmin(me);
  useAdminRequest(me, onHome);
  useAdminAddress(shown, web);
  useEffect(() => {
    if (open && me && !canAdmin(me)) closeAdmin();
  }, [open, me]);
  if (!shown) return null;
  return (
    <div className="adm-layer">
      <Suspense fallback={null}>
        <AdminPage />
      </Suspense>
    </div>
  );
}

/** The Admin row at the bottom of the sidebar, over the account row. */
export function AdminRow() {
  const me = useMe();
  const open = useAdminOpen();
  if (!canAdmin(me)) return null;
  return (
    <div className="side-group adm-side">
      <button type="button" className={`tab nav-row${open ? " on" : ""}`} aria-current={open ? "page" : undefined} data-nav="admin" onClick={open ? closeAdmin : openAdmin}>
        <Icon name="shield" size={15} className="ti" />
        <span className="tt">Admin</span>
      </button>
    </div>
  );
}

/** ⌘K's "Admin" command, for super admins only. */
export function adminCommands(me: PlatformMe | null): Command[] {
  if (!canAdmin(me)) return [];
  return [{ id: "cmd:admin", title: "Admin", hint: "Visibility, people, plugins and history", icon: "shield", group: "Pages", run: openAdmin }];
}

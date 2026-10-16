import type { Op, OpArgs, Session } from "../../omega/types";
import type { demoRoute } from "./presentation";

type Route = NonNullable<ReturnType<typeof demoRoute>>;
type Call = <O extends Op>(op: O, args: OpArgs[O]) => Promise<unknown>;

function findDemoTab(session: Session, route: Route): string | undefined {
  const space = session.spaces.find((candidate) => candidate.id === "deployment");
  return [...(space?.pinned ?? []), ...(space?.tabs ?? [])].find((id) => {
    const page = session.tabsById[id]?.page;
    return page?.kind === "deploy.demo" && page.params?.session === route.session
      && (page.params?.view ?? "display") === route.view;
  });
}

export async function openDemoRoute(session: Session, call: Call, route: Route) {
  const existing = findDemoTab(session, route);
  await call("space_select", { id: "deployment" });
  if (route.view === "controller") await call("layout_set", { sidebarHidden: true });
  if (existing) return call("tab_select", { id: existing });
  const params = { view: route.view, ...(route.session ? { session: route.session } : {}) };
  return call("tab_open", { page: { kind: "deploy.demo", params }, space: "deployment" });
}

import { describe, expect, it } from "vitest";
import spacesJson from "../../../../catalog/spaces.json";
import pagesJson from "../../../../catalog/pages.json";
import { apply, initialSession } from "../../omega/ops";
import type { Catalog, Op, OpArgs } from "../../omega/types";
import { openDemoRoute } from "./routing";

const catalog: Catalog = {
  spaces: spacesJson.spaces as Catalog["spaces"], pages: pagesJson.pages as Catalog["pages"],
  apps: pagesJson.apps as Catalog["apps"], pinnedSites: [], retiredPinnedSites: [],
};
const ID = "0199e9d2-492d-7bd7-8ee6-bc1ef317e443";

describe("demo route restoration", () => {
  it("reuses restored tabs on reload and reauthentication, keeping roles and sessions distinct", async () => {
    let session = initialSession(catalog);
    const call = async <O extends Op>(op: O, args: OpArgs[O]) => (session = apply(catalog, session, op, args));
    const count = () => Object.values(session.tabsById).filter((tab) => tab.page.kind === "deploy.demo").length;
    const initialCount = count();
    await openDemoRoute(session, call, { view: "display" });
    expect(count()).toBe(initialCount);
    await openDemoRoute(session, call, { session: ID, view: "display" });
    const display = session.spaces.find((space) => space.id === "deployment")!.activeTab;
    await openDemoRoute(session, call, { session: ID, view: "controller" });
    const controller = session.spaces.find((space) => space.id === "deployment")!.activeTab;
    expect(controller).not.toBe(display);
    for (let refresh = 0; refresh < 3; refresh++) {
      session = JSON.parse(JSON.stringify(session));
      await openDemoRoute(session, call, { session: ID, view: "display" });
      expect(session.spaces.find((space) => space.id === "deployment")!.activeTab).toBe(display);
      await openDemoRoute(session, call, { session: ID, view: "controller" });
      expect(session.spaces.find((space) => space.id === "deployment")!.activeTab).toBe(controller);
    }
    expect(count()).toBe(initialCount + 2);
    await openDemoRoute(session, call, { session: "0199e9d2-492d-7bd7-8ee6-bc1ef317e444", view: "controller" });
    expect(count()).toBe(initialCount + 3);
  });
});

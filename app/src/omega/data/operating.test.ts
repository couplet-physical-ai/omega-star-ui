import { afterEach, describe, expect, it } from "vitest";
import { mirror } from "./mirror";
import { EMS_ONLINE, isOperating, pickUnit, unitIndex, unitState } from "./operating";
import type { Commissioning, EmsLink, InstalledAsset } from "./types";

const SERIAL = "01a0e827-8820-798d-a6cc-dea10aac7eb2";
const stamp = { created_at: "2026-10-15T10:00:00Z", updated_at: "2026-10-15T10:00:00Z" };
const attributed = { person_id: null, agent_id: null };

const install = (patch: Partial<InstalledAsset> = {}): InstalledAsset => ({
  id: "019a0000-0000-7000-8000-0000000000a1", functional_location_id: "fl1", site_id: "s1", serial_id: SERIAL,
  valid_from: "2026-10-15T09:00:00Z", valid_to: null, note: "", recorded_at: "2026-10-15T09:00:00Z", ...attributed, ...patch,
});
const item = (code: string, status = "pass") => ({ code, title: code, status, note: "" });
const ALL_PASS = [item("QR-SCAN"), item("GPS-FIX"), item("EMS-ENROLL"), item(EMS_ONLINE)];
const cx = (patch: Partial<Commissioning> = {}): Commissioning => ({
  id: "019a0000-0000-7000-8000-0000000000c1", serial_id: SERIAL, site_id: "s1", functional_location_id: "fl1", ems_link_id: "l1",
  checklist: ALL_PASS, status: "complete", completed_at: "2026-10-15T10:05:00Z", ...stamp, ...patch,
});
const link = (patch: Partial<EmsLink> = {}): EmsLink => ({
  id: "l1", serial_id: SERIAL, ems_site_id: "site-3ad8f5d8", ems_system_id: "lh-alpha-neb-001", tag_map: {}, active: true, ...stamp, ...attributed, ...patch,
});

afterEach(() => mirror.dispose());

describe("unitState (OS 2.6, client-derived)", () => {
  it("not installed: never operating, whatever EMS says", () => {
    expect(isOperating(null, cx(), link())).toBe(false);
    expect(unitState({ status: "shipped" }, null, cx(), link())).toBe("shipped");
    expect(isOperating(install({ valid_to: "2026-10-15T11:00:00Z" }), cx(), link())).toBe(false);
  });

  it("complete but EMS-ONLINE pending: still commissioning", () => {
    const pending = cx({ checklist: [item("QR-SCAN"), item("GPS-FIX"), item("EMS-ENROLL"), item(EMS_ONLINE, "pending")] });
    expect(unitState({ status: "installed" }, install(), pending, link())).toBe("commissioning");
    expect(unitState({ status: "installed" }, install(), cx({ status: "open", completed_at: null }), link())).toBe("commissioning");
  });

  it("link inactive: falls back to the serial's own status", () => {
    expect(unitState({ status: "installed" }, install(), cx(), link({ active: false }))).toBe("installed");
    expect(unitState(null, install(), cx(), link({ active: false }))).toBe("installed");
    expect(unitState({ status: "installed" }, install(), cx(), null)).toBe("installed");
  });

  it("all true: operating (and only at the site it is installed at)", () => {
    expect(unitState({ status: "installed" }, install(), cx(), link())).toBe("operating");
    expect(unitState(null, install(), cx(), link())).toBe("operating");
    expect(unitState({ status: "installed" }, install({ site_id: "s2" }), cx(), link())).toBe("installed");
  });

  it("a server that already says operating (PR #21) passes through; returned and retired win", () => {
    expect(unitState({ status: "operating" }, null, null, null)).toBe("operating");
    expect(unitState({ status: "retired" }, install(), cx(), link())).toBe("retired");
  });
});

describe("pickUnit", () => {
  it("takes the open install, the newest commissioning at its site, and the link that commissioning names", () => {
    const older = cx({ id: "019a0000-0000-7000-8000-0000000000b0", status: "failed", ems_link_id: null });
    const elsewhere = cx({ id: "019a0000-0000-7000-8000-0000000000f0", site_id: "s9", ems_link_id: "l2" });
    const u = pickUnit([install({ id: "a0", valid_to: "2026-10-01T00:00:00Z" }), install()], [older, cx(), elsewhere], [link({ id: "l2", active: true }), link()]);
    expect(u.openInstall?.id).toBe(install().id);
    expect(u.commissioning?.id).toBe(cx().id);
    expect(u.link?.id).toBe("l1");
  });

  it("without a named link, any active link for the serial", () => {
    const u = pickUnit([], [cx({ ems_link_id: null })], [link({ id: "l0", active: false }), link({ id: "l3" })]);
    expect(u.link?.id).toBe("l3");
  });
});

describe("unitIndex", () => {
  it("is one shared index until installs, commissionings or EMS links change", () => {
    mirror.replace({ seq: 1, entities: { installed_assets: [install() as never], commissionings: [cx() as never], ems_links: [link() as never] } });
    const a = unitIndex();
    expect(unitIndex()).toBe(a);
    const u = a.of(SERIAL);
    expect(unitState(null, u.openInstall, u.commissioning, u.link)).toBe("operating");
    mirror.delta({ seq: 2, upserts: { ems_links: [link({ active: false }) as never] } });
    const b = unitIndex();
    expect(b).not.toBe(a);
    const v = b.of(SERIAL);
    expect(unitState(null, v.openInstall, v.commissioning, v.link)).toBe("installed");
  });
});

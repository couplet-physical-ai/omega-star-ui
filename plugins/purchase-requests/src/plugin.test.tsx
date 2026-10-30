// The whole plugin against a fake host: the page from the "New purchase request" command through submit,
// approve and Create PO; then the part record's section and the Open requests widget on the same data.
import { act, useState } from "react";
import { describe, expect, it } from "vitest";
import { createFakeHost, renderWithHost, type FakeHost } from "@exowatt/omegastar-sdk/testing";
import type { Actor, PluginPageProps } from "@exowatt/omegastar-sdk";
import OpenRequests from "./OpenRequests";
import PartRequests from "./PartRequests";
import RequestsPage from "./RequestsPage";
import { API, REQUESTS } from "./api";

const BOLT = { id: "0190a000-0000-7000-8000-0000000000b1", part_number: "PN-100", name: "M8 bolt" };
const PUMP = { id: "0190a000-0000-7000-8000-0000000000b2", part_number: "PN-200", name: "Coolant pump" };
const ANA: Actor = { personId: "0190a000-0000-7000-8000-0000000000a1", email: "ana@exowatt.com", name: "Ana Diaz", roles: [], admin: false };
const BO: Actor = { personId: "0190a000-0000-7000-8000-0000000000a2", email: "bo@exowatt.com", name: "Bo Lee", roles: [], admin: false };
const PO_ID = "0190a000-0000-7000-8000-0000000000c1";
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function makeHost(): { host: FakeHost; poCalls: Record<string, unknown>[] } {
  const poCalls: Record<string, unknown>[] = [];
  const host: FakeHost = createFakeHost({
    actor: ANA,
    apis: {
      [API]: {
        [REQUESTS]: [{ id: "0190a000-0000-7000-8000-0000000000d1", part_id: PUMP.id, qty: 1, status: "submitted", requester: BO.personId, created_at: "2026-10-29T09:00:00Z" }],
        "status-counts": () => {
          const n = new Map<string, number>();
          for (const r of host.records(API, REQUESTS)) n.set(String(r.status), (n.get(String(r.status)) ?? 0) + 1);
          return { items: [...n].map(([status, k]) => ({ status, n: k })), next_offset: null };
        },
        "create-po": (body: Record<string, unknown>) => {
          poCalls.push(body);
          return { order: { id: PO_ID, po_number: "PO-000042-X", title: body.title, status: "requested" } };
        },
      },
    },
    methods: { [`${API}/status-counts`]: "GET" },
    tables: {
      parts: [BOLT, PUMP],
      people: [
        { id: ANA.personId, name: ANA.name, email: ANA.email },
        { id: BO.personId, name: BO.name, email: BO.email },
      ],
    },
    settings: { approverEmails: ["Bo@Exowatt.com"] },
  });
  return { host, poCalls };
}

function Harness({ initial }: { initial: Record<string, string> }) {
  const [params, set] = useState(initial);
  const props: PluginPageProps = {
    params,
    setParams: (p) => set((o) => ({ ...o, ...p })),
    setTitle: () => {},
    open: () => {},
    visible: true,
    space: { id: "procurement", title: "Procurement" },
    node: { id: "plugin:exowatt.purchase-requests/requests", title: "Purchase requests" },
  };
  return <RequestsPage {...props} />;
}

const all = <E extends Element>(sel: string) => [...document.body.querySelectorAll<E>(sel)];
const nameOf = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
const button = (name: string) => all<HTMLButtonElement>("button").find((b) => nameOf(b) === name) ?? null;
const dialog = () => document.body.querySelector<HTMLElement>("[role=dialog]");

/** The control a visible label names (FieldShell wires label[for] → id). */
function field<E extends HTMLElement = HTMLInputElement>(label: string): E {
  const l = all<HTMLLabelElement>("label").find((x) => x.textContent?.replace(/\*/g, "").trim() === label);
  if (!l) throw new Error(`no field labelled ${label}`);
  return document.getElementById(l.htmlFor) as E;
}

/** Types like a person: React's value tracker sees the change. */
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(el: HTMLElement | null, r: { flush(): Promise<void> }) {
  if (!el) throw new Error("nothing to click");
  act(() => el.click());
  await r.flush();
}

const record = (host: FakeHost, id: string) => host.records(API, REQUESTS).find((x) => x.id === id)!;

describe("Purchase requests plugin", () => {
  it("runs a request from the command through submit, approve and Create PO", async () => {
    const { host, poCalls } = makeHost();
    const r = renderWithHost(<Harness initial={{ new: "1" }} />, host);
    await r.waitFor(() => expect(dialog()?.textContent).toContain("New purchase request"));
    await r.waitFor(() => expect(button("Submitted, 1 request")).not.toBeNull());
    expect(r.container.textContent).toContain("PN-200");

    await click(button("Save draft"), r);
    expect(dialog()?.textContent).toContain("Pick the part to buy.");
    expect(host.records(API, REQUESTS)).toHaveLength(1);

    type(field("Part"), "bolt");
    await click(all<HTMLElement>("[role=option]").find((o) => o.textContent?.includes("M8 bolt")) ?? null, r);
    type(field("Quantity"), "3");
    type(field("Need by"), "2026-11-20");
    type(field<HTMLTextAreaElement>("Notes"), "For the Q4 build");
    await click(button("Save draft"), r);
    await r.waitFor(() => expect(host.records(API, REQUESTS)).toHaveLength(2));
    const id = String(host.records(API, REQUESTS)[0].id);
    expect(record(host, id)).toMatchObject({ part_id: BOLT.id, qty: 3, need_by: "2026-11-20", notes: "For the Q4 build", status: "draft", requester: ANA.personId });
    expect(host.toasts.at(-1)?.text).toBe("Request saved as a draft");

    await r.waitFor(() => expect(dialog()?.textContent).toContain("Request · PN-100 × 3"));
    expect(dialog()?.textContent).toContain("Nov 20, 2026");
    expect(button("Approve")).toBeNull();
    await click(button("Submit for approval"), r);
    await r.waitFor(() => expect(record(host, id).status).toBe("submitted"));
    expect(button("Approve")).toBeNull();

    act(() => host.setActor(BO));
    await r.waitFor(() => expect(button("Approve")).not.toBeNull());
    await click(button("Approve"), r);
    await r.waitFor(() => expect(record(host, id).status).toBe("approved"));
    await r.waitFor(() => expect(button("Create PO")).not.toBeNull());

    await click(button("Create PO"), r);
    expect(dialog()?.textContent).toContain("Who sells it?");
    expect(poCalls).toHaveLength(0);
    type(field("Vendor"), "Fastenal");
    await click(button("Create PO"), r);
    await r.waitFor(() => expect(record(host, id)).toMatchObject({ status: "ordered", po_id: PO_ID }));
    expect(poCalls).toEqual([expect.objectContaining({ vendor: "Fastenal", title: "PN-100 · M8 bolt × 3", part_id: BOLT.id, qty: 3, need_by: "2026-11-20", notes: "For the Q4 build" })]);
    expect(String(poCalls[0].po_id)).toMatch(UUID_V7);
    expect(host.calls.some((c) => c.method === "POST" && c.path === `/api/v1/x/${API}/create-po`)).toBe(true);
    const done = host.toasts.at(-1)!;
    expect(done.text).toBe("Created PO-000042-X");
    act(() => done.opts!.action!.run());
    await click(button("Open part"), r);
    expect(host.navigations).toEqual([
      { to: "record", kind: "purchase_order", id: PO_ID },
      { to: "record", kind: "part", id: BOLT.id },
    ]);

    await click(button("Close"), r);
    expect(dialog()).toBeNull();
    await click(button("Ordered, 1 request"), r);
    await r.waitFor(() => expect(all("tbody tr[data-row]")).toHaveLength(1));
    expect(host.calls.at(-1)?.path).toContain("status=ordered");
    const row = all<HTMLTableRowElement>("tbody tr[data-row]")[0];
    act(() => row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await r.waitFor(() => expect(dialog()?.textContent).toContain("Open purchase order"));
    r.unmount();
  });

  it("shows a part's requests on its record page and counts open ones in the widget", async () => {
    const { host } = makeHost();
    const section = { id: "part-requests", title: "Purchase requests" };
    const s = renderWithHost(<PartRequests node={section} page="os.entity" params={{}} record={{ kind: "part", id: PUMP.id }} />, host);
    await s.waitFor(() => expect(s.container.textContent).toContain("Bo Lee"));
    expect(s.container.textContent).toContain("1 wanted");

    await click(button("Request this part"), s);
    expect(field("Part").value).toBe("PN-200 · Coolant pump");
    expect(field("Part").disabled).toBe(true);
    type(field("Quantity"), "2");
    await click(button("Save and submit"), s);
    await s.waitFor(() => expect(host.records(API, REQUESTS)).toHaveLength(2));
    expect(host.records(API, REQUESTS)[0]).toMatchObject({ part_id: PUMP.id, qty: 2, status: "submitted", requester: ANA.personId });
    await s.waitFor(() => expect(all(".exowatt_purchase_requests-section li")).toHaveLength(2));
    await click(all<HTMLButtonElement>(".exowatt_purchase_requests-section li button")[0], s);
    expect(host.navigations.at(-1)).toEqual({ to: "plugin", pageId: "requests", params: { id: host.records(API, REQUESTS)[0].id } });
    s.unmount();

    const other = renderWithHost(<PartRequests node={section} page="os.entity" params={{}} record={{ kind: "serial", id: PUMP.id }} />, host);
    expect(other.container.innerHTML).toBe("");
    other.unmount();

    const w = renderWithHost(<OpenRequests node={{ id: "open-requests", title: "Open requests" }} size="m" />, host);
    await w.waitFor(() => expect(button("Waiting for approval, 2")).not.toBeNull());
    expect(w.container.querySelector(".h-count")?.textContent).toBe("2");
    expect(all(".exowatt_purchase_requests-widget li")).toHaveLength(2);
    await click(button("Waiting for approval, 2"), w);
    expect(host.navigations.at(-1)).toEqual({ to: "plugin", pageId: "requests", params: { stage: "submitted" } });
    w.unmount();
  });
});

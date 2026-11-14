// docs-routes wave B rate-limits ranked search and backlinks per person (10/s, burst 20, 429 docs_rate_limited with
// Retry-After). Typing a 30-character query at 15 keys/s into the search page, the editor's page links (quick search)
// and its mention picker never shows an error: a 429 is waited out and tried once more, silently, and the results
// are the last query's. Quick search and people search aren't limited at all.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDocsServer } from "../../data/fake";
import { cache, setDocsTransport } from "../../data/store";
import { ConnectError } from "../../../omega/connect";
import { setDocsOwner } from "../../../shell/docsHost";
import { installViewRoutes } from "../home/fakeViews";
import { viewProps } from "../home/viewTesting";
import { makeServices } from "../page/services";
import type { PageProps } from "../../../pages/types";
import DocsSearchPage from "./DocsSearchPage";

const QUERY = "receiver panel cleaning steps";
const KEY_MS = 1000 / 15;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let s: FakeDocsServer;
/** The limiter as the server keeps it, per route: tokens refilled at `rate`/s up to `burst`. */
let bucket: { tokens: number; at: number; rate: number; burst: number };
let refused: string[];
let calls: string[];

beforeEach(() => {
  setDocsOwner(() => "alice");
  localStorage.clear();
  cache.clear();
  s = new FakeDocsServer();
  installViewRoutes(s);
  s.addSpace("ENG", "Engineering");
  const p = s.addPage("ENG", "Receiver panel cleaning steps");
  s.pages.get(p.id)!.content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Wash the receiver panels." }] }] };
  s.addPage("ENG", "Receiver design");
  refused = [];
  calls = [];
  bucket = { tokens: 0, at: performance.now(), rate: 1, burst: 1 };
  const send = s.request.bind(s);
  s.request = (async (m: Parameters<typeof send>[0], path: string, body?: unknown) => {
    calls.push(path);
    const limited = /^\/search\?/.test(path) || /\/backlinks$/.test(path);
    if (limited) {
      const now = performance.now();
      bucket.tokens = Math.min(bucket.burst, bucket.tokens + ((now - bucket.at) / 1000) * bucket.rate);
      bucket.at = now;
      if (bucket.tokens < 1) {
        refused.push(path);
        throw new ConnectError({ status: 429, code: "docs_rate_limited", message: "Too many requests", hint: "", body: { error: { code: "docs_rate_limited", retry_after: 1 } } });
      }
      bucket.tokens -= 1;
    }
    return send(m, path, body);
  }) as typeof s.request;
  setDocsTransport(s);
});
afterEach(() => {
  cleanup();
  setDocsTransport(null);
  setDocsOwner(() => null);
});

function mount() {
  let props: PageProps = viewProps("docs.search", {});
  const setParams = vi.fn((patch: Record<string, string | undefined>) => {
    const next = Object.fromEntries(Object.entries({ ...props.tab.page.params, ...patch }).filter(([, x]) => x)) as Record<string, string>;
    props = { ...props, tab: { ...props.tab, page: { ...props.tab.page, params: next } } };
    r.rerender(<DocsSearchPage {...props} />);
  });
  props.setParams = setParams;
  const r = render(<DocsSearchPage {...props} />);
}

const noError = () => {
  expect(screen.queryByText(/Docs hit a problem|Too many requests|is busy|Try again/)).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
};

describe("rate limits (429 docs_rate_limited) never reach the person", () => {
  it("the search page: 30 characters at 15 keys/s with the limit spent; the 429 is waited out silently and the results are the last query's", async () => {
    mount();
    const field = screen.getByRole("searchbox");
    for (let i = 1; i <= QUERY.length; i++) {
      fireEvent.change(field, { target: { value: QUERY.slice(0, i) } });
      // The limit spent elsewhere (another tab, an agent of the person's) as the last key lands: the debounced search
      // meets a 429, and its retry a second later is let through.
      if (i === QUERY.length) bucket = { ...bucket, tokens: 0, at: performance.now() };
      await sleep(KEY_MS);
      noError();
    }
    const list = await screen.findByRole("list", { name: `Results for ${QUERY}` }, { timeout: 4_000 });
    expect(within(list).getAllByRole("link")[0].textContent).toContain("Receiver panel cleaning steps");
    expect(refused.length).toBeGreaterThan(0);
    noError();
  }, 15_000);

  it("the editor's page links (quick search) and mention picker: 30 keys at 15/s, all answered, none limited", async () => {
    const services = makeServices("p", "ENG", { open: () => {}, openSpace: () => {} } as never);
    const answers: unknown[] = [];
    for (let i = 1; i <= QUERY.length; i++) {
      answers.push(await services.searchPages!(QUERY.slice(0, i)), await services.searchPeople!(QUERY.slice(0, i)));
      await sleep(KEY_MS);
    }
    expect(answers.every(Array.isArray)).toBe(true);
    expect(refused).toEqual([]);
    expect(calls.filter((c) => c.startsWith("/quick")).length).toBe(QUERY.length);
    await waitFor(() => expect(calls.some((c) => c.startsWith("/principals"))).toBe(true));
  }, 15_000);
});

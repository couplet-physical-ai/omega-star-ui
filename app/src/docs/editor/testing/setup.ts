// The one jsdom setup every editor and schema test imports first (testing/setup.test.ts checks that they do).
// jsdom has no layout: ProseMirror's coordsAtPos/scrollToSelection and the popovers read these. Lazy chunks a test
// started are awaited before the next test and before the file ends, so none loads into a torn-down environment.
import { afterAll, afterEach, vi } from "vitest";

const empty = () => new DOMRect(0, 0, 0, 0);
const none = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= empty;
Range.prototype.getClientRects ??= none;
Element.prototype.scrollIntoView ??= () => {};
document.elementFromPoint ??= () => null;
(globalThis as { ClipboardEvent?: unknown }).ClipboardEvent ??= class extends Event {
  clipboardData = null;
};

// Tests build the full editor on a shared, often loaded box: 5 s is wall time, not correctness; a hang still fails.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
afterEach(() => vi.dynamicImportSettled());
// Recover notices are kept per (person, page) on this computer: none carries into the next test.
afterEach(() => {
  for (const k of Object.keys(localStorage)) if (k.startsWith("omega-star.docs.recover.")) localStorage.removeItem(k);
});
afterAll(() => vi.dynamicImportSettled());

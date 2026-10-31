// What a staged layout changes for this person, in a few words for the "Exowatt updated your workspace" prompt.
import type { Layout, NavNode, PluginInput } from "./types";

const MAX = 3;

const shownNav = (l: Layout, n: NavNode) => !n.hidden && !!l.pages[n.page] && !l.pages[n.page].hidden;

/** Every nav row's page with whether it shows, keyed by where it sits; rows of hidden spaces are the space's news. */
function navRows(l: Layout): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const n of l.global) out.set(`global/${n.page}`, shownNav(l, n));
  for (const s of l.spaces) if (!s.hidden) for (const n of s.nav) out.set(`${s.id}/${n.page}`, shownNav(l, n));
  return out;
}

const spaceOf = (key: string) => key.slice(0, key.indexOf("/"));

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

function spaceWords(before: Layout, after: Layout): string[] {
  const out: string[] = [];
  for (const s of after.spaces) {
    const was = before.spaces.find((b) => b.id === s.id);
    if (!was && !s.hidden) out.push(`${s.title} added`);
    else if (was && was.hidden !== s.hidden) out.push(`${s.title} ${s.hidden ? "hidden" : "shown"}`);
  }
  for (const b of before.spaces) if (!b.hidden && !after.spaces.some((s) => s.id === b.id)) out.push(`${b.title} removed`);
  return out;
}

function pageWords(before: Layout, after: Layout): string[] {
  const was = navRows(before);
  const open = new Set(["global", ...before.spaces.filter((s) => !s.hidden).map((s) => s.id)]);
  let hidden = 0;
  let shown = 0;
  for (const [key, on] of navRows(after)) {
    if (!open.has(spaceOf(key))) continue;
    const prev = was.get(key);
    if (prev === undefined ? on : prev !== on) on ? shown++ : hidden++;
  }
  return [...(shown ? [plural(shown, "1 page shown", "pages shown")] : []), ...(hidden ? [plural(hidden, "1 page hidden", "pages hidden")] : [])];
}

const loaded = (p: PluginInput) => p.status === "installed" || p.status === "update";

function pluginWords(before: readonly PluginInput[], after: readonly PluginInput[], name: (id: string) => string): string[] {
  const out: string[] = [];
  for (const p of after.filter(loaded)) {
    const was = before.find((b) => b.id === p.id && loaded(b));
    if (!was) out.push(`${name(p.id)} added`);
    else if (was.version !== p.version || was.digest !== p.digest) out.push(`${name(p.id)} updated`);
  }
  for (const b of before.filter(loaded)) if (!after.some((p) => p.id === b.id && loaded(p))) out.push(`${name(b.id)} removed`);
  return out;
}

/** "Sales hidden", "2 pages shown", "ExoTree updated": at most three, then "and more". Empty when nothing visible moved. */
export function describeChanges(before: Layout, after: Layout, plugins: { before: readonly PluginInput[]; after: readonly PluginInput[] }, name: (id: string) => string = (id) => id): string[] {
  const all = [...spaceWords(before, after), ...pageWords(before, after), ...pluginWords(plugins.before, plugins.after, name)];
  return all.length > MAX ? [...all.slice(0, MAX - 1), "and more"] : all;
}

// Made-up data for the admin portal's harness and tests: a small Exowatt-shaped roster, the org overlay and a few
// audience overlays, two plugins (one adds a space) and some history. Never shipped (dev and tests import it).
import type { Overlay, PluginDetail, Role } from "../../types";
import type { DirectoryPerson, HistoryItem } from "../types";

export const DEPARTMENTS = ["Manufacturing & Supply Chain", "Deployment", "Engineering", "Software", "Operations", "Finance"];

type Seed = [name: string, email: string, dept: string, title: string, team: string | null];
const SEED: Seed[] = [
  ["Felipe Arce", "farce@exowatt.com", "Software", "Head of Software", "Platform"],
  ["Collin Rijock", "crijock@exowatt.com", "Software", "Staff Engineer", "Platform"],
  ["Tim Child", "tchild@exowatt.com", "Engineering", "Systems Engineer", "Controls"],
  ["Ada Moreno", "amoreno@exowatt.com", "Manufacturing & Supply Chain", "Production Lead", "Line 1"],
  ["Ben Okafor", "bokafor@exowatt.com", "Manufacturing & Supply Chain", "Buyer", "Procurement"],
  ["Cara Lindqvist", "clindqvist@exowatt.com", "Manufacturing & Supply Chain", "Quality Engineer", "Quality"],
  ["Dev Patel", "dpatel@exowatt.com", "Deployment", "Field Engineer", "Commissioning"],
  ["Elena Ruiz", "eruiz@exowatt.com", "Deployment", "Site Manager", "Sites"],
  ["Farid Haddad", "fhaddad@exowatt.com", "Engineering", "Thermal Engineer", "Thermal"],
  ["Grace Kim", "gkim@exowatt.com", "Operations", "Operations Analyst", "Fleet"],
  ["Hugo Martin", "hmartin@exowatt.com", "Finance", "Controller", null],
  ["Iris Novak", "inovak@exowatt.com", "Software", "Frontend Engineer", "Apps"],
  ["Jon Weber", "jweber@exowatt.com", "Manufacturing & Supply Chain", "Technician", "Line 2"],
  ["Kai Tanaka", "ktanaka@exowatt.com", "Operations", "Reliability Engineer", "Fleet"],
];

const SUPER = new Set(["farce@exowatt.com", "crijock@exowatt.com", "tchild@exowatt.com"]);
const ROLES: Record<string, Role[]> = { "bokafor@exowatt.com": ["author"], "inovak@exowatt.com": ["author"], "gkim@exowatt.com": ["admin", "author"] };
const uuid = (n: number) => `0190c0de-0000-7000-8000-${String(n).padStart(12, "0")}`;

export function samplePeople(): DirectoryPerson[] {
  const people = SEED.map(([name, email, department, title, team], i): DirectoryPerson => {
    const roles = ROLES[email] ?? [];
    const sup = SUPER.has(email);
    return { id: uuid(i + 1), email, name, department, title, team, active: true, roles: [...roles], super_admin: sup, admin: sup || roles.includes("admin") };
  });
  people.push({ id: uuid(99), email: "lgrant@exowatt.com", name: "Lena Grant", department: "Deployment", title: "Field Technician", team: "Sites", active: false, roles: [], super_admin: false, admin: false });
  return people.sort((a, b) => a.name.localeCompare(b.name));
}

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 9, 31, 14, 40) - minutesAgo * 60_000).toISOString();

export function overlay(slug: string, name: string, extra: Partial<Overlay> = {}): Overlay {
  return {
    id: uuid(500 + slug.length * 7 + name.length), slug, name, scope: "audience", person_id: null,
    audience: { everyone: false, people: [], departments: [] }, priority: 100, enabled: true, locked: true, ops: [],
    revision: 1, owner_person_id: uuid(1), created_at: at(9000), updated_at: at(60), updated_by: uuid(1), revisions: 1, ...extra,
  } as Overlay;
}

const exotree: PluginDetail = {
  id: "exowatt.exotree", name: "ExoTree", description: "The engineering tree and its releases", icon: "network", status: "installed",
  installed_version: "0.9.2", current_version: "0.9.2", owner: "tchild@exowatt.com", apis: [], enabled: true, install_mode: "auto", installs: 5,
  audience: { everyone: false, people: ["farce@exowatt.com"], departments: ["Engineering", "Software"] },
  contributes: {
    spaces: [{ id: "exotree", name: "ExoTree", purpose: "The engineering tree", icon: "network", color: "purple", home: "tree", after: "rnd" }],
    pages: [{ id: "tree", title: "Tree", icon: "network", component: "Tree" }, { id: "releases", title: "Releases", icon: "tag", component: "Releases" }],
    nav: [{ space: "exotree", page: "tree", label: "Tree" }, { space: "exotree", page: "releases", label: "Releases" }],
  },
} as PluginDetail;

const requests: PluginDetail = {
  id: "exowatt.purchase-requests", name: "Purchase requests", description: "Ask for parts; buyers approve", icon: "shopping-cart",
  status: "available", installed_version: null, current_version: "1.3.0", owner: "bokafor@exowatt.com", apis: ["purchase-requests"],
  enabled: true, install_mode: "prompt", installs: 9, audience: { everyone: true, people: [], departments: [] },
  contributes: { pages: [{ id: "requests", title: "Requests", icon: "shopping-cart", component: "Requests" }], nav: [{ space: "procurement", page: "requests", label: "Requests" }] },
} as PluginDetail;

export const samplePlugins = (): PluginDetail[] => [exotree, requests].map((p) => structuredClone(p));

export function sampleHistory(ids: { org: string; dept: string; collin: string }): HistoryItem[] {
  const felipe = { email: "farce@exowatt.com", name: "Felipe Arce" };
  const collin = { email: "crijock@exowatt.com", name: "Collin Rijock" };
  const rows: [number, string, string, string, string, typeof felipe | null][] = [
    [12, "platform.layout.updated", "platform_layout_overlay", ids.dept, "Showed Orb for Manufacturing & Supply Chain", felipe],
    [55, "platform.layout.updated", "platform_layout_overlay", ids.org, "Hid Orb and Simulations for everyone", felipe],
    [140, "platform.grant.created", "platform_grant", uuid(5), "Made Ben Okafor an author", collin],
    [380, "platform.plugin.flighted", "platform_plugin", "exowatt.exotree", "ExoTree now reaches Engineering and Software", collin],
    [1500, "platform.layout.created", "platform_layout_overlay", ids.collin, "Hid Timeline for Collin Rijock", felipe],
    [2900, "platform.api.published", "platform_config_api", "tour-notes", "Published the Tour notes config API (v4)", null],
  ];
  return rows.map(([m, action, entity_type, entity_id, summary, actor], i) => ({ seq: 900 - i, at: at(m), action, entity_type, entity_id, summary, actor }));
}

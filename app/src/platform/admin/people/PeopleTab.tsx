// People: the Bingo roster with each person's platform role, Author and Admin grants, and "Sync from Bingo now".
// Super admins come from the server's environment, so their Admin box is fixed.
import { useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { Callout, Empty, Person, Problem, Segmented, When } from "../../../ui/human";
import type { Role } from "../../types";
import * as api from "../api";
import type { AdminData, Loaded } from "../data";
import type { Directory, DirectoryPerson } from "../types";

type RoleFilter = "all" | "admins" | "authors";

const has = (p: DirectoryPerson, r: Role) => p.roles.includes(r);

function roleWord(p: DirectoryPerson): string | null {
  if (p.super_admin) return "Super admin";
  if (p.admin || has(p, "admin")) return "Admin";
  return has(p, "author") ? "Author" : null;
}

function keep(p: DirectoryPerson, f: { q: string; dept: string; role: RoleFilter; left: boolean }): boolean {
  if (!f.left && !p.active) return false;
  if (f.dept && p.department !== f.dept) return false;
  if (f.role === "admins" && !(p.super_admin || p.admin || has(p, "admin"))) return false;
  if (f.role === "authors" && !has(p, "author")) return false;
  const t = f.q.trim().toLowerCase();
  return !t || [p.name, p.email, p.department, p.title, p.team].some((v) => !!v && v.toLowerCase().includes(t));
}

function withRole(dir: Directory | null, email: string, role: Role, on: boolean): Directory | null {
  if (!dir) return dir;
  const people = dir.people.map((p) => {
    if (p.email !== email) return p;
    const roles = on ? [...new Set([...p.roles, role])] : p.roles.filter((r) => r !== role);
    return { ...p, roles, admin: p.super_admin || roles.includes("admin") };
  });
  return { ...dir, people };
}

function SyncLine({ directory }: { directory: Loaded<Directory> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const b = directory.value?.bingo;
  const sync = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const r = await api.syncDirectory();
      setNote(r.changed ? `${r.changed} of ${r.fetched} people changed` : `All ${r.fetched} people already up to date`);
      directory.set((d) => (d ? { ...d, bingo: r.bingo } : d));
    } catch (e) {
      setError(syncFailure(e));
    }
    directory.reload();
    setBusy(false);
  };
  const failed = !!b?.error;
  return (
    <div className="adm-sync">
      <p className="adm-sync-line" role="status">
        {b?.last_run_at ? <>{failed ? "Bingo sync failed" : "Synced from Bingo"} <When ts={b.last_run_at} /></> : "Not synced from Bingo since the server started"}
        {note && <span className="adm-sync-note"> · {note}</span>}
      </p>
      <button type="button" className="btn" onClick={sync} disabled={busy} aria-busy={busy || undefined}>
        <RefreshCw aria-hidden className={busy ? "adm-spin" : undefined} />
        {busy ? "Syncing…" : "Sync from Bingo now"}
      </button>
      {(error || failed) && <Callout tone="bad" title="The Bingo sync failed">{error ?? b?.error}</Callout>}
    </div>
  );
}

/** The server's own words for a failed sync: its hint says whether Bingo is down or not configured. */
function syncFailure(e: unknown): string {
  const x = e as { message?: unknown; hint?: unknown } | null;
  const raw = typeof x?.message === "string" && x.message.trim() ? x.message.trim() : "Bingo did not answer";
  const msg = `${raw[0].toUpperCase()}${raw.slice(1).replace(/[.\s]+$/, "")}.`;
  const hint = typeof x?.hint === "string" && x.hint.trim() ? ` ${x.hint.trim().replace(/[.\s]*$/, ".")}` : "";
  return `${msg}${hint} Nothing was changed.`;
}

function GrantBox({ p, role, onChange, busy }: { p: DirectoryPerson; role: Role; onChange(on: boolean): void; busy: boolean }) {
  const fixed = role === "admin" && p.super_admin;
  const on = fixed || has(p, role);
  const what = role === "admin" ? "Admin" : "Author";
  const label = fixed ? `${p.name} is a super admin` : `${what}: ${p.name}`;
  return (
    <input type="checkbox" className="adm-check" checked={on} disabled={fixed || busy || !p.active} aria-label={label} title={fixed ? "Super admins are set on the server" : undefined} onChange={(e) => onChange(e.target.checked)} />
  );
}

function PersonRow({ p, onGrant, busy }: { p: DirectoryPerson; onGrant(role: Role, on: boolean): void; busy: boolean }) {
  const role = roleWord(p);
  return (
    <tr data-inactive={!p.active || undefined}>
      <td><Person name={p.name || p.email} title={p.title} compact={false} /></td>
      <td className="adm-mono">{p.email}</td>
      <td>{p.department ?? <span className="muted">—</span>}</td>
      <td>{p.team ?? <span className="muted">—</span>}</td>
      <td>
        {role && <span className={`adm-role ${role === "Super admin" ? "super" : role.toLowerCase()}`}>{role}</span>}
        {!p.active && <span className="adm-role left">Left</span>}
      </td>
      <td className="adm-c"><GrantBox p={p} role="author" busy={busy} onChange={(on) => onGrant("author", on)} /></td>
      <td className="adm-c"><GrantBox p={p} role="admin" busy={busy} onChange={(on) => onGrant("admin", on)} /></td>
    </tr>
  );
}

export function PeopleTab({ data }: { data: AdminData }) {
  const dir = data.directory;
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  const [left, setLeft] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const people = useMemo(() => (dir.value?.people ?? []).filter((p) => keep(p, { q, dept, role, left })), [dir.value, q, dept, role, left]);

  const onGrant = async (p: DirectoryPerson, r: Role, on: boolean) => {
    setBusy(p.email);
    setError(null);
    dir.set((d) => withRole(d, p.email, r, on));
    try {
      await (on ? api.grant(p.email, r) : api.revoke(p.email, r));
    } catch (e) {
      dir.set((d) => withRole(d, p.email, r, !on));
      setError(e);
    }
    setBusy(null);
  };

  return (
    <div className="adm-people">
      <SyncLine directory={dir} />
      <div className="adm-filters">
        <label className="adm-search">
          <Search size={14} aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find by name, email, title or team" aria-label="Find people" />
        </label>
        <select className="field" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">
          <option value="">All departments</option>
          {(dir.value?.departments ?? []).map((d) => (
            <option key={d.name} value={d.name}>{d.name} ({d.people})</option>
          ))}
        </select>
        <Segmented<RoleFilter> label="Role" size="sm" value={role} onChange={setRole} options={[{ value: "all", label: "Everyone" }, { value: "admins", label: "Admins" }, { value: "authors", label: "Authors" }]} />
        <label className="adm-toggle">
          <input type="checkbox" checked={left} onChange={(e) => setLeft(e.target.checked)} />
          People who've left
        </label>
      </div>
      {error !== null && <Problem error={error} writing what="that role" />}
      {dir.error && <Problem error={dir.error} what="the people list" onRetry={dir.reload} />}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <caption className="sr-only">People and their Omega Star roles</caption>
          <thead>
            <tr>
              <th scope="col">Name</th><th scope="col">Email</th><th scope="col">Department</th><th scope="col">Team</th><th scope="col">Role</th>
              <th scope="col" className="adm-c" title="Can publish config APIs, pages and plugins">Author</th>
              <th scope="col" className="adm-c" title="Can change the layout for everyone and manage authors">Admin</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <PersonRow key={p.email} p={p} busy={busy === p.email} onGrant={(r, on) => onGrant(p, r, on)} />
            ))}
          </tbody>
        </table>
        {!dir.loading && people.length === 0 && <Empty compact title="Nobody matches">Try another department or clear the search.</Empty>}
      </div>
      <p className="muted adm-count-line">{people.length} of {dir.value?.people.length ?? 0} people</p>
    </div>
  );
}

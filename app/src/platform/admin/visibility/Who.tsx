// "Who": Everyone, a department (with head counts), or a person (search by name, email, department or title).
// People and departments that already have their own rules come first and carry a count.
import { useMemo, useState } from "react";
import { Building2, Globe2, Search, UserRound } from "lucide-react";
import type { AdminAudience, Directory, DirectoryPerson } from "../types";
import type { Who } from "./model";

const rules = (entries: readonly AdminAudience[], kind: string, key: string) =>
  entries.find((e) => e.kind === kind && e.key.toLowerCase() === key.toLowerCase())?.overlay.ops.length ?? 0;

export const whoKey = (w: Who): string => (w.kind === "everyone" ? "everyone" : w.kind === "department" ? `d:${w.name}` : `p:${w.person.email}`);

function matches(p: DirectoryPerson, q: string): boolean {
  const t = q.toLowerCase();
  return [p.name, p.email, p.department, p.title].some((v) => !!v && v.toLowerCase().includes(t));
}

interface ItemProps {
  on: boolean;
  icon: typeof Globe2;
  label: string;
  sub?: string | null;
  count?: number;
  rules?: number;
  onPick(): void;
}

function Item({ on, icon: I, label, sub, count, rules: n = 0, onPick }: ItemProps) {
  return (
    <button type="button" className={`adm-who-item${on ? " on" : ""}`} aria-pressed={on} onClick={onPick}>
      <I size={15} aria-hidden className="adm-who-icon" />
      <span className="adm-who-text">
        <span className="adm-who-name">{label}</span>
        {sub && <span className="adm-who-sub">{sub}</span>}
      </span>
      {n > 0 && <span className="adm-rules" title={`${n} visibility ${n === 1 ? "rule" : "rules"}`}>{n}</span>}
      {count !== undefined && <span className="adm-count" aria-label={`${count} people`}>{count}</span>}
    </button>
  );
}

const personSub = (p: DirectoryPerson) => [p.department, p.title].filter(Boolean).join(" · ") || p.email;

export function WhoPicker({ who, onPick, directory, entries }: { who: Who; onPick(w: Who): void; directory: Directory | null; entries: readonly AdminAudience[] }) {
  const [q, setQ] = useState("");
  const people = useMemo(() => (directory?.people ?? []).filter((p) => p.active), [directory]);
  const found = useMemo(() => (q.trim() ? people.filter((p) => matches(p, q.trim())).slice(0, 8) : []), [people, q]);
  const withRules = useMemo(() => people.filter((p) => rules(entries, "person", p.email) > 0), [people, entries]);
  const key = whoKey(who);
  const pickPerson = (p: DirectoryPerson) => onPick({ kind: "person", person: p });
  const list = q.trim() ? found : withRules;

  return (
    <nav className="adm-who" aria-label="Who to configure">
      <Item on={key === "everyone"} icon={Globe2} label="Everyone at Exowatt" count={people.length} rules={rules(entries, "everyone", "org")} onPick={() => onPick({ kind: "everyone" })} />
      <div className="adm-who-label" id="adm-who-depts">Departments</div>
      <div role="group" aria-labelledby="adm-who-depts" className="adm-who-group">
        {(directory?.departments ?? []).map((d) => (
          <Item key={d.name} on={key === `d:${d.name}`} icon={Building2} label={d.name} count={d.people} rules={rules(entries, "department", d.name)} onPick={() => onPick({ kind: "department", name: d.name })} />
        ))}
      </div>
      <div className="adm-who-label" id="adm-who-people">People</div>
      <label className="adm-search">
        <Search size={14} aria-hidden />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person" aria-label="Find a person" />
      </label>
      <div role="group" aria-labelledby="adm-who-people" className="adm-who-group">
        {!q.trim() && withRules.length > 0 && <div className="adm-who-hint">With their own rules</div>}
        {list.map((p) => (
          <Item key={p.email} on={key === `p:${p.email}`} icon={UserRound} label={p.name} sub={personSub(p)} rules={rules(entries, "person", p.email)} onPick={() => pickPerson(p)} />
        ))}
        {q.trim() && found.length === 0 && <div className="adm-who-hint">Nobody matches “{q.trim()}”</div>}
      </div>
    </nav>
  );
}

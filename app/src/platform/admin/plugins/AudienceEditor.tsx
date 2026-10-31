// Who a plugin reaches: everyone, or the departments and people picked here (the same directory as Visibility).
import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Segmented } from "../../../ui/human";
import type { Audience } from "../../types";
import type { Directory } from "../types";

type Reach = "everyone" | "some";

const toggled = (list: readonly string[], v: string, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));

export function audienceText(a: Audience | undefined, dir: Directory | null): string {
  if (!a || a.everyone) return "Everyone";
  const names = a.people.map((e) => dir?.people.find((p) => p.email.toLowerCase() === e.toLowerCase())?.name || e);
  const parts = [...a.departments, ...names];
  if (parts.length === 0) return "Nobody yet";
  return parts.length <= 3 ? parts.join(", ") : `${parts.slice(0, 2).join(", ")} and ${parts.length - 2} more`;
}

function PeoplePicker({ value, onChange, dir }: { value: string[]; onChange(v: string[]): void; dir: Directory | null }) {
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    return (dir?.people ?? []).filter((p) => p.active && !value.includes(p.email) && (p.name.toLowerCase().includes(t) || p.email.includes(t))).slice(0, 6);
  }, [q, dir, value]);
  const nameOf = (e: string) => dir?.people.find((p) => p.email.toLowerCase() === e.toLowerCase())?.name || e;
  return (
    <div className="adm-people-pick">
      <div className="adm-chips" aria-label="People">
        {value.map((e) => (
          <span key={e} className="adm-chip">
            {nameOf(e)}
            <button type="button" aria-label={`Remove ${nameOf(e)}`} onClick={() => onChange(value.filter((x) => x !== e))}><X size={12} aria-hidden /></button>
          </span>
        ))}
      </div>
      <label className="adm-search">
        <Search size={14} aria-hidden />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add a person" aria-label="Add a person" />
      </label>
      {found.length > 0 && (
        <ul className="adm-found">
          {found.map((p) => (
            <li key={p.email}>
              <button type="button" onClick={() => (onChange([...value, p.email]), setQ(""))}>
                {p.name || p.email} <span className="muted">{p.department ?? p.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AudienceEditor({ value, onChange, dir }: { value: Audience; onChange(a: Audience): void; dir: Directory | null }) {
  const reach: Reach = value.everyone ? "everyone" : "some";
  return (
    <div className="adm-aud">
      <Segmented<Reach> label="Who gets it" size="sm" value={reach} onChange={(r) => onChange({ ...value, everyone: r === "everyone" })} options={[{ value: "everyone", label: "Everyone" }, { value: "some", label: "Chosen departments and people" }]} />
      {reach === "some" && (
        <div className="adm-aud-some">
          <fieldset className="adm-depts">
            <legend>Departments</legend>
            {(dir?.departments ?? []).map((d) => (
              <label key={d.name} className="adm-toggle">
                <input type="checkbox" checked={value.departments.includes(d.name)} onChange={(e) => onChange({ ...value, departments: toggled(value.departments, d.name, e.target.checked) })} />
                {d.name} <span className="muted">{d.people}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="adm-depts">
            <legend>People</legend>
            <PeoplePicker value={value.people} onChange={(people) => onChange({ ...value, people })} dir={dir} />
          </fieldset>
        </div>
      )}
    </div>
  );
}

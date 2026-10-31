// The whole layout as one audience sees it: spaces → pages → sections and tabs, each row with its eye toggle and a
// badge for where its state comes from. Rows inside a hidden space or page are dimmed (they're off with it).
import { useState } from "react";
import { ChevronRight, Eye, EyeOff, Lock } from "lucide-react";
import { Icon, hasIcon } from "../../../shell/Icon";
import type { Badge } from "./badges";
import { deciding, type Row } from "./model";

const KIND_WORD: Record<string, string> = { space: "Space", nav: "Page", section: "Section", tab: "Tab", column: "Column", field: "Field" };
const kindWord = (k: string) => KIND_WORD[k] ?? k.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export interface TreeProps {
  rows: readonly Row[];
  hidden: ReadonlyMap<string, boolean>;
  badge(row: Row): Badge | null;
  /** "for Manufacturing & Supply Chain": ends each eye button's label. */
  audience: string;
  pluginName(id: string): string;
  busy: ReadonlySet<string>;
  /** Why every eye is off for now (the rules are still loading or failed to), or null. */
  paused: string | null;
  onToggle(row: Row, hide: boolean): void;
  /** A filter is on: every row opens. */
  expandAll: boolean;
}

function BadgeView({ b }: { b: Badge }) {
  return (
    <span className={`adm-badge ${b.tone}`} title={b.locked ? `${b.title}. People can't show it again themselves.` : b.title}>
      {b.locked && <Lock size={11} aria-label="Locked" />}
      {b.text}
    </span>
  );
}

function EyeButton({ row, off, audience, busy, disabled, onToggle }: { row: Row; off: boolean; audience: string; busy: boolean; disabled: string | null; onToggle(): void }) {
  const label = `${off ? "Show" : "Hide"} ${row.label} ${audience}`;
  return (
    <button type="button" className={`adm-eye${off ? " off" : ""}`} aria-label={label} title={disabled ?? label} aria-busy={busy || undefined} disabled={busy || !!disabled} onClick={onToggle}>
      {off ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
    </button>
  );
}

function RowLine({ row, depth, open, onOpen, inherited, p }: { row: Row; depth: number; open: boolean; onOpen(): void; inherited: boolean; p: TreeProps }) {
  const d = deciding(row, p.hidden);
  const b = p.badge(row);
  const own = b?.tone === "own";
  const kids = row.children.length > 0;
  return (
    <div className="adm-line" style={{ ["--depth" as string]: depth }} data-hidden={d.hidden || undefined} data-inherited={inherited || undefined}>
      {kids ? (
        <button type="button" className="adm-disclose" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${row.label}`} onClick={onOpen}>
          <ChevronRight size={14} aria-hidden />
        </button>
      ) : (
        <span className="adm-disclose-pad" aria-hidden />
      )}
      {row.icon && hasIcon(row.icon) ? <Icon name={row.icon} size={15} className="adm-line-icon" /> : <span className="adm-line-icon" aria-hidden />}
      <span className="adm-line-label">{row.label}</span>
      <span className="adm-kind">{kindWord(row.kind)}</span>
      {row.plugin && <span className="adm-plugin-tag" title="Added by a plugin">{p.pluginName(row.plugin)} plugin</span>}
      <span className="adm-line-spacer" />
      {inherited && <span className="adm-inherited">Off with its {depth > 1 ? "page" : "space"}</span>}
      {b && <BadgeView b={b} />}
      {row.kind !== "global" && (
        <EyeButton row={row} off={d.hidden} audience={p.audience} busy={p.busy.has(row.address)} disabled={p.paused ?? (own ? `${b?.text}: only they can change it back` : null)} onToggle={() => p.onToggle(row, !d.hidden)} />
      )}
    </div>
  );
}

function TreeRow({ row, depth, inherited, p }: { row: Row; depth: number; inherited: boolean; p: TreeProps }) {
  const [open, setOpen] = useState(depth === 0);
  const shown = (open || p.expandAll) && row.children.length > 0;
  const off = inherited || deciding(row, p.hidden).hidden;
  return (
    <li className="adm-node" data-kind={row.kind}>
      <RowLine row={row} depth={depth} open={open || p.expandAll} onOpen={() => setOpen((o) => !o)} inherited={inherited} p={p} />
      {shown && (
        <ul role="group" aria-label={`${row.label} contents`}>
          {row.children.map((c) => (
            <TreeRow key={c.address} row={c} depth={depth + 1} inherited={off && row.kind !== "global"} p={p} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function Tree(p: TreeProps) {
  return (
    <ul className="adm-tree" aria-label="Layout">
      {p.rows.map((r) => (
        <TreeRow key={r.address} row={r} depth={0} inherited={false} p={p} />
      ))}
    </ul>
  );
}

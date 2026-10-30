// Picks one record by typing: an ARIA combobox (↑/↓ choose, Enter picks, Escape closes) over a host-backed
// source through the SDK: a config collection, Omegastar's text search, or the read-only core mirror.
import { apiClient, coreRequest, useTable, type Page } from "@exowatt/omegastar-sdk";
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Glyph, IconButton } from "./Button";
import { FieldShell } from "./Field";
import { cx } from "./util";

export type RecordSource =
  | { kind: "collection"; api: string; collection: string; titleField?: string }
  /** Omegastar's `/search` over these comma-separated kinds (part, serial, lot, location, tool, site…). */
  | { kind: "search"; kinds: string }
  /** A mirrored table (`people`, `vendors`, `parts`…), filtered on this device. */
  | { kind: "mirror"; table: string; titleField?: string; codeField?: string };

export interface RecordOption {
  id: string;
  title: string;
  code?: string;
}

export interface RecordPickerProps {
  label: ReactNode;
  value: string | null;
  onChange(id: string | null, option?: RecordOption): void;
  source: RecordSource;
  /** The chosen record's words when the caller already knows them. */
  valueLabel?: string;
  required?: boolean;
  disabled?: boolean;
  error?: ReactNode;
  hint?: ReactNode;
  placeholder?: string;
  hideLabel?: boolean;
  className?: string;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? undefined : String(v));
const LIMIT = 20;

export function optionOf(row: Row, titleField?: string, codeField?: string): RecordOption {
  const id = String(row.id);
  const title = str(titleField && row[titleField]) ?? str(row.name) ?? str(row.title) ?? str(row.code) ?? id;
  const code = str(codeField && row[codeField]) ?? str(row.code) ?? str(row.part_number) ?? str(row.email);
  return { id, title, code: code === title ? undefined : code };
}

interface Found {
  options: RecordOption[];
  loading: boolean;
  error: string | null;
  /** The current value's option when the source knows it. */
  selected: RecordOption | null;
}

function fetchOptions(source: RecordSource, q: string): Promise<RecordOption[]> {
  if (source.kind === "collection") {
    const query = { limit: LIMIT, ...(q ? { q } : {}) };
    return apiClient(source.api).list(source.collection, query).then((p) => p.items.map((r) => optionOf(r, source.titleField)));
  }
  if (!q.trim()) return Promise.resolve([]);
  const qs = new URLSearchParams({ q, kinds: source.kind === "search" ? source.kinds : "", limit: String(LIMIT) });
  return coreRequest<Page<Row>>("GET", `/search?${qs}`).then((p) => p.items.map((r) => optionOf(r)));
}

function useRemote(source: RecordSource, q: string | null, value: string | null): Found {
  const [state, setState] = useState<Omit<Found, "selected">>({ options: [], loading: false, error: null });
  const [selected, setSelected] = useState<RecordOption | null>(null);
  const key = JSON.stringify(source);
  useEffect(() => {
    if (q === null) return;
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    const t = setTimeout(() => {
      fetchOptions(source, q).then(
        (options) => live && setState({ options, loading: false, error: null }),
        (e: { message?: string }) => live && setState({ options: [], loading: false, error: e?.message ?? "Couldn't search" }),
      );
    }, 200);
    return () => void ((live = false), clearTimeout(t));
  }, [key, q]);
  useEffect(() => {
    if (!value || source.kind !== "collection") return setSelected(null);
    let live = true;
    apiClient(source.api).get(source.collection, value).then((r) => live && setSelected(optionOf(r, source.titleField)), () => undefined);
    return () => void (live = false);
  }, [key, value]);
  return { ...state, selected };
}

function useMirror(source: Extract<RecordSource, { kind: "mirror" }>, q: string | null, value: string | null): Found {
  const rows = useTable<Row>(source.table);
  return useMemo(() => {
    const all = rows.map((r) => optionOf(r, source.titleField, source.codeField));
    const needle = (q ?? "").trim().toLowerCase();
    const options = all.filter((o) => !needle || `${o.title} ${o.code ?? ""}`.toLowerCase().includes(needle)).slice(0, LIMIT);
    return { options, loading: false, error: null, selected: all.find((o) => o.id === value) ?? null };
  }, [rows, q, value, source.titleField, source.codeField]);
}

/** One record, chosen by typing. Hooks differ per source, so each kind is its own component. */
export function RecordPicker(props: RecordPickerProps) {
  return props.source.kind === "mirror" ? <MirrorPicker {...props} source={props.source} /> : <RemotePicker {...props} />;
}

function MirrorPicker(p: RecordPickerProps & { source: Extract<RecordSource, { kind: "mirror" }> }) {
  const [q, setQ] = useState<string | null>(null);
  return <Combobox {...p} q={q} setQ={setQ} found={useMirror(p.source, q, p.value)} />;
}

function RemotePicker(p: RecordPickerProps) {
  const [q, setQ] = useState<string | null>(null);
  return <Combobox {...p} q={q} setQ={setQ} found={useRemote(p.source, q, p.value)} />;
}

function ListBox({ id, found, active, pick }: { id: string; found: Found; active: number; pick(o: RecordOption): void }) {
  const note = found.error ?? (found.loading ? "Searching…" : found.options.length ? null : "No matches");
  return (
    <ul id={id} role="listbox" className="osui-listbox">
      {found.options.map((o, i) => (
        <li key={o.id} id={`${id}-${i}`} role="option" aria-selected={i === active} className={cx("osui-option", i === active && "is-active")} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
          <span>{o.title}</span>
          {o.code && <span className="osui-option-code">{o.code}</span>}
        </li>
      ))}
      {note && <li className="osui-option-note" role="presentation">{note}</li>}
    </ul>
  );
}

/** `q` is the typed text while the list is open, null while it is closed (so nothing is fetched). */
function Combobox(p: RecordPickerProps & { q: string | null; setQ(q: string | null): void; found: Found }) {
  const listId = `${useId()}-list`;
  const open = p.q !== null;
  const setOpen = (on: boolean) => p.setQ(on ? (p.q ?? "") : null);
  const [active, setActive] = useState(-1);
  const [chosen, setChosen] = useState<RecordOption | null>(null);
  const shown = p.valueLabel ?? (chosen?.id === p.value ? chosen?.title : undefined) ?? p.found.selected?.title ?? p.value ?? "";
  const pick = (o: RecordOption) => {
    setChosen(o);
    setOpen(false);
    p.onChange(o.id, o);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = p.found.options.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (n ? (a + (e.key === "ArrowDown" ? 1 : n - 1)) % n : -1));
    } else if (e.key === "Enter" && open && active >= 0 && p.found.options[active]) {
      e.preventDefault();
      pick(p.found.options[active]);
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      setOpen(false);
    }
  };
  return (
    <FieldShell label={p.label} hint={p.hint} error={p.error} required={p.required} hideLabel={p.hideLabel} className={cx("osui-picker", p.className)}>
      {(ids) => (
        <div className="osui-picker-box">
          <input
            id={ids.id}
            className="osui-input"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
            aria-describedby={ids.describedBy}
            aria-invalid={ids.invalid || undefined}
            aria-required={p.required || undefined}
            disabled={p.disabled}
            placeholder={p.placeholder ?? "Type to search…"}
            value={open ? (p.q ?? "") : shown}
            onChange={(e) => (p.setQ(e.target.value), setActive(-1))}
            onKeyDown={onKey}
            onBlur={() => setOpen(false)}
          />
          {p.value && !p.disabled && <IconButton size="sm" label="Clear" icon={<Glyph name="close" />} onClick={() => (setChosen(null), p.onChange(null))} />}
          {open && <ListBox id={listId} found={p.found} active={active} pick={pick} />}
        </div>
      )}
    </FieldShell>
  );
}

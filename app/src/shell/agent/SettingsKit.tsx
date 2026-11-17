// Small controls the Intelligence, Agents and Jev settings sections share. They use the
// settings dialog's own markup (.row, .field, .btn, pre) and commit on Save, blur or Return.

import { useEffect, useId, useState, type ReactNode } from "react";
import { Check, Copy, TriangleAlert } from "lucide-react";
import type { SecretName } from "../../omega/settings";
import { agentApi } from "./api";
import { copyText } from "../share/copy";
import "./agent.css";

/** A write-only key field: never shows the key; "Saved · replace" and Clear once one is stored. */
export function SecretField({ label, name, saved, placeholder = "Paste a key" }: { label: string; name: SecretName; saved: boolean; placeholder?: string }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const save = async (v: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await agentApi.setSecret(name, v);
      setValue("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="row">
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          className="field"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={saved ? "Saved · replace" : placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && value.trim() && save(value.trim())}
        />
        <button type="button" className="btn" disabled={busy || !value.trim()} onClick={() => save(value.trim())}>
          Save
        </button>
        {saved && (
          <button type="button" className="btn ghost" disabled={busy} aria-label={`Clear ${label}`} onClick={() => save(null)}>
            Clear
          </button>
        )}
      </div>
      {error && <Callout>{error}</Callout>}
    </>
  );
}

/** A text field that commits on blur or Return. */
export function TextField({ label, value, onCommit, placeholder, mono }: { label: string; value: string; onCommit(v: string): void; placeholder?: string; mono?: boolean }) {
  const [v, setV] = useState(value);
  const id = useId();
  useEffect(() => setV(value), [value]);
  const commit = () => v.trim() !== value && onCommit(v.trim());
  return (
    <div className="row">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className={`field ${mono ? "mono" : ""}`}
        spellCheck={false}
        value={v}
        placeholder={placeholder}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
    </div>
  );
}

/** A whole number in [min, max], clamped on commit. */
export function NumberField({ label, value, min, max, onCommit, hint, disabled }: { label: string; value: number; min: number; max: number; onCommit(v: number): void; hint?: string; disabled?: boolean }) {
  const [v, setV] = useState(String(value));
  const id = useId();
  useEffect(() => setV(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return setV(String(value));
    const c = Math.min(max, Math.max(min, n));
    setV(String(c));
    if (c !== value) onCommit(c);
  };
  return (
    <div className="row">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="field num-field"
        type="number"
        min={min}
        max={max}
        step={1}
        value={v}
        disabled={disabled}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
      {hint && <span className="muted">{hint}</span>}
    </div>
  );
}

/** An on/off setting: the same switch as Settings' other sections (Passwords, Updates), its words on the left. */
export function Toggle({ label, checked, onChange, disabled, hint }: { label: string; checked: boolean; onChange(v: boolean): void; disabled?: boolean; hint?: ReactNode }) {
  return (
    <div className="row ag-toggle">
      <label className="ag-toggle-label">
        <span>
          {label}
          {hint && <span className="ag-toggle-hint">{hint}</span>}
        </span>
        <span className="set-switch">
          <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
          <span aria-hidden />
        </span>
      </label>
    </div>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; title: string }[]; onChange(v: T): void }) {
  return (
    <div className="row">
      <label>{label}</label>
      <div className="ag-seg" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => o.id !== value && onChange(o.id)}>
            {o.title}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Callout({ children }: { children: ReactNode }) {
  return (
    <div className="ag-callout ag-set-callout" role="alert">
      <TriangleAlert size={13} aria-hidden />
      <span>{children}</span>
    </div>
  );
}

/** Copy to the clipboard, with a moment of "Copied". */
export function useCopy(): [boolean, (text: string) => void] {
  const [done, setDone] = useState(false);
  const copy = (text: string) =>
    void copyText(text).then((ok) => {
      if (!ok) return;
      setDone(true);
      setTimeout(() => setDone(false), 1200);
    });
  return [done, copy];
}

/** A line of text in a pre with a copy button (as in the settings dialog). */
export function CopyBox({ text }: { text: string }) {
  const [done, copy] = useCopy();
  return (
    <div style={{ position: "relative" }}>
      <pre style={{ paddingRight: 40 }}>{text}</pre>
      <button type="button" className="btn icon ghost" style={{ position: "absolute", top: 4, right: 4 }} aria-label="Copy" title="Copy" onClick={() => copy(text)}>
        {done ? <Check /> : <Copy />}
      </button>
    </div>
  );
}

// Copper's settings rows: a titled card of lines, each a title, a line under it, and its control
// on the right. Used by Appearance, Updates and About.

import { useId, type ReactNode } from "react";

export function Card({ title, children, id }: { title?: string; children: ReactNode; id?: string }) {
  return (
    <section className="set-card-wrap" data-anchor={id} aria-label={title}>
      {title && <h4 className="set-card-title">{title}</h4>}
      <div className="set-card">{children}</div>
    </section>
  );
}

/** `hidden` leaves the line out (a setting this build doesn't have). */
export function Line({ title, sub, children, off, labelFor, hidden }: { title: ReactNode; sub?: ReactNode; children?: ReactNode; off?: boolean; labelFor?: string; hidden?: boolean }) {
  if (hidden) return null;
  return (
    <div className={`set-line${off ? " off" : ""}`}>
      <div className="set-text">
        {labelFor ? (
          <label className="set-title" htmlFor={labelFor}>
            {title}
          </label>
        ) : (
          <div className="set-title">{title}</div>
        )}
        {sub && <div className="set-sub">{sub}</div>}
      </div>
      {children && <div className="set-ctl">{children}</div>}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }) {
  return (
    <span className="set-switch">
      <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden />
    </span>
  );
}

export function Seg<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: [T, string][]; onChange(v: T): void; disabled?: boolean }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} disabled={disabled} className={v === value ? "on" : ""} onClick={() => v !== value && onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** A range with its value beside it. `onInput` previews while dragging; `onCommit` saves on release. */
export function Slider({
  label, value, min, max, step = 1, format, onInput, onCommit, disabled, id,
}: {
  label: string; value: number; min: number; max: number; step?: number; format?(v: number): string;
  onInput?(v: number): void; onCommit(v: number): void; disabled?: boolean; id?: string;
}) {
  const auto = useId();
  return (
    <>
      <input
        id={id ?? auto}
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => (onInput ?? onCommit)(Number(e.target.value))}
        onPointerUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => onCommit(Number((e.target as HTMLInputElement).value))}
      />
      <span className="val">{format ? format(value) : value}</span>
    </>
  );
}

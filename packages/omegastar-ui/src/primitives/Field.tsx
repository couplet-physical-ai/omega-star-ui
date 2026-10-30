// Labelled form controls. FieldShell wires a label, hint and error to any control (aria-describedby,
// aria-invalid, aria-required); Field picks the native element for text/number/date/select/textarea/checkbox.
import { useId, type ReactNode } from "react";
import { cx } from "./util";

export interface FieldIds {
  id: string;
  /** Space-separated ids of the hint and the error, for aria-describedby (undefined when neither shows). */
  describedBy: string | undefined;
  invalid: boolean;
}

export interface FieldShellProps {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  /** Hides the label visually (it still names the control). */
  hideLabel?: boolean;
  className?: string;
  id?: string;
  /** Checkboxes put the label after the control. */
  inline?: boolean;
  children(ids: FieldIds): ReactNode;
}

export function FieldShell({ label, hint, error, required, hideLabel, className, id: given, inline, children }: FieldShellProps) {
  const auto = useId();
  const id = given ?? `f${auto}`;
  const hintId = hint ? `${id}-hint` : null;
  const errorId = error ? `${id}-error` : null;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  const lab = (
    <label htmlFor={id} className={cx("osui-label", hideLabel && "osui-sr-only")}>
      {label}
      {required && <span className="osui-req" aria-hidden> *</span>}
    </label>
  );
  return (
    <div className={cx("osui-field", inline && "osui-field-inline", !!error && "is-invalid", className)}>
      {!inline && lab}
      {children({ id, describedBy, invalid: !!error })}
      {inline && lab}
      {hint && <p id={hintId!} className="osui-hint">{hint}</p>}
      {error && (
        <p id={errorId!} className="osui-error">
          {error}
        </p>
      )}
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

interface Common {
  label: ReactNode;
  name?: string;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  disabled?: boolean;
  hideLabel?: boolean;
  className?: string;
  id?: string;
}

export type TextKind = "text" | "number" | "date" | "datetime" | "email" | "url" | "textarea" | "select";

export type FieldProps =
  | (Common & { type: "checkbox"; value: boolean; onChange(v: boolean): void })
  | (Common & {
      type?: TextKind;
      value: string;
      onChange(v: string): void;
      placeholder?: string;
      /** select: its options (an empty "—" choice is added unless required). */
      options?: SelectOption[];
      min?: number;
      max?: number;
      step?: number | "any";
      maxLength?: number;
      rows?: number;
    });

const INPUT_TYPE: Record<string, string> = { datetime: "datetime-local" };

function aria(ids: FieldIds, required?: boolean) {
  return { id: ids.id, "aria-describedby": ids.describedBy, "aria-invalid": ids.invalid || undefined, "aria-required": required || undefined };
}

function TextControl(p: Extract<FieldProps, { value: string }>, ids: FieldIds) {
  const common = { ...aria(ids, p.required), name: p.name, disabled: p.disabled, className: "osui-input" };
  const set = (e: { target: { value: string } }) => p.onChange(e.target.value);
  if (p.type === "textarea") return <textarea {...common} value={p.value} onChange={set} rows={p.rows ?? 4} maxLength={p.maxLength} placeholder={p.placeholder} />;
  if (p.type === "select") {
    return (
      <select {...common} value={p.value} onChange={set}>
        {!p.required || p.value === "" ? <option value="">{p.placeholder ?? "—"}</option> : null}
        {(p.options ?? []).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  const type = INPUT_TYPE[p.type ?? "text"] ?? p.type ?? "text";
  return <input {...common} type={type} value={p.value} onChange={set} placeholder={p.placeholder} min={p.min} max={p.max} step={p.step} maxLength={p.maxLength} />;
}

/** One labelled native control; its error is announced with it (aria-describedby) and marks it invalid. */
export function Field(props: FieldProps) {
  const { label, hint, error, required, hideLabel, className, id } = props;
  const inline = props.type === "checkbox";
  return (
    <FieldShell label={label} hint={hint} error={error} required={required} hideLabel={hideLabel} className={className} id={id} inline={inline}>
      {(ids) =>
        props.type === "checkbox" ? (
          <input {...aria(ids, required)} type="checkbox" className="osui-check" name={props.name} disabled={props.disabled} checked={props.value} onChange={(e) => props.onChange(e.target.checked)} />
        ) : (
          TextControl(props, ids)
        )
      }
    </FieldShell>
  );
}

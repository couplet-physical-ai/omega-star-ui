// A native <form>: Enter submits, the browser's own validation bubbles are off (fields show their errors), the
// first invalid field gets focus after a failed submit, and a form-level error is announced.
import { useRef, type FormEvent, type ReactNode } from "react";
import { Button } from "./Button";
import { cx } from "./util";

export interface FormProps {
  /** Return `false` (or a Promise of it) when the values are invalid: focus moves to the first invalid field. */
  onSubmit(): void | boolean | Promise<void | boolean>;
  children: ReactNode;
  submitLabel?: ReactNode;
  pending?: boolean;
  onCancel?(): void;
  cancelLabel?: ReactNode;
  /** A failure not tied to one field ("Couldn't save · forbidden"). */
  error?: ReactNode;
  /** Names the form for assistive tech when no heading does. */
  label?: string;
  className?: string;
  /** Extra buttons left of Cancel / Submit. */
  actions?: ReactNode;
}

export function focusFirstInvalid(root: HTMLElement | null): void {
  root?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}

export function Form({ onSubmit, children, submitLabel = "Save", pending, onCancel, cancelLabel = "Cancel", error, label, className, actions }: FormProps) {
  const ref = useRef<HTMLFormElement>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    const ok = await onSubmit();
    if (ok === false) setTimeout(() => focusFirstInvalid(ref.current), 0);
  };
  return (
    <form ref={ref} className={cx("osui-form", className)} noValidate onSubmit={submit} aria-label={label} aria-busy={pending || undefined}>
      <div className="osui-form-body">{children}</div>
      {error && (
        <div className="osui-form-error" role="alert">
          {error}
        </div>
      )}
      <div className="osui-form-actions">
        {actions}
        {onCancel && (
          <Button onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </Button>
        )}
        <Button type="submit" variant="primary" pending={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

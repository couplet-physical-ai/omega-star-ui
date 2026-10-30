// Native buttons in Omega Star's look: Button (text, optional leading icon) and IconButton (icon only, always named).
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cx } from "./util";

export type ButtonVariant = "default" | "primary" | "ghost" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /** Shows a spinner, sets aria-busy and blocks clicks. */
  pending?: boolean;
  icon?: ReactNode;
  size?: "sm" | "md";
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "default", pending, icon, size = "md", className, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx("osui-btn", variant !== "default" && `osui-btn-${variant}`, size === "sm" && "osui-btn-sm", className)}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      {...rest}
    >
      {pending ? <span className="osui-spin" aria-hidden /> : icon && <span className="osui-btn-icon" aria-hidden>{icon}</span>}
      {children}
    </button>
  );
});

export interface IconButtonProps extends Omit<ButtonProps, "children" | "icon"> {
  /** The accessible name, also shown as the tooltip. */
  label: string;
  icon: ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ label, icon, className, variant = "ghost", ...rest }, ref) {
  return (
    <Button ref={ref} variant={variant} className={cx("osui-icon-btn", className)} aria-label={label} title={rest.title ?? label} {...rest}>
      <span className="osui-btn-icon" aria-hidden>{icon}</span>
    </Button>
  );
});

/** A few 16 px line icons the primitives draw themselves (the package carries no icon set). */
export function Glyph({ name }: { name: "close" | "search" | "up" | "down" | "sort" | "plus" }) {
  const d: Record<typeof name, string> = {
    close: "M4 4l8 8M12 4l-8 8",
    search: "M7 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10zM11 11l3.5 3.5",
    up: "M4 10l4-4 4 4",
    down: "M4 6l4 4 4-4",
    sort: "M5 6l3-3 3 3M5 10l3 3 3-3",
    plus: "M8 3v10M3 8h10",
  };
  return (
    <svg className="osui-glyph" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d[name]} />
    </svg>
  );
}

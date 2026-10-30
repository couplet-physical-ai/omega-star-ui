// Modal surfaces: Drawer (a side sheet) and Dialog / ConfirmDialog (centred). All are role="dialog" aria-modal,
// labelled by their title, trap Tab, close on Escape or a scrim click, and give focus back on close.
import { useContext, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Glyph, IconButton } from "./Button";
import { cx, PortalTarget, useFocusTrap } from "./util";

interface ModalProps {
  open: boolean;
  title: ReactNode;
  onClose(): void;
  children?: ReactNode;
  /** Buttons along the bottom edge. */
  footer?: ReactNode;
  className?: string;
  /** "alertdialog" for confirmations. */
  role?: "dialog" | "alertdialog";
}

function Surface({ title, onClose, children, footer, className, role = "dialog", variant, description }: Omit<ModalProps, "open"> & { variant: "drawer" | "dialog"; description?: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useFocusTrap(panel, onClose);
  return (
    <div className={cx("osui-scrim", `osui-scrim-${variant}`)} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        role={role}
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-describedby={description ? `${id}-d` : undefined}
        tabIndex={-1}
        className={cx(`osui-${variant}`, className)}
      >
        <div className="osui-modal-head">
          <h2 id={`${id}-t`} className="osui-modal-title">
            {title}
          </h2>
          <IconButton label="Close" icon={<Glyph name="close" />} onClick={onClose} />
        </div>
        <div className="osui-modal-body">
          {description && <p id={`${id}-d`} className="osui-modal-desc">{description}</p>}
          {children}
        </div>
        {footer && <div className="osui-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

function Portal({ children }: { children: ReactNode }) {
  const target = useContext(PortalTarget);
  if (typeof document === "undefined" || target === null) return null;
  return createPortal(children, target ?? document.body);
}

const portal = (node: ReactNode) => <Portal>{node}</Portal>;

/** Modals opened by `children` portal next to them, so a page kept mounted but hidden hides its open drawer too. */
export function PortalHost({ children }: { children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  return (
    <>
      <PortalTarget.Provider value={el}>{children}</PortalTarget.Provider>
      <div ref={setEl} className="osui-portal-host" style={{ display: "contents" }} />
    </>
  );
}

/** A side sheet from the right edge (record details, a "New request" form). */
export function Drawer({ open, ...rest }: ModalProps) {
  return open ? portal(<Surface {...rest} variant="drawer" />) : null;
}

export function Dialog({ open, ...rest }: ModalProps) {
  return open ? portal(<Surface {...rest} variant="dialog" />) : null;
}

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  message: ReactNode;
  confirmLabel?: ReactNode;
  cancelLabel?: ReactNode;
  /** "danger" draws the confirm button as destructive. */
  tone?: "default" | "danger";
  /** May be async: the button shows pending, and a thrown error is shown in the dialog. */
  onConfirm(): void | Promise<void>;
  onCancel(): void;
}

const errorWords = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));

/** "Delete this request?" with Cancel focused first, so Enter never destroys by accident. */
export function ConfirmDialog({ open, title, message, confirmLabel = "Confirm", cancelLabel = "Cancel", tone = "default", onConfirm, onCancel }: ConfirmDialogProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
    } catch (e) {
      setError(errorWords(e));
    } finally {
      setPending(false);
    }
  };
  if (!open) return null;
  const footer = (
    <>
      <Button onClick={onCancel} data-autofocus disabled={pending}>
        {cancelLabel}
      </Button>
      <Button variant={tone === "danger" ? "danger" : "primary"} pending={pending} onClick={confirm}>
        {confirmLabel}
      </Button>
    </>
  );
  return portal(
    <Surface title={title} onClose={onCancel} footer={footer} role="alertdialog" variant="dialog" description={message}>
      {error && (
        <p className="osui-form-error" role="alert">
          {error}
        </p>
      )}
    </Surface>,
  );
}

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { Problem } from "../../ui/human";
import { DISPOSITION_HINT, DISPOSITION_LABEL, DISPOSITION_NEEDS_REASON, DISPOSITIONS, type ActionExtra, type DispositionKind, type OpsCard } from "./board";

/**
 * Records the quality decision on an NCR (POST /ncrs/{id}/disposition). A native modal <dialog>: the
 * page behind is inert, Escape cancels, focus returns to the button that opened it. Stays open on failure.
 */
export function DispositionDialog({ card, onSubmit, onClose }: { card: OpsCard; onSubmit(x: ActionExtra): Promise<{ ok: boolean; error?: unknown }>; onClose(): void }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const id = useId();
  const [disposition, setDisposition] = useState<DispositionKind | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    const d = ref.current;
    const back = document.activeElement as HTMLElement | null;
    if (d && typeof d.showModal === "function" && !d.open) d.showModal();
    else d?.setAttribute("open", "");
    return () => back?.focus?.();
  }, []);
  const needsReason = !!disposition && DISPOSITION_NEEDS_REASON.includes(disposition);
  const ready = !!disposition && (!needsReason || note.trim().length > 0) && !busy;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    const r = await onSubmit({ disposition, note: note.trim() });
    setBusy(false);
    if (r.ok) onClose();
    else setError(r.error ?? new Error("The decision wasn't saved"));
  };
  return (
    <dialog
      ref={ref}
      className="ops-dialog"
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-d`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <form className="ops-dialog-box" onSubmit={submit}>
        <header className="ops-dialog-head">
          <h2 id={`${id}-t`}>Decide what happens to {card.ref}</h2>
          <button type="button" className="btn ghost icon" aria-label="Cancel" onClick={onClose}>
            <X />
          </button>
        </header>
        <p id={`${id}-d`} className="ops-dialog-sub">{card.title}</p>
        <fieldset className="ops-choices">
          <legend>Decision</legend>
          {DISPOSITIONS.map((d) => (
            <label key={d} className={`ops-choice${d === "scrap" ? " danger" : ""}${disposition === d ? " on" : ""}`}>
              <input type="radio" name={`${id}-d`} value={d} checked={disposition === d} onChange={() => setDisposition(d)} autoFocus={d === DISPOSITIONS[0]} />
              <span className="ops-choice-text">
                <b>{DISPOSITION_LABEL[d]}</b>
                <span>{DISPOSITION_HINT[d]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <label className="ops-reason">
          <span>
            Reason for this decision {needsReason ? <em className="ops-req">required</em> : <em className="muted">optional</em>}
          </span>
          <textarea className="field ops-note-field" rows={3} value={note} required={needsReason} aria-required={needsReason} onChange={(e) => setNote(e.target.value)} />
        </label>
        {error ? <Problem error={error} writing what="this NCR" title="The decision wasn't saved" /> : null}
        <footer className="ops-dialog-foot">
          {disposition && needsReason && !note.trim() && <span className="ops-why muted">Write a reason to save {DISPOSITION_LABEL[disposition].toLowerCase()}.</span>}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={`btn ${disposition === "scrap" ? "danger solid" : "primary"}`} disabled={!ready}>
            {busy ? "Saving…" : "Save decision"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { DISPOSITIONS, DISPOSITION_LABEL, type ActionExtra, type OpsCard } from "./board";

/** Picks an NCR disposition (POST /ncrs/{id}/disposition) with an optional note. */
export function DispositionDialog({ card, onSubmit, onClose }: { card: OpsCard; onSubmit(x: ActionExtra): void; onClose(): void }) {
  const [disposition, setDisposition] = useState("");
  const [note, setNote] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (disposition) onSubmit({ disposition, note: note.trim() });
  };
  return (
    <div className="ops-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <form className="ops-dialog" role="dialog" aria-modal="true" aria-label={`Disposition ${card.ref}`} onSubmit={submit}>
        <header className="ops-dialog-head">
          <h2>Disposition {card.ref}</h2>
          <button type="button" className="btn ghost icon" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </header>
        <p className="ops-dialog-sub muted">{card.title}</p>
        <div className="ops-form">
          <label className="wide">
            <span>Disposition</span>
            <select className="field" autoFocus value={disposition} onChange={(e) => setDisposition(e.target.value)}>
              <option value="" disabled>
                Choose…
              </option>
              {DISPOSITIONS.map((d) => (
                <option key={d} value={d}>
                  {DISPOSITION_LABEL[d]}
                </option>
              ))}
            </select>
          </label>
          <label className="wide">
            <span>Note</span>
            <textarea className="field ops-note-field" rows={3} value={note} placeholder="Why, and what happens next" onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        <footer className="ops-dialog-foot">
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!disposition}>
            Disposition
          </button>
        </footer>
      </form>
    </div>
  );
}

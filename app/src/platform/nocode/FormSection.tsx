// os.form (CONTRACT §6.4): create or edit one record of a config collection; afterwards reset, close (the
// caller's onClose, else nothing to close) or open a page.
import { toast, useNavigate } from "@exowatt/omegastar-sdk";
import { humanize } from "./fields";
import { RecordForm } from "./RecordForm";
import { useNodeProps, type SectionProps } from "./types";

export interface FormSectionProps {
  api: string;
  collection: string;
  mode?: "create" | "edit";
  id?: string;
  fields?: string[];
  submitLabel?: string;
  then?: "reset" | "close" | { page: string; params?: Record<string, string> };
}

export function OsForm(props: SectionProps & { onClose?(): void }) {
  const p = useNodeProps<FormSectionProps>(props);
  const nav = useNavigate();
  const mode = p.mode ?? "create";
  const saved = () => {
    toast(`${mode === "create" ? "Created" : "Saved"} ${humanize(p.collection).toLowerCase()}`, { tone: "good" });
    if (p.then && typeof p.then === "object") nav.open({ kind: p.then.page, params: p.then.params });
    else if (p.then === "close") props.onClose?.();
  };
  if (mode === "edit" && !p.id) return <p className="muted">No record chosen.</p>;
  return (
    <section aria-label={props.node.title ?? `${mode === "create" ? "New" : "Edit"} ${humanize(p.collection).toLowerCase()}`} className="nc-form">
      <RecordForm api={p.api} collection={p.collection} mode={mode} id={p.id} fields={p.fields} submitLabel={p.submitLabel} onSaved={saved} resetOnSave={mode === "create" && (p.then ?? "reset") === "reset"} />
    </section>
  );
}

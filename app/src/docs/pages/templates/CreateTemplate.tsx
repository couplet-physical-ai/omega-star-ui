// "Create template" from scratch: name, description, category, an emoji, and the body in Markdown (the server turns it
// into a doc). Global templates are for super admins; a space's templates for its admins.

import { useState } from "react";
import { Button, Dialog, Field } from "@exowatt/omegastar-ui";
import { asConnectError } from "../../../omega/connect";
import { cache, docs } from "../../data/store";
import type { DocSpace, Template } from "../../data/types";
import { focusFirstField, submitOnEnter } from "../home/kit";

const STARTER = "## Summary\n\n## Details\n\n## Next steps\n";

export function CreateTemplate({ scopes, initialScope, categories, onClose, onCreated }: {
  /** "" = global (offered to super admins), else space keys you admin. */
  scopes: { value: string; label: string }[]; initialScope: string; categories: string[]; onClose(): void; onCreated(t: Template): void;
}) {
  const [scope, setScope] = useState(scopes.some((s) => s.value === initialScope) ? initialScope : (scopes[0]?.value ?? ""));
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [icon, setIcon] = useState("");
  const [markdown, setMarkdown] = useState(STARTER);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    if (!name.trim()) return setError("Give the template a name.");
    setBusy(true);
    setError(null);
    try {
      const t = await docs().createTemplate({ space_key: scope || null, name: name.trim(), description: description.trim(), category: category.trim() || "General", ...(icon.trim() ? { icon: icon.trim() } : {}), markdown });
      cache.invalidate(/^\/templates/);
      onCreated(t);
    } catch (e) {
      setError(asConnectError(e).message || "The template wasn't saved. Try again.");
      setBusy(false);
    }
  };
  const footer = (
    <>
      <Button onClick={onClose} disabled={busy}>Cancel</Button>
      <Button variant="primary" pending={busy} onClick={() => void go()}>Create template</Button>
    </>
  );
  return (
    <Dialog open title="Create a template" onClose={onClose} footer={footer} className="dv-dialog-wide">
      <form className="dv-form" ref={focusFirstField} onSubmit={(e) => (e.preventDefault(), void go())} onKeyDown={(e) => submitOnEnter(e, () => void go())}>
        <Field label="Name" value={name} onChange={setName} required placeholder="Incident review" maxLength={120} />
        <Field label="Description" value={description} onChange={setDescription} placeholder="What it's for, in a line." maxLength={300} />
        <div className="dv-form-pair">
          <div className="osui-field">
            <label className="osui-label" htmlFor="dv-tpl-cat">Category</label>
            <input id="dv-tpl-cat" className="osui-input" list="dv-tpl-cats" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="General" maxLength={60} />
            <datalist id="dv-tpl-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </div>
          <Field label="Icon" value={icon} onChange={(v) => setIcon(v.slice(0, 8))} placeholder="📝" maxLength={8} />
        </div>
        {scopes.length > 1 && <Field label="For" type="select" required value={scope} onChange={setScope} options={scopes} />}
        <Field label="Body" type="textarea" rows={10} value={markdown} onChange={setMarkdown} hint="Markdown. {{date}}, {{me}} and {{space}} are filled in when someone uses it." />
        {error && <p className="dv-form-error" role="alert">{error}</p>}
      </form>
    </Dialog>
  );
}

/** Where you may add templates: everywhere (super admin), and each space you admin. */
export function templateScopes(superAdmin: boolean, spaces: DocSpace[]): { value: string; label: string }[] {
  const mine = spaces.filter((s) => s.my_level === "admin").map((s) => ({ value: s.key, label: `${s.name} only` }));
  return superAdmin ? [{ value: "", label: "Every space" }, ...mine] : mine;
}

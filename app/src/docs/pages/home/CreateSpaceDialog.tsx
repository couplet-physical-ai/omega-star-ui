// "Create a space": a name, the key its links use (derived from the name until you type one), a description.
// The server makes the home page and gives you admin; the view then opens the new space.

import { useState, type FormEvent } from "react";
import { Button, Dialog, Field } from "@exowatt/omegastar-ui";
import { asConnectError } from "../../../omega/connect";
import { paths } from "../../data/client";
import { cache, docs } from "../../data/store";
import type { DocSpace } from "../../data/types";
import { focusFirstField, submitOnEnter } from "./kit";

export const SPACE_KEY = /^[A-Z][A-Z0-9]{1,15}$/;

/** A key from a name: initials of several words ("Field Operations" → FO), else the first letters ("Engineering" → ENG). */
export function deriveKey(name: string): string {
  const words = name.toUpperCase().normalize("NFKD").replace(/[^A-Z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  const lead = words.map((w) => w.replace(/^[0-9]+/, "")).filter(Boolean);
  if (!lead.length) return "";
  const key = lead.length > 1 ? lead.map((w) => w[0]).join("").slice(0, 6) : lead[0].slice(0, 3);
  return key.length >= 2 ? key : (key + (lead[0].slice(1) || "S")).slice(0, 3);
}

const keyProblem = (key: string) => (SPACE_KEY.test(key) ? null : "2 to 16 capital letters or digits, starting with a letter.");

/** The server's answer as words for the field it is about. */
function failure(e: unknown): { key?: string; form?: string } {
  const x = asConnectError(e);
  if (x.code === "docs_space_key_taken") return { key: "Another space uses this key. Try another." };
  if (x.code === "docs_space_key_invalid") return { key: keyProblem("") ?? undefined };
  return { form: x.message || "The space wasn't created. Try again." };
}

export function CreateSpaceDialog({ onClose, onCreated }: { onClose(): void; onCreated(space: DocSpace): void }) {
  const [name, setName] = useState("");
  const [typedKey, setTypedKey] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ key?: string; form?: string; name?: string }>({});
  const key = typedKey ?? deriveKey(name);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const bad = { name: name.trim() ? undefined : "Give the space a name.", key: keyProblem(key) ?? undefined };
    setErrors(bad);
    if (bad.name || bad.key) return;
    setBusy(true);
    try {
      const space = await docs().createSpace({ key, name: name.trim(), description: description.trim(), kind: "team" });
      cache.set(paths.space(space.key), space);
      cache.invalidate(paths.spaces(), paths.me());
      onCreated(space);
    } catch (x) {
      setErrors(failure(x));
      setBusy(false);
    }
  };

  const footer = (
    <>
      <Button onClick={onClose} disabled={busy}>Cancel</Button>
      <Button variant="primary" pending={busy} onClick={() => void submit()}>Create space</Button>
    </>
  );
  return (
    <Dialog open title="Create a space" onClose={onClose} footer={footer}>
      <form className="dv-form" ref={focusFirstField} onSubmit={submit} onKeyDown={(e) => submitOnEnter(e, () => void submit())} noValidate>
        <Field label="Name" value={name} onChange={setName} required placeholder="Field operations" error={errors.name} maxLength={120} />
        <Field
          label="Key"
          value={key}
          onChange={(v) => setTypedKey(v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16))}
          required
          error={errors.key}
          hint={errors.key ? undefined : "Short and permanent: it's in every link to the space."}
          maxLength={16}
        />
        <Field label="Description" type="textarea" rows={3} value={description} onChange={setDescription} placeholder="What the space is for, in a sentence." maxLength={500} />
        {errors.form && <p className="dv-form-error" role="alert">{errors.form}</p>}
      </form>
    </Dialog>
  );
}

// "+ Add section" between a page's sections while customizing: pick a no-code building block (os.*) or an
// installed plugin's section or widget, fill its few props (the API from a picker), and it lands right here.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { Button, Dialog, Field } from "@exowatt/omegastar-ui";
import { listApis } from "../api";
import { currentLayout, useLayout, useLayoutSnapshot } from "../layout/hooks";
import type { LayoutNode } from "../layout/types";
import type { ApiSummary, FieldSchema } from "../types";
import { shownSiblingIds } from "./mounted";
import { addSectionOp, freshId } from "./ops";
import { addableComponents, controlOf, labelOf, propsFromForm, startValues, type ComponentOption, type FormValues } from "./props";
import { perform } from "./session";
import { useCustomizing } from "./state";
import { childList, pageIdOf } from "./tree";

/** "+ Add section" between sections at `index` under `parent` while customizing; nothing otherwise. */
export function AddSectionSlot({ parent, index }: { parent: string; index: number }) {
  const on = useCustomizing();
  return on ? <AddSlot parent={parent} index={index} /> : null;
}

function AddSlot({ parent, index }: { parent: string; index: number }) {
  const [open, setOpen] = useState(false);
  const fixed = useLayout().pages[pageIdOf(parent)]?.layout === "fixed";
  if (fixed) return null;
  return (
    <div className="cz-add" data-cz-add={index}>
      <button type="button" className="cz-add-btn" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Plus size={13} aria-hidden /> Add section
      </button>
      {open && <AddSectionDialog parent={parent} index={index} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Adds `option` as a section at shown position `index` under `parent` (before the section shown there, else last). */
export function addSection(parent: string, index: number, option: ComponentOption, title: string, props: Record<string, unknown>): LayoutNode {
  const layout = currentLayout();
  const taken = (childList(layout, parent) ?? []).map((n) => n.id);
  const name = title.trim();
  const node: LayoutNode = { id: freshId(name || option.title, taken), kind: "section", component: option.ref };
  if (name) node.title = name;
  if (Object.keys(props).length) node.props = props;
  const before = shownSiblingIds(layout, parent)[index] ?? null;
  perform([addSectionOp(parent, node, before)], `Added ${name || option.title}`);
  return node;
}

export function AddSectionDialog({ parent, index, onClose }: { parent: string; index: number; onClose(): void }) {
  const snap = useLayoutSnapshot();
  const options = useMemo(() => addableComponents(snap.inputs?.plugins ?? []), [snap.inputs?.plugins]);
  const [chosen, setChosen] = useState<ComponentOption | null>(null);
  const body = useStepFocus(chosen);
  return (
    <Dialog open title={chosen ? `Add ${chosen.title}` : "Add a section"} onClose={onClose} className="cz-picker">
      <div ref={body}>
        {chosen ? (
          <PropsForm key={chosen.ref} option={chosen} onBack={() => setChosen(null)} onAdd={(title, props) => (addSection(parent, index, chosen, title, props), onClose())} />
        ) : (
          <Choices options={options} onChoose={setChosen} />
        )}
      </div>
    </Dialog>
  );
}

/** Each step change keeps focus in the dialog: the form's first field, or back on the block just left. */
function useStepFocus(chosen: ComponentOption | null) {
  const body = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  useEffect(() => {
    const root = body.current;
    const left = last.current;
    last.current = chosen?.ref ?? null;
    if (!root || (!chosen && !left)) return;
    const back = left ? root.querySelector<HTMLElement>(`[data-ref="${CSS.escape(left)}"]`) : null;
    (back ?? root.querySelector<HTMLElement>("input, select, textarea, button"))?.focus();
  }, [chosen]);
  return body;
}

function Choices({ options, onChoose }: { options: ComponentOption[]; onChoose(o: ComponentOption): void }) {
  const blocks = options.filter((o) => !o.plugin);
  const plugins = options.filter((o) => o.plugin);
  const group = (title: string, list: ComponentOption[]) => (
    <div className="cz-group" role="group" aria-label={title}>
      <h3 className="cz-group-title">{title}</h3>
      {list.map((o) => (
        <button key={o.ref} type="button" className="cz-choice" data-ref={o.ref} onClick={() => onChoose(o)}>
          <span className="cz-choice-title">{o.title}</span>
          <span className="cz-choice-sub">{o.plugin ? `${o.kind === "widget" ? "Widget" : "Section"} · ${o.plugin}` : o.kind === "widget" ? "Widget" : "Section"}</span>
        </button>
      ))}
    </div>
  );
  return (
    <>
      {group("Building blocks", blocks)}
      {plugins.length > 0 ? group("From your plugins", plugins) : <p className="cz-hint">Sections and widgets from installed plugins show here too.</p>}
    </>
  );
}

function PropsForm({ option, onBack, onAdd }: { option: ComponentOption; onBack(): void; onAdd(title: string, props: Record<string, unknown>): void }) {
  const [title, setTitle] = useState("");
  const [values, setValues] = useState<FormValues>(() => startValues(option.propsHint));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (key: string) => (v: string | boolean) => setValues((x) => ({ ...x, [key]: v }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const { props, errors: bad } = propsFromForm(option.propsHint, values);
    setErrors(bad);
    if (Object.keys(bad).length) return void (e.currentTarget as HTMLFormElement).querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    onAdd(title, props);
  };
  return (
    <form className="cz-form" onSubmit={submit} noValidate>
      <Field label="Title" hint="Optional: the section's heading" value={title} onChange={setTitle} placeholder={option.title} />
      {Object.entries(option.propsHint).map(([key, s]) => (
        <PropField key={key} name={key} schema={s} value={values[key]} error={errors[key]} onChange={set(key)} />
      ))}
      <div className="cz-form-foot">
        <Button onClick={onBack}>Back</Button>
        <Button type="submit" variant="primary">
          Add section
        </Button>
      </div>
    </form>
  );
}

function PropField({ name, schema, value, error, onChange }: { name: string; schema: FieldSchema; value: string | boolean | undefined; error?: string; onChange(v: string | boolean): void }) {
  const label = labelOf(name, schema);
  const text = typeof value === "string" ? value : "";
  const common = { label, error, required: schema.required, hint: schema.description, value: text, onChange: (v: string) => onChange(v) };
  switch (controlOf(name, schema)) {
    case "api":
      return <ApiField {...common} />;
    case "checkbox":
      return <Field type="checkbox" label={label} value={value === true} onChange={(v) => onChange(v)} />;
    case "number":
      return <Field {...common} type="number" min={schema.min} max={schema.max} step={schema.type === "integer" ? 1 : "any"} />;
    case "select":
      return <Field {...common} type="select" options={(schema.values ?? []).map((v) => ({ value: v, label: v }))} />;
    case "textarea":
      return <Field {...common} type="textarea" rows={4} />;
    case "list":
      return <Field {...common} hint={schema.description ?? "Separate with commas"} />;
    case "json":
      return <Field {...common} type="textarea" rows={3} hint={schema.description ?? "JSON"} />;
    default:
      return <Field {...common} />;
  }
}

let apis: Promise<ApiSummary[]> | null = null;
/** The config APIs (GET /platform/apis), asked once per window; a failure asks again next time. */
function loadApis(): Promise<ApiSummary[]> {
  apis ??= listApis().catch((e) => {
    apis = null;
    throw e;
  });
  return apis;
}

type ApiFieldProps = { label: string; error?: string; required?: boolean; value: string; onChange(v: string): void };

/** The API a no-code section reads: a picker of the published APIs, or its slug when they can't be listed. */
function ApiField(p: ApiFieldProps) {
  const [list, setList] = useState<ApiSummary[] | "failed" | null>(null);
  useEffect(() => {
    let live = true;
    loadApis().then(
      (l) => live && setList(l),
      () => live && setList("failed"),
    );
    return () => void (live = false);
  }, []);
  if (Array.isArray(list) && list.length > 0) {
    const options = list.map((a) => ({ value: a.slug, label: a.title && a.title !== a.slug ? `${a.title} (${a.slug})` : a.slug }));
    return <Field {...p} type="select" options={options} />;
  }
  const hint = list === null ? "Looking up the published APIs…" : list === "failed" ? "Couldn't list the APIs: type the API's slug." : "No APIs are published yet: type the API's slug.";
  return <Field {...p} placeholder="e.g. purchase-requests" hint={hint} />;
}

/** Tests: forget the cached API list. */
export const forgetApis = () => void (apis = null);

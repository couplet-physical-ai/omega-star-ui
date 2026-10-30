// "New request": part (picked from the core mirror), quantity, need-by date and notes. Saves a draft, or
// saves and submits it for approval in one go.
import { useState } from "react";
import { toast, useApi, useMutation, type OmegastarError } from "@exowatt/omegastar-sdk";
import { Button, Drawer, Field, Form, RecordPicker } from "@exowatt/omegastar-ui";
import { API, REQUESTS, usePermissions, type Api, type PurchaseRequest, type Status } from "./api";

export interface NewRequestDrawerProps {
  open: boolean;
  onClose(): void;
  /** Fixes the part (the part record's "Request this part"). */
  partId?: string;
  partLabel?: string;
  onCreated?(r: PurchaseRequest): void;
}

interface Draft {
  partId: string | null;
  qty: string;
  needBy: string;
  notes: string;
}

type Errors = Partial<Record<"part" | "qty", string>>;

function check(d: Draft): Errors {
  const e: Errors = {};
  const qty = Number(d.qty);
  if (!d.partId) e.part = "Pick the part to buy.";
  if (!Number.isInteger(qty) || qty < 1) e.qty = "A whole number, 1 or more.";
  return e;
}

const blank = (partId?: string): Draft => ({ partId: partId ?? null, qty: "1", needBy: "", notes: "" });

const errorWords = (e: OmegastarError | null) => (e ? [e.message, e.hint].filter(Boolean).join(" · ") : null);

export function NewRequestDrawer({ open, onClose, partId, partLabel, onCreated }: NewRequestDrawerProps) {
  const api = useApi<Api>(API);
  const { actor } = usePermissions();
  const [d, setD] = useState<Draft>(() => blank(partId));
  const [errors, setErrors] = useState<Errors>({});
  const part = partId ?? d.partId;
  const save = useMutation((status: Status) =>
    api.create(REQUESTS, {
      part_id: part!,
      qty: Number(d.qty),
      status,
      ...(actor ? { requester: actor.personId } : {}),
      ...(d.needBy ? { need_by: d.needBy } : {}),
      ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
    }),
  );
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const close = () => (setD(blank(partId)), setErrors({}), onClose());

  async function submit(status: Status): Promise<boolean> {
    const e = check({ ...d, partId: part });
    setErrors(e);
    if (Object.keys(e).length) return false;
    const r = await save.run(status).catch(() => null);
    if (!r) return true;
    toast(status === "submitted" ? "Request submitted for approval" : "Request saved as a draft", { tone: "good" });
    onCreated?.(r);
    close();
    return true;
  }

  return (
    <Drawer open={open} title="New purchase request" onClose={close} className="exowatt_purchase_requests-drawer">
      <Form
        label="New purchase request"
        submitLabel="Save draft"
        onSubmit={() => submit("draft")}
        onCancel={close}
        pending={save.pending}
        error={errorWords(save.error)}
        actions={
          <Button variant="ghost" disabled={save.pending} onClick={() => void submit("submitted")}>
            Save and submit
          </Button>
        }
      >
        <RecordPicker
          label="Part"
          required
          value={part}
          valueLabel={partId ? partLabel : undefined}
          disabled={!!partId}
          onChange={(id) => set({ partId: id })}
          source={{ kind: "mirror", table: "parts", titleField: "name", codeField: "part_number" }}
          placeholder="Part number or name…"
          error={errors.part}
        />
        <Field label="Quantity" type="number" required min={1} step={1} value={d.qty} onChange={(qty) => set({ qty })} error={errors.qty} />
        <Field label="Need by" type="date" value={d.needBy} onChange={(needBy) => set({ needBy })} hint="Optional. When the part must be on site." />
        <Field label="Notes" type="textarea" rows={3} maxLength={2000} value={d.notes} onChange={(notes) => set({ notes })} placeholder="Why, which job, a preferred vendor…" />
      </Form>
    </Drawer>
  );
}

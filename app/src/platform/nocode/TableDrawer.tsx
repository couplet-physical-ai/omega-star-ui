// os.table's drawer: a record (with Edit / Delete when allowed), its edit form, or a new-record form.
import { toast, useApi } from "@exowatt/omegastar-sdk";
import { Button, ConfirmDialog, Drawer } from "@exowatt/omegastar-ui";
import { useState } from "react";
import type { ApiCollection, FieldSchema } from "../types";
import { humanize } from "./fields";
import { RecordView } from "./Record";
import { RecordForm, type Row } from "./RecordForm";

export type DrawerState = null | { mode: "view"; row: Row } | { mode: "edit"; row: Row } | { mode: "create" };

export interface TableDrawerProps {
  state: DrawerState;
  setState(s: DrawerState): void;
  api: string;
  collection: string;
  coll: ApiCollection;
  fields: Record<string, FieldSchema>;
  edit: boolean;
  remove: boolean;
  onChanged(): void;
}

const rowTitle = (row: Row, coll: ApiCollection) => String((coll.title_field && row[coll.title_field]) || row.id);

function title(state: Exclude<DrawerState, null>, coll: ApiCollection, noun: string): string {
  if (state.mode === "create") return `New ${noun}`;
  return state.mode === "edit" ? `Edit ${rowTitle(state.row, coll)}` : rowTitle(state.row, coll);
}

export function TableDrawer({ state, setState, api, collection, coll, fields, edit, remove, onChanged }: TableDrawerProps) {
  const client = useApi(api);
  const [confirm, setConfirm] = useState(false);
  const noun = (coll.title ?? humanize(collection)).toLowerCase();
  if (!state) return null;
  const saved = (row: Row) => {
    onChanged();
    toast(state.mode === "create" ? `Created ${noun}` : `Saved ${noun}`, { tone: "good" });
    setState({ mode: "view", row });
  };
  const doDelete = async () => {
    if (state.mode !== "view") return;
    await client.remove(collection, state.row.id);
    setConfirm(false);
    setState(null);
    onChanged();
    toast(`Deleted ${noun}`, { tone: "good" });
  };
  const footer =
    state.mode === "view" && (edit || remove) ? (
      <>
        {remove && <Button variant="danger" onClick={() => setConfirm(true)}>Delete</Button>}
        {edit && <Button variant="primary" onClick={() => setState({ mode: "edit", row: state.row })}>Edit</Button>}
      </>
    ) : undefined;
  return (
    <>
      <Drawer open title={title(state, coll, noun)} onClose={() => setState(null)} footer={footer}>
        {state.mode === "view" && <RecordView row={state.row} fields={fields} />}
        {state.mode !== "view" && (
          <RecordForm
            api={api}
            collection={collection}
            mode={state.mode}
            record={state.mode === "edit" ? state.row : null}
            onSaved={saved}
            onCancel={() => setState(state.mode === "edit" ? { mode: "view", row: state.row } : null)}
          />
        )}
      </Drawer>
      <ConfirmDialog
        open={confirm}
        title={`Delete this ${noun}?`}
        message="It disappears from every list. An admin can still find it in the audit log."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={doDelete}
        onCancel={() => setConfirm(false)}
      />
    </>
  );
}

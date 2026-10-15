// Several server writes in order (a receipt is a stock move, then a status, then a patch), each
// optimistic through useWrite. A failure stops the run; retry resumes at the failed write with
// the same Idempotency-Keys, so nothing is applied twice.

import { useCallback, useRef, useState } from "react";
import { uuidv7, useWrite, type LocalChange, type OsError, type WriteMethod } from "../../../omega/data";

export interface Step {
  method: WriteMethod;
  path: string;
  body?: unknown;
  optimistic?: LocalChange | LocalChange[];
  idempotencyKey: string;
}

export const step = (method: WriteMethod, path: string, body?: unknown, optimistic?: LocalChange | LocalChange[]): Step => ({
  method,
  path,
  body,
  optimistic,
  idempotencyKey: uuidv7(),
});

export interface StepsState {
  pending: boolean;
  error: OsError | null;
}

export function useSteps() {
  const { write } = useWrite();
  const [state, setState] = useState<StepsState>({ pending: false, error: null });
  const left = useRef<Step[] | null>(null);

  const run = useCallback(
    async (steps: Step[]): Promise<boolean> => {
      setState({ pending: true, error: null });
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        try {
          await write(s.method, s.path, s.body, { optimistic: s.optimistic, idempotencyKey: s.idempotencyKey });
        } catch (e) {
          left.current = steps.slice(i);
          setState({ pending: false, error: e as OsError });
          return false;
        }
      }
      left.current = null;
      setState({ pending: false, error: null });
      return true;
    },
    [write],
  );

  const retry = useCallback(() => (left.current ? run(left.current) : Promise.resolve(true)), [run]);
  const dismiss = useCallback(() => {
    left.current = null;
    setState({ pending: false, error: null });
  }, []);

  return { run, retry, dismiss, ...state };
}

// Core value and error types shared by every module of the formula engine.

export type ErrorCode = "#REF!" | "#DIV/0!" | "#NAME?" | "#VALUE!" | "#CYCLE!" | "#N/A" | "#NUM!" | "#ERROR!";

export interface CellError {
  readonly error: ErrorCode;
}

export type Value = number | string | boolean | null | CellError;

export const ERROR_CODES: readonly ErrorCode[] = ["#REF!", "#DIV/0!", "#NAME?", "#VALUE!", "#CYCLE!", "#N/A", "#NUM!", "#ERROR!"];

const ERRORS = new Map<ErrorCode, CellError>();

/** Returns a shared, frozen error value for `code`. */
export function err(code: ErrorCode): CellError {
  let e = ERRORS.get(code);
  if (!e) {
    e = Object.freeze({ error: code });
    ERRORS.set(code, e);
  }
  return e;
}

export function isError(v: unknown): v is CellError {
  return typeof v === "object" && v !== null && typeof (v as { error?: unknown }).error === "string";
}

/** Excel's sheet limits. */
export const MAX_ROWS = 1048576;
export const MAX_COLS = 16384;

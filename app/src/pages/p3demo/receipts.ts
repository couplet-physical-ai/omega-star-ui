import { data } from "../../omega/data/client";
import { OsError } from "../../omega/data/backend";
import type { OsStatus } from "../../omega/data/types";
import type { DemoAction } from "./session";

export const SESSION_PATH = "/p3-demo/sessions";
const PREFIX = "omega-star.p3-demo-receipts.v1:";
const MAX_PENDING = 16;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TERMINAL = new Set([400, 404, 405, 409, 410, 413, 415, 422]);
const STAGES = new Set(["planned", "registered", "enrolled", "online", "commissioned"]);

export interface PendingWrite { path: string; body: object; requestId: string; signature: string }
type Fields = Record<string, unknown>;

export function actionSignature(action: DemoAction): string {
  if (action.type === "reset") return "reset";
  if (action.type === "scan") return JSON.stringify(["scan", action.qr]);
  return JSON.stringify(["advance", action.serial, action.expectedStage]);
}

function ownerKey(status: OsStatus): string {
  const account = status.account;
  if (!status.signedIn || !account?.personId) throw new OsError("Sign in to Omega Star before changing this demo.", 401);
  if (!status.serverUrl) throw new Error("The signed-in Omega Star server is unknown. Reconnect before continuing.");
  const server = new URL(status.serverUrl).origin;
  return PREFIX + encodeURIComponent(JSON.stringify([server, account.personId])) + ":";
}

function browserStorage(): Storage {
  try { return window.sessionStorage; }
  catch { throw storageError(); }
}

function storageError(): Error {
  return new Error("Allow browser storage for Omega Star before changing this demo, so interrupted actions can be recovered safely.");
}

function keysStartingWith(prefix: string): string[] {
  const storage = browserStorage();
  return Object.keys(storage).filter((key) => key.startsWith(prefix)).sort();
}

function fields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactFields(body: Fields, names: string[]): boolean {
  return Object.keys(body).length === names.length && names.every((name) => Object.hasOwn(body, name));
}

function actionBody(body: Fields): boolean {
  if (!Number.isSafeInteger(body.generation) || Number(body.generation) < 0) return false;
  if (body.type === "reset") return exactFields(body, ["type", "generation", "requestId"]);
  if (body.type === "scan") return scanBody(body);
  if (body.type === "advance") return advanceBody(body);
  return false;
}

function scanBody(body: Fields): boolean {
  return typeof body.qr === "string" && exactFields(body, ["type", "qr", "generation", "requestId"]);
}

function advanceBody(body: Fields): boolean {
  return typeof body.serial === "string" && STAGES.has(String(body.expectedStage)) && exactFields(body, ["type", "serial", "expectedStage", "generation", "requestId"]);
}

function validPayload(receipt: Fields, session: string): boolean {
  const body = receipt.body;
  if (!fields(body)) return false;
  if (session === "create") return receipt.path === SESSION_PATH && Object.keys(body).length === 0 && receipt.signature === "create";
  if (receipt.path !== `${SESSION_PATH}/${encodeURIComponent(session)}/actions`) return false;
  if (body.requestId !== receipt.requestId || !actionBody(body)) return false;
  return receipt.signature === actionSignature(body as unknown as DemoAction);
}

function readReceipt(raw: string | null, requestId: string, session: string): PendingWrite {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    if (!fields(value) || !exactFields(value, ["path", "body", "requestId", "signature"])) throw new Error();
    if (value.requestId !== requestId || !UUID.test(requestId)) throw new Error();
    if (!validPayload(value, session)) throw new Error();
    return value as unknown as PendingWrite;
  } catch {
    throw new Error("A pending demo request could not be restored. Keep this browser's demo data and reconnect before continuing.");
  }
}

export class ReceiptStore {
  private readonly prefix: string;
  constructor(readonly owner: string, private readonly session: string) {
    this.prefix = owner + encodeURIComponent(session) + ":";
  }
  async verifyOwner(): Promise<void> {
    if (ownerKey(await data.status()) !== this.owner) throw new OsError("The signed-in account changed. Reopen the demo with its original account.", 401);
  }
  list(): PendingWrite[] {
    const storage = browserStorage();
    return keysStartingWith(this.prefix).map((key) => readReceipt(storage.getItem(key), key.slice(this.prefix.length), this.session));
  }
  save(receipt: PendingWrite): void {
    if (keysStartingWith(this.owner).length >= MAX_PENDING) throw new Error("Reconnect an earlier demo session to confirm its pending action before starting another.");
    const key = this.prefix + receipt.requestId;
    const raw = JSON.stringify(receipt);
    try {
      browserStorage().setItem(key, raw);
      if (browserStorage().getItem(key) !== raw) throw storageError();
    } catch { throw storageError(); }
  }
  remove(receipt: PendingWrite): void {
    browserStorage().removeItem(this.prefix + receipt.requestId);
  }
}

export async function receiptStore(session: string): Promise<ReceiptStore> {
  return new ReceiptStore(ownerKey(await data.status()), session);
}

export const terminalReceiptFailure = (status: number) => TERMINAL.has(status);

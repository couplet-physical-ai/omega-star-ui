import { createHash, webcrypto } from "node:crypto";
import { vi } from "vitest";

// Test counterpart to Python hashlib and browser WebCrypto; the checked-in producer vector guards parity.
export const installCrypto = () => vi.stubGlobal("crypto", webcrypto);
export function contentId(body: string): string {
  const content = createHash("sha256").update(body).digest("hex");
  const bytes = createHash("sha256").update(`exowatt-wiring/v1/evidence/${content}`).digest().subarray(0, 10);
  bytes[0] = 0x70 | (bytes[0] & 0x0f);
  bytes[2] = 0x80 | (bytes[2] & 0x3f);
  const id = `01a13cdbcc00${bytes.toString("hex")}`;
  return `${id.slice(0,8)}-${id.slice(8,12)}-${id.slice(12,16)}-${id.slice(16,20)}-${id.slice(20)}`;
}

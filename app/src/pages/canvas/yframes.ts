// y-protocol frames as y-websocket sends them (lib0 varuints, length-prefixed payloads). The host
// reads the server's sync messages to keep remote updates on disk and to know when it is synced.

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
export const STEP1 = 0;
export const STEP2 = 1;
export const UPDATE = 2;

class Reader {
  pos = 0;
  constructor(private readonly b: Uint8Array) {}
  get done() {
    return this.pos >= this.b.length;
  }
  varuint(): number {
    let n = 0;
    let mult = 1;
    for (;;) {
      if (this.pos >= this.b.length) throw new Error("truncated");
      const byte = this.b[this.pos++];
      n += (byte & 0x7f) * mult;
      if (byte < 0x80) return n;
      mult *= 128;
      if (mult > 2 ** 53) throw new Error("varuint too long");
    }
  }
  bytes(): Uint8Array {
    const len = this.varuint();
    if (this.pos + len > this.b.length) throw new Error("truncated");
    const out = this.b.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
}

export interface FrameInfo {
  /** Document updates the frame carries (sync step 2 and update messages). */
  updates: Uint8Array[];
  /** The frame answered our sync step 1: we now have everything the server had. */
  step2: boolean;
}

/** An update with no structs and no deletions (what an up-to-date peer's step 2 carries). */
const isEmptyUpdate = (u: Uint8Array) => u.length <= 2 && u.every((b) => b === 0);

// One message; false for a type this reader doesn't know (the rest of the frame is skipped).
function readMessage(r: Reader, out: FrameInfo): boolean {
  const type = r.varuint();
  if (type === MSG_AWARENESS) {
    r.bytes();
    return true;
  }
  if (type !== MSG_SYNC) return false;
  const step = r.varuint();
  const payload = r.bytes();
  if (step === STEP2) out.step2 = true;
  if ((step === STEP2 || step === UPDATE) && !isEmptyUpdate(payload)) out.updates.push(payload.slice());
  return true;
}

/** What one frame says; a truncated or unknown tail keeps what was read before it. */
export function readFrame(b: Uint8Array): FrameInfo {
  const r = new Reader(b);
  const out: FrameInfo = { updates: [], step2: false };
  try {
    while (!r.done && readMessage(r, out));
  } catch {
    /* a truncated frame carries what came before the cut */
  }
  return out;
}

export function toB64(u: Uint8Array): string {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s: string): Uint8Array {
  try {
    const bin = atob(s);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  } catch {
    return new Uint8Array();
  }
}

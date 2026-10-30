// A deterministic zip writer: sorted entries, fixed 1980-01-01 timestamps, no extra fields, no directory entries.
// Same input, same bytes, so a pack is reproducible (the digest never depends on the zip anyway).
import { crc32, deflateRawSync } from "node:zlib";

export interface ZipEntry {
  path: string;
  bytes: Uint8Array;
}

const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const UTF8_FLAG = 0x0800;
const MAX_RATIO = 50;

interface Packed {
  name: Buffer;
  data: Uint8Array;
  method: 0 | 8;
  crc: number;
  size: number;
  offset: number;
}

function compress(bytes: Uint8Array): { data: Uint8Array; method: 0 | 8 } {
  const deflated = deflateRawSync(bytes, { level: 9 });
  const worthIt = deflated.byteLength < bytes.byteLength && bytes.byteLength / Math.max(deflated.byteLength, 1) <= MAX_RATIO;
  return worthIt ? { data: deflated, method: 8 } : { data: bytes, method: 0 };
}

function common(p: Packed): Buffer {
  const b = Buffer.alloc(22);
  b.writeUInt16LE(20, 0);
  b.writeUInt16LE(UTF8_FLAG, 2);
  b.writeUInt16LE(p.method, 4);
  b.writeUInt16LE(0, 6);
  b.writeUInt16LE(DOS_DATE, 8);
  b.writeUInt32LE(p.crc >>> 0, 10);
  b.writeUInt32LE(p.data.byteLength, 14);
  b.writeUInt32LE(p.size, 18);
  return b;
}

function localHeader(p: Packed): Buffer {
  const tail = Buffer.alloc(4);
  tail.writeUInt16LE(p.name.byteLength, 0);
  return Buffer.concat([u32(0x04034b50), common(p), tail, p.name]);
}

function centralHeader(p: Packed): Buffer {
  const tail = Buffer.alloc(18);
  tail.writeUInt16LE(p.name.byteLength, 0);
  tail.writeUInt32LE(p.offset, 14);
  return Buffer.concat([u32(0x02014b50), u16(20), common(p), tail, p.name]);
}

function endRecord(count: number, size: number, offset: number): Buffer {
  const b = Buffer.alloc(22);
  b.writeUInt32LE(0x06054b50, 0);
  b.writeUInt16LE(count, 8);
  b.writeUInt16LE(count, 10);
  b.writeUInt32LE(size, 12);
  b.writeUInt32LE(offset, 16);
  return b;
}

const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n, 0);
  return b;
};
const u16 = (n: number): Buffer => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n, 0);
  return b;
};

/** Zips `entries` (sorted by path) into one buffer. */
export function zip(entries: readonly ZipEntry[]): Buffer {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const parts: Buffer[] = [];
  const packed: Packed[] = [];
  let offset = 0;
  for (const e of sorted) {
    const p: Packed = { name: Buffer.from(e.path, "utf8"), crc: crc32(e.bytes), size: e.bytes.byteLength, offset, ...compress(e.bytes) };
    const head = localHeader(p);
    parts.push(head, Buffer.from(p.data));
    offset += head.byteLength + p.data.byteLength;
    packed.push(p);
  }
  const central = Buffer.concat(packed.map(centralHeader));
  return Buffer.concat([...parts, central, endRecord(packed.length, central.byteLength, offset)]);
}

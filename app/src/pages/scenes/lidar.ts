// Stored survey LiDAR is CSV in the recorded sensor frame, not surveyed site coordinates.
export const MAX_LIDAR_CSV_BYTES = 64 * 1024 * 1024;
export const MAX_LIDAR_POINTS = 4_000;
const YIELD_EVERY = 4_096;
const HEADER_LIMIT = 128;
const ROW_LIMIT = 1_024;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export interface LidarPoint {
  t_s: number; x_m: number; y_m: number; z_m: number;
  /** Simulator-provided label, not a measured ground classification; null if absent. */
  ground: boolean | null;
}
export interface LidarRange { min: number; max: number }
export interface LidarBounds { t: LidarRange; x: LidarRange; y: LidarRange; z: LidarRange }
export interface LidarData {
  points: LidarPoint[];
  validCount: number;
  invalidCount: number;
  sampleStride: number;
  hasGroundLabel: boolean;
  bounds: LidarBounds | null;
}
interface Header { count: number; start: number; t: number; x: number; y: number; z: number; ground: number }
const REQUIRED = ["t_s", "x_m", "y_m", "z_m"];

function isLowSurrogate(n: number): boolean { return n >= 0xdc00 && n <= 0xdfff; }
function isHighSurrogate(n: number): boolean { return n >= 0xd800 && n <= 0xdbff; }

function utf8ChunkBytes(text: string, start: number, end: number): number {
  let bytes = 0;
  for (let i = start; i < end; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes++;
    else if (code < 0x800) bytes += 2;
    else if (isHighSurrogate(code) && isLowSurrogate(text.charCodeAt(i + 1))) bytes += 4;
    else if (!isLowSurrogate(code) || !isHighSurrogate(text.charCodeAt(i - 1))) bytes += 3;
  }
  return bytes;
}

async function nextTask(signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  signal?.throwIfAborted();
}

async function checkSize(text: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (text.length > MAX_LIDAR_CSV_BYTES) throw new Error("LiDAR CSV exceeds the 64 MiB evidence limit");
  // Every UTF-16 code unit encodes to at most three UTF-8 bytes; typical ASCII needs no second scan.
  if (text.length * 3 <= MAX_LIDAR_CSV_BYTES) return;
  let bytes = 0;
  for (let start = 0; start < text.length; start += 262_144) {
    bytes += utf8ChunkBytes(text, start, Math.min(text.length, start + 262_144));
    if (bytes > MAX_LIDAR_CSV_BYTES) throw new Error("LiDAR CSV exceeds the 64 MiB evidence limit");
    await nextTask(signal);
  }
}

function validHeader(columns: string[]): boolean {
  if (columns.length < 4 || columns.length > 5) return false;
  if (new Set(columns).size !== columns.length) return false;
  return REQUIRED.every((name) => columns.includes(name))
    && columns.every((name) => name === "ground" || REQUIRED.includes(name));
}

function parseHeader(text: string): Header {
  const newline = text.indexOf("\n");
  const end = newline < 0 ? text.length : newline;
  if (end > HEADER_LIMIT) throw new Error("LiDAR CSV header is missing or invalid");
  const columns = text.slice(0, end).replace(/^\uFEFF/, "").replace(/\r$/, "").split(",").map((s) => s.trim());
  if (!validHeader(columns)) throw new Error("LiDAR CSV requires t_s,x_m,y_m,z_m and optionally ground headers");
  const start = newline < 0 ? text.length : newline + 1;
  return { count: columns.length, start,
    t: columns.indexOf("t_s"), x: columns.indexOf("x_m"), y: columns.indexOf("y_m"),
    z: columns.indexOf("z_m"), ground: columns.indexOf("ground") };
}

function finiteValue(value: string): number | null {
  const trimmed = value.trim();
  if (!NUMBER.test(trimmed)) return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : null;
}

function groundLabel(cells: string[], index: number): boolean | null | undefined {
  if (index < 0) return null;
  const value = cells[index].trim();
  if (value === "1") return true;
  if (value === "0") return false;
  return undefined;
}

function parseRow(text: string, start: number, end: number, header: Header): LidarPoint | null {
  if (end - start > ROW_LIMIT) return null;
  const cells = text.slice(start, end).replace(/\r$/, "").split(",");
  if (cells.length !== header.count) return null;
  const t_s = finiteValue(cells[header.t]);
  if (t_s === null || t_s < 0) return null;
  const x_m = finiteValue(cells[header.x]), y_m = finiteValue(cells[header.y]), z_m = finiteValue(cells[header.z]);
  if (x_m === null || y_m === null || z_m === null) return null;
  const ground = groundLabel(cells, header.ground);
  if (ground === undefined) return null;
  return { t_s, x_m, y_m, z_m, ground };
}

function expand(range: LidarRange, value: number): void {
  range.min = Math.min(range.min, value);
  range.max = Math.max(range.max, value);
}

function include(data: LidarData, point: LidarPoint): void {
  const { t_s, x_m, y_m, z_m } = point;
  if (!data.bounds) {
    data.bounds = { t: { min: t_s, max: t_s }, x: { min: x_m, max: x_m },
      y: { min: y_m, max: y_m }, z: { min: z_m, max: z_m } };
  } else {
    expand(data.bounds.t, t_s); expand(data.bounds.x, x_m);
    expand(data.bounds.y, y_m); expand(data.bounds.z, z_m);
  }
  const index = data.validCount++;
  if (index % data.sampleStride !== 0) return;
  if (data.points.length === MAX_LIDAR_POINTS) {
    data.sampleStride *= 2;
    data.points = data.points.filter((_, i) => i % 2 === 0);
  }
  if (index % data.sampleStride === 0) data.points.push(point);
}

function shouldYield(count: number, started: number): boolean {
  return count >= YIELD_EVERY || (count % 128 === 0 && performance.now() - started >= 8);
}

/** Parse bounded text without splitting the whole capture; evenly thin valid rows over the complete run. */
export async function parseLidarCsv(text: string, signal?: AbortSignal): Promise<LidarData> {
  await checkSize(text, signal);
  const header = parseHeader(text);
  const data: LidarData = { points: [], validCount: 0, invalidCount: 0,
    sampleStride: 1, hasGroundLabel: header.ground >= 0, bounds: null };
  let start = header.start;
  let sinceYield = 0;
  let yieldedAt = performance.now();
  while (start < text.length) {
    signal?.throwIfAborted();
    const newline = text.indexOf("\n", start);
    const end = newline < 0 ? text.length : newline;
    const point = parseRow(text, start, end, header);
    if (point) include(data, point);
    else data.invalidCount++;
    start = newline < 0 ? text.length : newline + 1;
    if (shouldYield(++sinceYield, yieldedAt)) {
      sinceYield = 0;
      await nextTask(signal);
      yieldedAt = performance.now();
    }
  }
  return data;
}

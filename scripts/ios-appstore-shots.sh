#!/usr/bin/env bash
# Upload the six reviewed Omega Star iPhone screenshots to the guarded en-US ASC localization.
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SHOT_DIR="${1:-$ROOT/appstore}"
NODE="${NODE:-/opt/homebrew/bin/node}"
[[ -x "$NODE" ]] || NODE="$(command -v node)"
[[ -d "$SHOT_DIR" ]] || { echo "Screenshot directory not found: $SHOT_DIR" >&2; exit 2; }

"$NODE" --input-type=module - "$SHOT_DIR" <<'NODE'
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, basename, resolve } from 'node:path';

const SIGN_DIR = join(homedir(), '.config', 'exowatt-apple-signing');
const KEY_ID = readFileSync(join(SIGN_DIR, 'asc-key-id'), 'utf8').trim();
const ISSUER = readFileSync(join(SIGN_DIR, 'asc-issuer'), 'utf8').trim();
const PRIVATE_KEY = createPrivateKey(readFileSync(join(SIGN_DIR, `AuthKey_${KEY_ID}.p8`)));
const APP_ID = '0000000000';
const BUNDLE_ID = 'com.exowatt.omegastar';
const VERSION_ID = '06e86211-87b0-4e9d-8990-0a1b4d97d4a5';
const LOCALE = 'en-US';
const API = 'https://api.appstoreconnect.apple.com';
const SHOT_DIR = resolve(process.argv[2]);
const FILES = [
  '01-home.png',
  '02-procurement-dashboard.png',
  '03-hive-fresnel-lot.png',
  '04-docs-thermal-battery-spec.png',
  '05-drawer-open.png',
  '06-settings.png',
];
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const b64u = (value) => Buffer.from(value).toString('base64url');
let cachedJwt;
function jwt() {
  const now = Math.floor(Date.now() / 1000);
  if (cachedJwt && cachedJwt.exp - now > 120) return cachedJwt.value;
  const exp = now + 15 * 60;
  const header = b64u(JSON.stringify({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' }));
  const payload = b64u(JSON.stringify({ iss: ISSUER, iat: now, exp, aud: 'appstoreconnect-v1' }));
  const input = `${header}.${payload}`;
  const signature = sign('sha256', Buffer.from(input), { key: PRIVATE_KEY, dsaEncoding: 'ieee-p1363' });
  cachedJwt = { value: `${input}.${b64u(signature)}`, exp };
  return cachedJwt.value;
}
class ApiError extends Error {
  constructor(method, path, status, body) {
    const details = body?.errors?.map((error) => `${error.code || ''} ${error.title || ''}${error.detail ? `: ${error.detail}` : ''}`.trim()).join('; ') || '';
    super(`${method} ${path}: HTTP ${status}${details ? ` — ${details}` : ''}`);
    this.status = status;
  }
}
async function api(method, path, body = null) {
  const url = new URL(path.startsWith('http') ? path : API + path);
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${jwt()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25000),
  });
  const text = await response.text();
  let result = {};
  try { result = text ? JSON.parse(text) : {}; } catch { result = { message: text.slice(0, 300) }; }
  if (!response.ok) throw new ApiError(method, url.pathname, response.status, result);
  return result;
}
async function all(path) {
  const data = [];
  let result = await api('GET', path);
  for (;;) {
    if (Array.isArray(result.data)) data.push(...result.data);
    else if (result.data) data.push(result.data);
    if (!result.links?.next) return data;
    result = await api('GET', result.links.next);
  }
}
const rel = (type, id) => ({ data: { type, id } });
function stateOf(resource) { return resource?.attributes?.assetDeliveryState?.state || 'UNKNOWN'; }
function pngDimensions(buffer) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('Not a PNG');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}
function relationId(resource, name) { return resource?.relationships?.[name]?.data?.id || null; }
async function screenshotSet(localizationId, type) {
  return (await api('POST', '/v1/appScreenshotSets', {
    data: {
      type: 'appScreenshotSets',
      attributes: { screenshotDisplayType: type },
      relationships: { appStoreVersionLocalization: rel('appStoreVersionLocalizations', localizationId) },
    },
  })).data;
}
async function findSet(localizationId, type) {
  const sets = await all(`/v1/appStoreVersionLocalizations/${localizationId}/appScreenshotSets`);
  return sets.find((item) => item.attributes.screenshotDisplayType === type) || null;
}
async function chooseSet(localizationId) {
  const preferred = 'APP_IPHONE_69';
  let set = await findSet(localizationId, preferred);
  if (set) return { set, type: preferred };
  try {
    set = await screenshotSet(localizationId, preferred);
    return { set, type: preferred };
  } catch (error) {
    // Duplicate creation can race another upload; re-read before selecting the legacy size.
    set = await findSet(localizationId, preferred);
    if (set) return { set, type: preferred };
    const rejectedDisplayType = [400, 422].includes(error.status)
      || (error.status === 409 && /screenshotDisplayType/i.test(error.message) && /not a valid value/i.test(error.message));
    if (!rejectedDisplayType) throw error;
    console.error(`ASC rejected ${preferred}: ${error.message}; trying APP_IPHONE_67 for the same 1320x2868 assets.`);
  }
  set = await findSet(localizationId, 'APP_IPHONE_67');
  if (set) return { set, type: 'APP_IPHONE_67' };
  return { set: await screenshotSet(localizationId, 'APP_IPHONE_67'), type: 'APP_IPHONE_67' };
}
async function main() {
  const files = [];
  for (const name of FILES) {
    const path = join(SHOT_DIR, name);
    const bytes = await readFile(path);
    const size = pngDimensions(bytes);
    if (size.width !== 1320 || size.height !== 2868) throw new Error(`${name}: expected 1320x2868 PNG, got ${size.width}x${size.height}`);
    files.push({ name, path, bytes, md5: createHash('md5').update(bytes).digest('hex') });
  }

  const versions = await all(`/v1/apps/${APP_ID}/appStoreVersions`);
  const version = versions.find((item) => item.id === VERSION_ID);
  if (version?.attributes?.platform !== 'IOS') throw new Error('Version guard failed: refusing a version not attached to the expected iOS app');
  const localizations = await all(`/v1/appStoreVersions/${VERSION_ID}/appStoreVersionLocalizations`);
  const localization = localizations.find((item) => item.attributes.locale === LOCALE);
  if (!localization) throw new Error(`Version has no ${LOCALE} App Store localization`);
  const localizationId = localization.id;
  const app = (await api('GET', `/v1/apps/${APP_ID}`)).data;
  if (app?.attributes?.bundleId !== BUNDLE_ID) throw new Error('App guard failed: refusing to modify a different bundle');

  const { set, type } = await chooseSet(localizationId);
  console.log(`Using screenshot set ${set.id} (${type}) for ${LOCALE}.`);

  // Replace only the selected device-size set, as requested.
  const oldShots = await all(`/v1/appScreenshotSets/${set.id}/appScreenshots`);
  for (const old of oldShots) await api('DELETE', `/v1/appScreenshots/${old.id}`);
  console.log(`Deleted ${oldShots.length} old screenshot(s) from the selected set.`);

  const uploaded = [];
  for (const file of files) {
    const created = (await api('POST', '/v1/appScreenshots', {
      data: {
        type: 'appScreenshots',
        attributes: { fileName: basename(file.name), fileSize: file.bytes.length },
        relationships: { appScreenshotSet: rel('appScreenshotSets', set.id) },
      },
    })).data;
    const operations = created.attributes?.uploadOperations || [];
    if (!operations.length) throw new Error(`${file.name}: ASC returned no uploadOperations`);
    for (const op of operations) {
      if (op.method !== 'PUT') throw new Error(`${file.name}: unexpected upload method ${op.method}`);
      const offset = Number(op.offset || 0);
      const length = Number(op.length || (file.bytes.length - offset));
      const chunk = file.bytes.subarray(offset, offset + length);
      if (chunk.length !== length) throw new Error(`${file.name}: invalid upload byte range ${offset}+${length}`);
      const headers = Object.fromEntries((op.requestHeaders || []).map((header) => [header.name, header.value]));
      const result = await fetch(op.url, { method: op.method, headers, body: chunk, signal: AbortSignal.timeout(120000) });
      if (!result.ok) throw new Error(`${file.name}: asset upload HTTP ${result.status}: ${(await result.text()).slice(0, 300)}`);
    }
    await api('PATCH', `/v1/appScreenshots/${created.id}`, {
      data: { type: 'appScreenshots', id: created.id, attributes: { uploaded: true, sourceFileChecksum: file.md5 } },
    });
    console.log(`Uploaded ${file.name} (${created.id}); waiting for asset delivery.`);
    const deadline = Date.now() + 10 * 60_000;
    let state = 'UNKNOWN';
    for (;;) {
      const fresh = (await api('GET', `/v1/appScreenshots/${created.id}`)).data;
      state = stateOf(fresh);
      if (state === 'COMPLETE') break;
      if (state === 'FAILED' || state === 'INVALID') throw new Error(`${file.name}: ASC asset delivery ${state}`);
      if (Date.now() >= deadline) throw new Error(`${file.name}: ASC asset delivery timed out at ${state}`);
      await sleep(10000);
    }
    uploaded.push({ id: created.id, fileName: file.name, state });
  }

  const verified = await all(`/v1/appScreenshotSets/${set.id}/appScreenshots`);
  const result = FILES.map((name) => {
    const local = files.find((file) => file.name === name);
    const item = verified.find((shot) => shot.attributes.fileName === name);
    // ASC accepts `uploaded: true` on PATCH but omits that write-only flag from GET.
    // Verify the persisted checksum and completed asset-delivery state instead.
    if (!item || item.attributes.sourceFileChecksum !== local.md5 || stateOf(item) !== 'COMPLETE') throw new Error(`GET verification failed for ${name}`);
    return { id: item.id, fileName: name, state: stateOf(item), checksumVerified: true };
  });
  if (result.length !== FILES.length || verified.length !== FILES.length) throw new Error(`Expected exactly ${FILES.length} screenshots in set; found ${verified.length}`);
  console.log(JSON.stringify({ appId: APP_ID, bundleId: BUNDLE_ID, appStoreVersionId: VERSION_ID, localizationId, locale: LOCALE, appScreenshotSetId: set.id, screenshotDisplayType: type, screenshots: result }, null, 2));
}
main().catch((error) => {
  console.error(`ios-appstore-shots: ${error.stack || error.message || String(error)}`);
  process.exitCode = 1;
});
NODE

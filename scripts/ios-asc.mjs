#!/opt/homebrew/bin/node
// Narrow Omega Star App Store Connect release helper. All credentials and contact data are
// loaded from private runtime files; never log key material or the beta-review phone number.
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const HOME = homedir();
const SIGNING_DIR = process.env.OMEGA_IOS_SIGNING_DIR || join(HOME, '.config', 'exowatt-apple-signing');
const KEY_ID = readFileSync(join(SIGNING_DIR, 'asc-key-id'), 'utf8').trim();
const ISSUER = readFileSync(join(SIGNING_DIR, 'asc-issuer'), 'utf8').trim();
const PRIVATE_KEY = createPrivateKey(readFileSync(join(SIGNING_DIR, `AuthKey_${KEY_ID}.p8`)));
const APP_ID = process.env.OMEGA_IOS_ASC_APP_ID || '0000000000';
const VERSION_ID = process.env.OMEGA_IOS_ASC_VERSION_ID || '00000000-0000-0000-0000-000000000000';
const BUNDLE_ID = 'com.exowatt.omegastar';
const API = 'https://api.appstoreconnect.apple.com';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
    const details = body?.errors?.map((item) => `${item.code || ''} ${item.title || ''}`.trim()).join('; ') || '';
    super(`${method} ${path}: HTTP ${status}${details ? ` — ${details}` : ''}`);
    this.status = status;
  }
}
async function api(method, path, body = null, query = {}) {
  const url = new URL(path.startsWith('http') ? path : API + path);
  for (const [key, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(key, String(value));
  let response;
  for (let attempt = 0; ; attempt++) {
    try {
      response = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${jwt()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(25000),
      });
    } catch (error) {
      if (attempt < 3) { await sleep(2000 * (attempt + 1)); continue; }
      throw error;
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 3) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    break;
  }
  const text = await response.text();
  let result = {};
  try { result = text ? JSON.parse(text) : {}; } catch { result = {}; }
  if (!response.ok) throw new ApiError(method, url.pathname, response.status, result);
  return result;
}
async function all(path, query = {}) {
  const items = [];
  let response = await api('GET', path, null, { limit: 200, ...query });
  for (;;) {
    if (Array.isArray(response.data)) items.push(...response.data);
    else if (response.data) items.push(response.data);
    if (!response.links?.next) return items;
    response = await api('GET', response.links.next);
  }
}
async function optional(path) {
  try { return await api('GET', path); }
  catch (error) { if (error.status === 404) return null; throw error; }
}
const rel = (type, id) => ({ data: { type, id } });
function requireVersion(value) {
  if (!/^\d+\.\d+\.\d+$/.test(value || '')) throw new Error(`Invalid app version: ${value || '(empty)'}`);
}
function requireBuildNumber(value) {
  if (!/^\d+$/.test(String(value || '')) || Number(value) < 1) throw new Error(`Invalid iOS build number: ${value || '(empty)'}`);
}
async function verifyApp() {
  const app = (await api('GET', `/v1/apps/${APP_ID}`)).data;
  if (app.attributes.bundleId !== BUNDLE_ID || app.attributes.name !== 'Omega Star by Exowatt') {
    throw new Error('ASC app guard failed; refusing to modify a different app');
  }
  return app;
}
async function buildsForVersion(version) {
  const response = await api('GET', '/v1/builds', null, { 'filter[app]': APP_ID, sort: '-uploadedDate', limit: 200, include: 'preReleaseVersion' });
  const data = Array.isArray(response.data) ? response.data : [];
  const preReleaseVersions = new Map((response.included || [])
    .filter((item) => item.type === 'preReleaseVersions')
    .map((item) => [item.id, item.attributes.version]));
  return data.filter((item) => {
    const id = item.relationships?.preReleaseVersion?.data?.id;
    return preReleaseVersions.get(id) === version;
  });
}
async function nextBuildNumber(version, baseline) {
  requireVersion(version);
  requireBuildNumber(baseline);
  await verifyApp();
  const builds = await buildsForVersion(version);
  const maximum = builds.reduce((value, item) => Math.max(value, Number(item.attributes.version) || 0), 0);
  return Math.max(Number(baseline), maximum + 1);
}
async function assertBuildNumber(version, buildNumber, baseline) {
  const expected = await nextBuildNumber(version, baseline);
  requireBuildNumber(buildNumber);
  if (Number(buildNumber) < expected) throw new Error(`Build number ${buildNumber} is not monotonic; the next available build number is ${expected}`);
}
async function alignVersion(version) {
  requireVersion(version);
  await verifyApp();
  const ownedVersions = await all(`/v1/apps/${APP_ID}/appStoreVersions`);
  let record = ownedVersions.find((item) => item.id === VERSION_ID);
  if (!record || record.attributes.platform !== 'IOS') {
    throw new Error('ASC version-record guard failed; refusing to modify a different app version');
  }
  if (record.attributes.versionString !== version) {
    if (record.attributes.appStoreState !== 'PREPARE_FOR_SUBMISSION') {
      throw new Error(`ASC version record is ${record.attributes.appStoreState}; refusing version change`);
    }
    await api('PATCH', `/v1/appStoreVersions/${VERSION_ID}`, {
      data: { type: 'appStoreVersions', id: VERSION_ID, attributes: { versionString: version } },
    });
    record = (await all(`/v1/apps/${APP_ID}/appStoreVersions`)).find((item) => item.id === VERSION_ID);
  }
  if (record?.attributes.versionString !== version) throw new Error('ASC versionString did not verify');
  console.log(JSON.stringify({ appId: APP_ID, versionRecordId: VERSION_ID, versionString: record.attributes.versionString, state: record.attributes.appStoreState }));
}
async function waitValid(version, buildNumber, timeoutMinutes = 60) {
  requireVersion(version);
  requireBuildNumber(buildNumber);
  const deadline = Date.now() + timeoutMinutes * 60_000;
  let last = '';
  for (;;) {
    const response = await api('GET', '/v1/builds', null, {
      'filter[app]': APP_ID,
      'filter[version]': String(buildNumber),
      sort: '-uploadedDate',
      limit: 20,
      include: 'preReleaseVersion',
    });
    const data = Array.isArray(response.data) ? response.data : [];
    const preReleaseVersions = new Map((response.included || [])
      .filter((item) => item.type === 'preReleaseVersions')
      .map((item) => [item.id, item.attributes.version]));
    let build = data.find((item) => {
      if (String(item.attributes.version) !== String(buildNumber)) return false;
      const preReleaseId = item.relationships?.preReleaseVersion?.data?.id;
      return !preReleaseVersions.has(preReleaseId) || preReleaseVersions.get(preReleaseId) === version;
    });
    if (build) {
      const preReleaseId = build.relationships?.preReleaseVersion?.data?.id;
      if (preReleaseId && preReleaseVersions.has(preReleaseId) && preReleaseVersions.get(preReleaseId) !== version) build = null;
    }
    const state = build?.attributes?.processingState || 'NOT_YET_VISIBLE';
    if (state !== last) { console.error(`ASC build ${buildNumber}: ${state}`); last = state; }
    if (state === 'FAILED' || state === 'INVALID') throw new Error(`ASC build ${buildNumber} processing ${state}`);
    if (state === 'VALID') {
      if (build.attributes.usesNonExemptEncryption !== false) {
        await api('PATCH', `/v1/builds/${build.id}`, {
          data: { type: 'builds', id: build.id, attributes: { usesNonExemptEncryption: false } },
        });
      }
      const fresh = (await api('GET', `/v1/builds/${build.id}`)).data;
      if (fresh.attributes.processingState !== 'VALID' || fresh.attributes.usesNonExemptEncryption !== false) {
        throw new Error('ASC build state or export-compliance flag did not verify');
      }
      console.log(JSON.stringify({ appId: APP_ID, buildId: build.id, version, buildNumber: String(buildNumber), processingState: fresh.attributes.processingState, usesNonExemptEncryption: fresh.attributes.usesNonExemptEncryption }));
      return build.id;
    }
    if (Date.now() >= deadline) throw new Error(`ASC build ${buildNumber} did not reach VALID within ${timeoutMinutes} minutes`);
    await sleep(60_000);
  }
}
function normalizePhone(input) {
  const text = String(input || '').trim();
  const digits = text.replace(/\D/g, '');
  const normalized = text.startsWith('+') ? `+${digits}` : (digits.length === 10 ? `+1${digits}` : `+${digits}`);
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) throw new Error('Beta review contact file does not contain a valid phone number');
  return normalized;
}
async function findOrCreateGroup(name, internal) {
  const matches = await all('/v1/betaGroups', { 'filter[app]': APP_ID, 'filter[name]': name });
  let group = matches.find((item) => item.attributes.name === name) || null;
  if (group && group.attributes.isInternalGroup !== internal) throw new Error(`Beta group ${name} has the wrong internal/external type`);
  if (!group) {
    group = (await api('POST', '/v1/betaGroups', {
      data: { type: 'betaGroups', attributes: { name, isInternalGroup: internal, hasAccessToAllBuilds: false }, relationships: { app: rel('apps', APP_ID) } },
    })).data;
  }
  // ASC may return null for a restricted group whose all-builds flag is unset; only true grants
  // blanket build access. Changing this attribute on an existing group is rejected by the API.
  if (!internal && group.attributes.hasAccessToAllBuilds === true) {
    throw new Error(`External beta group ${name} has access to all builds; refusing to expose a build`);
  }
  return group;
}
async function testers(groupId) {
  return all(`/v1/betaGroups/${groupId}/betaTesters`);
}
async function addTester(groupId, email, firstName, lastName) {
  let members = await testers(groupId);
  let member = members.find((item) => item.attributes.email?.toLowerCase() === email.toLowerCase());
  if (member) return member;
  try {
    member = (await api('POST', '/v1/betaTesters', {
      data: { type: 'betaTesters', attributes: { email, firstName, lastName }, relationships: { betaGroups: { data: [rel('betaGroups', groupId).data] } } },
    })).data;
  } catch (error) {
    if (error.status !== 409) throw error;
    const existing = await all('/v1/betaTesters', { 'filter[email]': email });
    if (!existing.length) throw error;
    await api('POST', `/v1/betaGroups/${groupId}/relationships/betaTesters`, { data: [rel('betaTesters', existing[0].id).data] });
  }
  members = await testers(groupId);
  member = members.find((item) => item.attributes.email?.toLowerCase() === email.toLowerCase());
  if (!member) throw new Error(`Tester ${email} did not appear in beta group after add`);
  return member;
}
async function inviteTester(groupId, tester) {
  let current = (await testers(groupId)).find((item) => item.id === tester.id);
  if (current?.attributes.state && current.attributes.state !== 'NOT_INVITED') return current;
  try {
    await api('POST', '/v1/betaTesterInvitations', {
      data: {
        type: 'betaTesterInvitations',
        relationships: { betaTester: rel('betaTesters', tester.id), app: rel('apps', APP_ID) },
      },
    });
  } catch (error) {
    if (error.status !== 409) throw error;
  }
  for (let attempt = 0; attempt < 60; attempt++) {
    current = (await testers(groupId)).find((item) => item.id === tester.id);
    if (current?.attributes.state && current.attributes.state !== 'NOT_INVITED') return current;
    await sleep(5000);
  }
  throw new Error('Beta tester invitation state did not update within five minutes');
}
async function attachBuild(group, buildId) {
  let linked = await all(`/v1/betaGroups/${group.id}/builds`);
  if (!linked.some((item) => item.id === buildId) && !group.attributes.hasAccessToAllBuilds) {
    // A build that just turned VALID 404s here until its internal beta state is ready (READY_FOR_BETA_TESTING or IN_BETA_TESTING).
    for (let wait = 0; wait < 60; wait++) {
      const detail = await api('GET', `/v1/builds/${buildId}/buildBetaDetail`).catch(() => null);
      if (['READY_FOR_BETA_TESTING', 'IN_BETA_TESTING'].includes(detail?.data?.attributes?.internalBuildState)) break;
      await sleep(15000);
    }
    for (let attempt = 0; ; attempt++) {
      try {
        await api('POST', `/v1/betaGroups/${group.id}/relationships/builds`, { data: [rel('builds', buildId).data] });
        break;
      } catch (error) {
        if (error.status !== 404 || attempt >= 12) throw error;
        await sleep(15000);
      }
    }
    linked = await all(`/v1/betaGroups/${group.id}/builds`);
  }
  if (!linked.some((item) => item.id === buildId)) throw new Error(`Build did not verify in beta group ${group.attributes.name}`);
}
async function upsertBetaAppReviewDetail(contactFile) {
  const contact = JSON.parse(readFileSync(contactFile, 'utf8'));
  const phone = normalizePhone(contact.phone);
  const attributes = {
    contactFirstName: 'Felipe',
    contactLastName: 'Arce',
    contactEmail: 'farce@exowatt.com',
    contactPhone: phone,
    demoAccountRequired: false,
    notes: "Internal enterprise app, office-network only; use 'Explore a demo workspace' on the sign-in screen.",
  };
  const current = await optional(`/v1/apps/${APP_ID}/betaAppReviewDetail`);
  let detail;
  if (current?.data) {
    detail = current.data;
    await api('PATCH', `/v1/betaAppReviewDetails/${detail.id}`, { data: { type: 'betaAppReviewDetails', id: detail.id, attributes } });
  } else {
    detail = (await api('POST', '/v1/betaAppReviewDetails', {
      data: { type: 'betaAppReviewDetails', attributes, relationships: { app: rel('apps', APP_ID) } },
    })).data;
  }
  const verified = (await api('GET', `/v1/apps/${APP_ID}/betaAppReviewDetail`)).data;
  for (const [key, value] of Object.entries(attributes)) {
    if (verified.attributes[key] !== value) throw new Error(`Beta app review detail ${key} did not verify`);
  }
  return verified.id;
}
async function upsertAppLocalization() {
  const locale = 'en-US';
  const attributes = {
    feedbackEmail: 'farce@exowatt.com',
    description: "Omega Star is Exowatt's internal workspace for the ExoDyne product lifecycle. Sign in with your Exowatt account on the corporate network, or choose 'Explore a demo workspace' to try the offline sample.",
  };
  const localizations = await all(`/v1/apps/${APP_ID}/betaAppLocalizations`);
  let localization = localizations.find((item) => item.attributes.locale === locale);
  if (localization) {
    await api('PATCH', `/v1/betaAppLocalizations/${localization.id}`, { data: { type: 'betaAppLocalizations', id: localization.id, attributes } });
  } else {
    localization = (await api('POST', '/v1/betaAppLocalizations', {
      data: { type: 'betaAppLocalizations', attributes: { locale, ...attributes }, relationships: { app: rel('apps', APP_ID) } },
    })).data;
  }
  const verified = (await all(`/v1/apps/${APP_ID}/betaAppLocalizations`)).find((item) => item.attributes.locale === locale);
  if (!verified || Object.entries(attributes).some(([key, value]) => verified.attributes[key] !== value)) throw new Error('Beta app localization did not verify');
  return verified.id;
}
async function upsertBuildLocalization(buildId, buildNumber) {
  const locale = 'en-US';
  const whatsNew = String(buildNumber) === '1'
    ? 'First TestFlight build of Omega Star for iPhone: the full workspace adapted for phones, Google sign-in with your Exowatt account, camera capture, on-device dictation, Folio docs, and an offline demo workspace.'
    : 'Mobile refinements: centered sign-in with clearer demo-workspace copy, mobile-appropriate controls, and an opaque Settings view. Includes on-device dictation, Folio docs, and the offline demo workspace.';
  const localizations = await all(`/v1/builds/${buildId}/betaBuildLocalizations`);
  let localization = localizations.find((item) => item.attributes.locale === locale);
  if (localization) {
    await api('PATCH', `/v1/betaBuildLocalizations/${localization.id}`, { data: { type: 'betaBuildLocalizations', id: localization.id, attributes: { whatsNew } } });
  } else {
    localization = (await api('POST', '/v1/betaBuildLocalizations', {
      data: { type: 'betaBuildLocalizations', attributes: { locale, whatsNew }, relationships: { build: rel('builds', buildId) } },
    })).data;
  }
  const verified = (await all(`/v1/builds/${buildId}/betaBuildLocalizations`)).find((item) => item.attributes.locale === locale);
  if (verified?.attributes.whatsNew !== whatsNew) throw new Error('Beta build localization did not verify');
}
async function setupTestFlight(version, buildNumber, contactFile) {
  await verifyApp();
  requireVersion(version);
  requireBuildNumber(buildNumber);
  if (!contactFile) throw new Error('OMEGA_IOS_REVIEW_CONTACT_FILE must point to the transient review-contact JSON');
  const buildId = await waitValid(version, buildNumber, 60);
  const internalGroup = await findOrCreateGroup('Exowatt', true);
  const externalGroup = await findOrCreateGroup('Exowatt testers', false);
  const internalUsers = await all('/v1/users', { 'filter[username]': 'farce@exowatt.com' });
  const internalUser = internalUsers.find((item) => item.attributes.username?.toLowerCase() === 'farce@exowatt.com');
  if (!internalUser) throw new Error('Required internal ASC user farce@exowatt.com is not present in /v1/users');
  let internalMember = (await testers(internalGroup.id)).find((item) => item.relationships?.user?.data?.id === internalUser.id || item.attributes.email?.toLowerCase() === 'farce@exowatt.com');
  if (!internalMember) {
    try {
      internalMember = (await api('POST', '/v1/betaTesters', {
        data: { type: 'betaTesters', attributes: { email: internalUser.attributes.username, firstName: internalUser.attributes.firstName, lastName: internalUser.attributes.lastName }, relationships: { betaGroups: { data: [rel('betaGroups', internalGroup.id).data] } } },
      })).data;
    } catch (error) {
      if (error.status !== 409) throw error;
      const existing = await all('/v1/betaTesters', { 'filter[email]': 'farce@exowatt.com' });
      if (!existing.length) throw error;
      await api('POST', `/v1/betaGroups/${internalGroup.id}/relationships/betaTesters`, { data: [rel('betaTesters', existing[0].id).data] });
    }
  }
  internalMember = (await testers(internalGroup.id)).find((item) => item.attributes.email?.toLowerCase() === 'farce@exowatt.com');
  if (!internalMember) throw new Error('Internal beta tester membership did not verify');
  internalMember = await inviteTester(internalGroup.id, internalMember);
  await addTester(externalGroup.id, 'farceriv@gmail.com', 'Felipe', 'Arce');
  await attachBuild(internalGroup, buildId);
  const reviewDetailId = await upsertBetaAppReviewDetail(contactFile);
  const appLocalizationId = await upsertAppLocalization();
  await upsertBuildLocalization(buildId, buildNumber);
  const verifiedBuild = (await api('GET', `/v1/builds/${buildId}`)).data;
  const [internalBuilds, externalBuilds, externalTesters, reviewCheck, appLocalizationCheck, buildLocalizationCheck, storeBuild, reviewSubmission] = await Promise.all([
    all(`/v1/betaGroups/${internalGroup.id}/builds`),
    all(`/v1/betaGroups/${externalGroup.id}/builds`),
    testers(externalGroup.id),
    api('GET', `/v1/apps/${APP_ID}/betaAppReviewDetail`),
    all(`/v1/apps/${APP_ID}/betaAppLocalizations`),
    all(`/v1/builds/${buildId}/betaBuildLocalizations`),
    optional(`/v1/appStoreVersions/${VERSION_ID}/build`),
    optional(`/v1/builds/${buildId}/betaAppReviewSubmission`),
  ]);
  const invitedTester = externalTesters.find((item) => item.attributes.email?.toLowerCase() === 'farceriv@gmail.com');
  const isBuildOne = String(buildNumber) === '1';
  if (verifiedBuild.attributes.processingState !== 'VALID' || verifiedBuild.attributes.usesNonExemptEncryption !== false) throw new Error('Final ASC build verification failed');
  if (!internalBuilds.some((item) => item.id === buildId)) throw new Error('Build was not present in internal beta group Exowatt');
  if (externalGroup.attributes.hasAccessToAllBuilds === true) throw new Error('External beta group has blanket access; refusing release verification');
  if (isBuildOne && (externalBuilds.length !== 0 || externalBuilds.some((item) => item.id === buildId))) throw new Error('Build 1 must remain absent from the external beta group');
  if (!invitedTester) throw new Error('External beta tester did not appear in group');
  if (isBuildOne && reviewSubmission?.data) throw new Error('Build 1 must not have a Beta App Review submission');
  if (isBuildOne && storeBuild?.data?.id === buildId) throw new Error('Build 1 must not be attached to the App Store version');
  if (!reviewCheck.data?.id || reviewCheck.data.id !== reviewDetailId) throw new Error('Beta review detail did not verify');
  if (!appLocalizationCheck.some((item) => item.id === appLocalizationId)) throw new Error('Beta app localization did not verify');
  if (!buildLocalizationCheck.some((item) => item.attributes.locale === 'en-US')) throw new Error('Beta build localization did not verify');
  console.log(JSON.stringify({
    appId: APP_ID,
    versionRecordId: VERSION_ID,
    version,
    buildNumber: String(buildNumber),
    buildId,
    processingState: verifiedBuild.attributes.processingState,
    usesNonExemptEncryption: verifiedBuild.attributes.usesNonExemptEncryption,
    groups: [
      { id: internalGroup.id, name: internalGroup.attributes.name, internal: true, buildAttached: internalBuilds.some((item) => item.id === buildId), testerEmail: 'farce@exowatt.com', testerState: internalMember.attributes.state || 'ACTIVE' },
      { id: externalGroup.id, name: externalGroup.attributes.name, internal: false, buildAttached: externalBuilds.some((item) => item.id === buildId), testerEmail: 'farceriv@gmail.com', testerState: invitedTester.attributes.state || 'NOT_INVITED', inviteType: invitedTester.attributes.inviteType || null },
    ],
    betaAppReviewDetailId: reviewDetailId,
    betaAppLocalizationId: appLocalizationId,
    betaReviewSubmissionId: reviewSubmission?.data?.id || null,
    betaReviewState: reviewSubmission?.data?.attributes?.betaReviewState || 'NOT_SUBMITTED',
    storeVersionBuildLinked: storeBuild?.data?.id === buildId,
  }));
}
async function appStoreVersionRecord(version) {
  const record = (await all(`/v1/apps/${APP_ID}/appStoreVersions`)).find((item) => item.id === VERSION_ID);
  if (!record || record.attributes.platform !== 'IOS' || record.attributes.versionString !== version) {
    throw new Error('ASC App Store version guard failed; refusing to link a build to a different version');
  }
  return record;
}
async function linkBuildToAppStoreVersion(version, buildId) {
  const record = await appStoreVersionRecord(version);
  if (record.attributes.appStoreState !== 'PREPARE_FOR_SUBMISSION') {
    throw new Error(`App Store version is ${record.attributes.appStoreState}; refusing to link or submit it`);
  }
  let current = await optional(`/v1/appStoreVersions/${VERSION_ID}/build`);
  if (current?.data && current.data.id !== buildId) throw new Error('App Store version already references a different build; refusing to overwrite');
  if (!current?.data) {
    await api('PATCH', `/v1/appStoreVersions/${VERSION_ID}/relationships/build`, { data: rel('builds', buildId).data });
  }
  current = await optional(`/v1/appStoreVersions/${VERSION_ID}/build`);
  if (current?.data?.id !== buildId) throw new Error('App Store version build relationship did not verify');
  return { record, build: current.data };
}
async function ensureBetaReviewSubmission(buildId) {
  let current = await optional(`/v1/builds/${buildId}/betaAppReviewSubmission`);
  if (!current?.data) {
    await api('POST', '/v1/betaAppReviewSubmissions', {
      data: { type: 'betaAppReviewSubmissions', relationships: { build: rel('builds', buildId) } },
    });
  }
  for (let attempt = 0; attempt < 12; attempt++) {
    current = await optional(`/v1/builds/${buildId}/betaAppReviewSubmission`);
    const state = current?.data?.attributes?.betaReviewState;
    if (current?.data?.id && state) return current.data;
    await sleep(5000);
  }
  throw new Error('Beta App Review submission did not appear with a state within one minute');
}
async function promoteTestFlight(version, buildNumber) {
  await verifyApp();
  requireVersion(version);
  requireBuildNumber(buildNumber);
  if (Number(buildNumber) <= 1) throw new Error('Promotion is only available for build 2 or later');
  const buildId = await waitValid(version, buildNumber, 60);
  const internalGroup = await findOrCreateGroup('Exowatt', true);
  const externalGroup = await findOrCreateGroup('Exowatt testers', false);
  await attachBuild(internalGroup, buildId);
  await attachBuild(externalGroup, buildId);
  let externalTester = await addTester(externalGroup.id, 'farceriv@gmail.com', 'Felipe', 'Arce');
  const reviewDetail = (await api('GET', `/v1/apps/${APP_ID}/betaAppReviewDetail`)).data;
  const appLocalization = (await all(`/v1/apps/${APP_ID}/betaAppLocalizations`)).find((item) => item.attributes.locale === 'en-US');
  const buildLocalization = (await all(`/v1/builds/${buildId}/betaBuildLocalizations`)).find((item) => item.attributes.locale === 'en-US');
  if (!reviewDetail?.attributes || reviewDetail.attributes.demoAccountRequired !== false || !appLocalization || !buildLocalization) {
    throw new Error('Beta App Review metadata/localization is incomplete');
  }
  const submission = await ensureBetaReviewSubmission(buildId);
  const reviewState = submission.attributes.betaReviewState;
  if (!['WAITING_FOR_REVIEW', 'IN_REVIEW', 'APPROVED'].includes(reviewState)) {
    throw new Error(`Unexpected Beta App Review state: ${reviewState}`);
  }
  const linked = await linkBuildToAppStoreVersion(version, buildId);
  if (reviewState === 'APPROVED') externalTester = await inviteTester(externalGroup.id, externalTester);
  const [internalBuilds, externalBuilds, storeBuild] = await Promise.all([
    all(`/v1/betaGroups/${internalGroup.id}/builds`),
    all(`/v1/betaGroups/${externalGroup.id}/builds`),
    optional(`/v1/appStoreVersions/${VERSION_ID}/build`),
  ]);
  if (!internalBuilds.some((item) => item.id === buildId) || !externalBuilds.some((item) => item.id === buildId)) throw new Error('Build 2 did not verify in both beta groups');
  if (storeBuild?.data?.id !== buildId || linked.build.id !== buildId) throw new Error('Build 2 did not verify on the App Store version');
  if (linked.record.attributes.appStoreState !== 'PREPARE_FOR_SUBMISSION') throw new Error('App Store version left draft state; refusing further action');
  console.log(JSON.stringify({
    appId: APP_ID,
    versionRecordId: VERSION_ID,
    version,
    buildNumber: String(buildNumber),
    buildId,
    processingState: 'VALID',
    groups: [
      { id: internalGroup.id, name: internalGroup.attributes.name, internal: true, buildAttached: true },
      { id: externalGroup.id, name: externalGroup.attributes.name, internal: false, buildAttached: true },
    ],
    betaReviewSubmissionId: submission.id,
    betaReviewState: reviewState,
    externalTesterState: externalTester.attributes.state || 'NOT_INVITED',
    storeVersionBuildId: storeBuild.data.id,
    appStoreState: linked.record.attributes.appStoreState,
    appStoreVersionSubmittedForReview: false,
  }));
}
async function inviteExternalTester(version, buildNumber) {
  await verifyApp();
  requireVersion(version);
  requireBuildNumber(buildNumber);
  if (Number(buildNumber) <= 1) throw new Error('External invite is only available for build 2 or later');
  const buildId = await waitValid(version, buildNumber, 60);
  const submission = await optional(`/v1/builds/${buildId}/betaAppReviewSubmission`);
  const reviewState = submission?.data?.attributes?.betaReviewState || 'NOT_SUBMITTED';
  if (reviewState !== 'APPROVED') {
    console.log(JSON.stringify({ buildId, betaReviewState: reviewState, externalInvitation: 'deferred_until_approved' }));
    return;
  }
  const group = await findOrCreateGroup('Exowatt testers', false);
  const groupBuilds = await all(`/v1/betaGroups/${group.id}/builds`);
  if (!groupBuilds.some((item) => item.id === buildId)) throw new Error('Approved build is not attached to the external beta group');
  const tester = await addTester(group.id, 'farceriv@gmail.com', 'Felipe', 'Arce');
  const invited = await inviteTester(group.id, tester);
  if (!['INVITED', 'ACCEPTED'].includes(invited.attributes.state)) throw new Error('External tester invitation did not verify after Beta App Review approval');
  console.log(JSON.stringify({ buildId, betaReviewState: reviewState, externalTesterState: invited.attributes.state, groupId: group.id }));
}
const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'align-version') await alignVersion(args[0]);
  else if (command === 'next-build-number') console.log(await nextBuildNumber(args[0], args[1]));
  else if (command === 'assert-build-number') await assertBuildNumber(args[0], args[1], args[2]);
  else if (command === 'setup-testflight') await setupTestFlight(args[0], args[1], args[2]);
  else if (command === 'promote-testflight') await promoteTestFlight(args[0], args[1]);
  else if (command === 'invite-external') await inviteExternalTester(args[0], args[1]);
  else {
    console.error('usage: ios-asc.mjs align-version VERSION | next-build-number VERSION BASELINE | assert-build-number VERSION BUILD_NUMBER BASELINE | setup-testflight VERSION BUILD_NUMBER REVIEW_CONTACT_FILE | promote-testflight VERSION BUILD_NUMBER | invite-external VERSION BUILD_NUMBER');
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`ios-asc: ${error.stack || error.message || String(error)}`);
  process.exitCode = 1;
}

delete 0;

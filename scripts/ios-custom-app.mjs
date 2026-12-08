// Omega Star custom-app resubmission helper (ASC API). Usage on the mini:
//   node custom-app.mjs prepare <buildNumber> <notes.txt>   update the review notes + attach the build (no submit)
//   node custom-app.mjs attach <file.mp4>                   App Review attachment (reserve, upload, commit)
//   node custom-app.mjs notes <notes.txt>                   update the review notes only
//   node custom-app.mjs status                               version / build / submission state
//   node custom-app.mjs submit                               submit the version for review (only after the Private switch)
import fs from "node:fs"; import crypto from "node:crypto";
const d = process.env.HOME + "/.config/exowatt-apple-signing/";
const kid = fs.readFileSync(d + "asc-key-id", "utf8").trim(), iss = fs.readFileSync(d + "asc-issuer", "utf8").trim(), key = fs.readFileSync(d + "AuthKey_XXXXXXXXXX.p8");
const APP = "0000000000", V = process.env.OMEGA_IOS_ASC_VERSION_ID || "00000000-0000-0000-0000-000000000000", RD = process.env.OMEGA_IOS_ASC_REVIEW_DETAIL_ID || "00000000-0000-0000-0000-000000000000";
function tok() { const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"); const now = Math.floor(Date.now() / 1000);
  const h = b({ alg: "ES256", kid, typ: "JWT" }), p = b({ iss, iat: now, exp: now + 900, aud: "appstoreconnect-v1" });
  return h + "." + p + "." + crypto.sign("sha256", Buffer.from(h + "." + p), { key, dsaEncoding: "ieee-p1363" }).toString("base64url"); }
async function api(m, path, body) { const r = await fetch("https://api.appstoreconnect.apple.com" + path, { method: m, headers: { Authorization: "Bearer " + tok(), "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); const j = t ? JSON.parse(t) : null; if (r.status >= 300) throw new Error(`${m} ${path}: ${r.status} ${JSON.stringify(j?.errors?.map((e) => e.code + ": " + e.detail))}`); return j; }
async function buildId(n) { const r = await api("GET", `/v1/builds?filter[app]=${APP}&filter[version]=${n}&filter[preReleaseVersion.version]=${process.env.OMEGA_IOS_VERSION || "0.8.4"}`); const b = r.data?.[0]; if (!b) throw new Error(`build ${n} not found`); if (b.attributes.processingState !== "VALID") throw new Error(`build ${n} is ${b.attributes.processingState}`); return b.id; }
async function status() {
  const v = await api("GET", `/v1/appStoreVersions/${V}?include=build`);
  const subs = await api("GET", `/v1/reviewSubmissions?filter[app]=${APP}`);
  const rd = await api("GET", `/v1/appStoreReviewDetails/${RD}`);
  console.log(JSON.stringify({ state: v.data.attributes.appStoreState, build: v.included?.[0]?.attributes?.version ?? null, notesChars: rd.data.attributes.notes?.length ?? 0, notesHead: rd.data.attributes.notes?.slice(0, 80), submissions: subs.data.map((x) => [x.id, x.attributes.state]) }));
}
const [cmd, a1, a2] = process.argv.slice(2);
if (cmd === "prepare") {
  const notes = fs.readFileSync(a2, "utf8").trim();
  if (notes.length > 4000) throw new Error("notes over 4000 characters");
  await api("PATCH", `/v1/appStoreReviewDetails/${RD}`, { data: { type: "appStoreReviewDetails", id: RD, attributes: { notes } } });
  await api("PATCH", `/v1/appStoreVersions/${V}/relationships/build`, { data: { type: "builds", id: await buildId(a1) } });
  await status();
} else if (cmd === "attach") {
  // App Review attachment (the screen recording): reserve, upload the parts, commit with the MD5.
  const buf = fs.readFileSync(a1), name = a1.split("/").pop();
  const old = await api("GET", `/v1/appStoreReviewDetails/${RD}/appStoreReviewAttachments`);
  for (const x of old.data) if (x.attributes.fileName === name) await api("DELETE", `/v1/appStoreReviewAttachments/${x.id}`);
  const r = await api("POST", "/v1/appStoreReviewAttachments", { data: { type: "appStoreReviewAttachments", attributes: { fileName: name, fileSize: buf.length }, relationships: { appStoreReviewDetail: { data: { type: "appStoreReviewDetails", id: RD } } } } });
  const id = r.data.id;
  for (const op of r.data.attributes.uploadOperations) {
    const headers = Object.fromEntries((op.requestHeaders ?? []).map((h) => [h.name, h.value]));
    const put = await fetch(op.url, { method: op.method, headers, body: buf.subarray(op.offset, op.offset + op.length) });
    if (put.status >= 300) throw new Error(`upload part at ${op.offset}: ${put.status}`);
  }
  const md5 = crypto.createHash("md5").update(buf).digest("hex");
  await api("PATCH", `/v1/appStoreReviewAttachments/${id}`, { data: { type: "appStoreReviewAttachments", id, attributes: { uploaded: true, sourceFileChecksum: md5 } } });
  for (let i = 0; i < 30; i++) {
    const a = (await api("GET", `/v1/appStoreReviewAttachments/${id}`)).data.attributes;
    if (a.assetDeliveryState?.state === "COMPLETE" || a.assetDeliveryState?.state === "FAILED" || i === 29) { console.log(JSON.stringify({ id, fileName: a.fileName, fileSize: a.fileSize, md5, delivery: a.assetDeliveryState })); break; }
    await new Promise((res) => setTimeout(res, 5000));
  }
} else if (cmd === "notes") {
  const notes = fs.readFileSync(a1, "utf8").trim();
  if (notes.length > 4000) throw new Error("notes over 4000 characters");
  await api("PATCH", `/v1/appStoreReviewDetails/${RD}`, { data: { type: "appStoreReviewDetails", id: RD, attributes: { notes } } });
  await status();
} else if (cmd === "status") await status();
else if (cmd === "submit") {
  const newSubmission = async () => {
    const id = (await api("POST", "/v1/reviewSubmissions", { data: { type: "reviewSubmissions", attributes: { platform: "IOS" }, relationships: { app: { data: { type: "apps", id: APP } } } } })).data.id;
    await api("POST", "/v1/reviewSubmissionItems", { data: { type: "reviewSubmissionItems", relationships: { reviewSubmission: { data: { type: "reviewSubmissions", id } }, appStoreVersion: { data: { type: "appStoreVersions", id: V } } } } });
    return id;
  };
  const send = async (id) => (await api("PATCH", `/v1/reviewSubmissions/${id}`, { data: { type: "reviewSubmissions", id, attributes: { submitted: true } } })).data.attributes.state;
  const open = (await api("GET", `/v1/reviewSubmissions?filter[app]=${APP}`)).data.filter((x) => ["READY_FOR_REVIEW", "UNRESOLVED_ISSUES"].includes(x.attributes.state));
  let id = open.find((x) => x.attributes.state === "READY_FOR_REVIEW")?.id ?? open.find((x) => x.attributes.state === "UNRESOLVED_ISSUES")?.id;
  let state;
  // A rejected submission comes back by marking its items resolved, then submitting it again
  // (a new submission can't take the version while the old one holds it).
  if (id && open.find((x) => x.id === id)?.attributes.state === "UNRESOLVED_ISSUES")
    for (const it of (await api("GET", `/v1/reviewSubmissions/${id}/items`)).data)
      if (it.attributes.state === "REJECTED") await api("PATCH", `/v1/reviewSubmissionItems/${it.id}`, { data: { type: "reviewSubmissionItems", id: it.id, attributes: { resolved: true } } });
  try {
    if (!id) id = await newSubmission();
    state = await send(id);
  } catch (e) {
    // A rejected submission may refuse a resubmit through the API: open a fresh one for the same version.
    console.error(`resubmitting ${id} failed (${e.message}); opening a new submission`);
    id = await newSubmission();
    state = await send(id);
  }
  console.log(JSON.stringify({ id, state })); await status();
} else { console.error("usage: prepare <build> <notes.txt> | status | submit"); process.exit(2); }

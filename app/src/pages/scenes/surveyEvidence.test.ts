import { webcrypto, createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signedInStatus } from "../../omega/data/fake";
import { SIGNED_OUT } from "../../omega/data/types";
import fixture from "./surveyEvidence.fixture.json";
import { desktopSurveyUrl, discoverSurvey, hostedSurveyUrl, surveyPerson, SURVEY_SITE, validateSurveyDocument, type SurveyVideo } from "./surveyEvidence";

const blobIds = ["019a0000-0000-7000-8000-000000000001", "019a0000-0000-7000-8000-000000000002"];
const status = signedInStatus({ serverUrl: "https://omegastar.exowatt.com", via: "session" });
const signal = () => new AbortController().signal;
function documentId(body: string) {
  const bytes = Buffer.alloc(16);
  bytes.writeUIntBE(Date.parse("2026-10-15T22:40:59Z"), 0, 6);
  createHash("sha256").update(body).digest().copy(bytes, 6, 0, 10);
  bytes[6] = (bytes[6] & 15) | 0x70; bytes[8] = (bytes[8] & 63) | 0x80;
  const h = bytes.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const documents = fixture.map(({ body }, i) => ({ body, id: documentId(body), entity_type: "site", entity_id: SURVEY_SITE,
  blob_id: blobIds[i], title: `X04R1 recorded simulation survey: ${JSON.parse(body).artifact.path} (SURVEY-SIM3-ISAAC-20261015T213105Z)` }));
const blobs = documents.map((doc) => {
  const artifact = JSON.parse(doc.body).artifact;
  return { id: doc.blob_id, ...artifact, kind: "blob", key: `sha256/${artifact.sha256.slice(0, 2)}/${artifact.sha256.slice(2, 4)}/${artifact.sha256}` };
});
function reader(path: string) {
  if (path === "/documents") return { items: documents, next_cursor: null };
  return documents.find((doc) => path === `/documents/${doc.id}`) ?? blobs.find((blob) => path === `/blobs/${blob.id}`);
}
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("native recorded survey discovery", () => {
  it("discovers actual returned IDs, checks full bodies and metadata using GETs only", async () => {
    const query = vi.fn(async (path: string) => reader(path));
    const requestSignal = signal();
    const videos = await discoverSurvey(status, requestSignal, query);
    expect(videos.map((v) => v.blobId)).toEqual(blobIds);
    expect(videos.map((v) => v.label)).toEqual(["DEXI-5 camera", "Go2 camera"]);
    expect(query).toHaveBeenCalledWith("/documents", { entity_type: "site", entity_id: SURVEY_SITE, limit: 100, cursor: null }, { maxAgeMs: 0, networkOnly: true, signal: requestSignal });
    expect(query).toHaveBeenCalledTimes(5);
    for (const call of query.mock.calls) expect(call.at(2)).toEqual({ maxAgeMs: 0, networkOnly: true, signal: requestSignal });
    expect(hostedSurveyUrl(videos[0])).toBe(`/api/v1/blobs/${blobIds[0]}/content`);
  });
  it.each([
    SIGNED_OUT, { ...status, account: null }, { ...status, via: "service_key" }, { ...status, via: "dev" },
    { ...status, serverUrl: "http://omegastar.exowatt.com" }, { ...status, serverUrl: "https://omegastar.exowatt.com.attacker.example" },
    { ...status, serverUrl: "https://omegastar.exowatt.com:9443" }, { ...status, serverUrl: "https://user@omegastar.exowatt.com" },
  ])("refuses nonperson or foreign connections before making requests", async (connection) => {
    const query = vi.fn();
    expect(surveyPerson(connection)).toBe(false);
    await expect(discoverSurvey(connection, signal(), query)).rejects.toThrow(/person account/);
    expect(query).not.toHaveBeenCalled();
  });
  it.each(["target.site_id", "target.scenario", "source.receipt_sha256", "source.source_run_id", "source.source_site_id", "artifact.sha256", "artifact.size_bytes", "source.limitations"])("rejects changed %s even when a document claims the accepted hash", async (path) => {
    const doc = { ...documents[0] }, body = JSON.parse(doc.body);
    const [section, key] = path.split("."); body[section][key] = "changed"; doc.body = JSON.stringify(body);
    await expect(validateSurveyDocument(doc)).rejects.toThrow(/differs from the accepted/);
  });
  it("rejects foreign entity, schema, logical document and blob identities", async () => {
    await expect(validateSurveyDocument({ ...documents[0], entity_id: blobIds[0] })).rejects.toThrow(/another site/);
    await expect(validateSurveyDocument({ ...documents[0], id: blobIds[0] })).rejects.toThrow(/logical identity/);
    await expect(validateSurveyDocument({ ...documents[0], blob_id: "../other" })).rejects.toThrow(/blob identity/);
    await expect(validateSurveyDocument({ ...documents[0], body: '{"schema":"other","artifact":{}}' })).rejects.toThrow(/schema/);
  });
  it("fails closed on wrong blob content metadata or partial publication", async () => {
    const bad = async (path: string) => path === `/blobs/${blobIds[0]}` ? { ...blobs[0], sha256: "0".repeat(64) } : reader(path);
    await expect(discoverSurvey(status, signal(), bad)).rejects.toThrow(/blob metadata/);
    const partial = async (path: string) => path === "/documents" ? { items: documents.slice(0, 1), next_cursor: null } : reader(path);
    await expect(discoverSurvey(status, signal(), partial)).rejects.toThrow(/both accepted camera/);
  });
  it("bounds pagination, refuses cursor cycles and stops follow-up requests after cancellation", async () => {
    const cycle = vi.fn(async () => ({ items: [], next_cursor: "same" }));
    await expect(discoverSurvey(status, signal(), cycle)).rejects.toThrow(/pagination repeated/);
    expect(cycle).toHaveBeenCalledTimes(2);
    const pages = vi.fn(async () => ({ items: [], next_cursor: String(Math.random()) }));
    await expect(discoverSurvey(status, signal(), pages)).rejects.toThrow(/five pages/);
    expect(pages).toHaveBeenCalledTimes(5);
    const controller = new AbortController();
    const query = vi.fn(async () => { controller.abort(); return { items: documents, next_cursor: null }; });
    await expect(discoverSurvey(status, controller.signal, query)).rejects.toThrow();
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("native binary media", () => {
  const bytes = new TextEncoder().encode("verified simulation video fixture");
  const video: SurveyVideo = { documentId: documents[0].id, blobId: blobIds[0], path: "video.mp4", label: "Fixture", size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex") };
  it("sends only the document ID through IPC and verifies bytes before creating a Blob URL", async () => {
    const create = vi.fn().mockReturnValue("blob:verified"); vi.stubGlobal("URL", class extends URL { static createObjectURL = create; });
    const invoke = vi.fn().mockResolvedValue(bytes.buffer);
    expect(await desktopSurveyUrl(video, signal(), invoke)).toBe("blob:verified");
    expect(invoke).toHaveBeenCalledWith("os_survey_media", { documentId: video.documentId });
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("refuses wrong size, hash, JSON response and canceled IPC without creating a URL", async () => {
    await expect(desktopSurveyUrl(video, signal(), async () => new Uint8Array(1))).rejects.toThrow(/size/);
    await expect(desktopSurveyUrl(video, signal(), async () => new Uint8Array(bytes.length))).rejects.toThrow(/hash/);
    await expect(desktopSurveyUrl(video, signal(), async () => [1, 2])).rejects.toThrow(/binary response/);
    const controller = new AbortController();
    await expect(desktopSurveyUrl(video, controller.signal, async () => { controller.abort(); return bytes.buffer; })).rejects.toThrow();
  });
  it("preserves structured desktop error messages and retry hints", async () => {
    await expect(desktopSurveyUrl(video, signal(), async () => { throw { status: 0, code: "timeout", message: "Native camera download timed out", hint: "Refresh native survey to retry" }; }))
      .rejects.toMatchObject({ name: "OsError", message: "Native camera download timed out", code: "timeout", hint: "Refresh native survey to retry" });
  });
});

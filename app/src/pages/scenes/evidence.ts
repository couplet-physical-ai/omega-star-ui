// Scene evidence lives in Omegastar: one document per scene (kind scene-evidence, schema
// exowatt.scene-evidence/1) whose body names the scene, its recorded clips (blobs) and linked records.

import { useMemo } from "react";
import { data, useQuery, type Page, type QueryParams } from "../../omega/data";

export const SCENE_KIND = "scene-evidence";
export const SCENE_SCHEMA = "exowatt.scene-evidence/1";
export const SCENES_QUERY: QueryParams = { kind: SCENE_KIND, limit: 200 };
export const MAX_MEDIA = 64 * 1024 * 1024;

export interface MediaSource { file?: string; project?: string; shot?: string; renderer?: string; rendition?: string }
export interface SceneMedia {
  blobId: string; sha256: string; size: number; contentType: string;
  label: string; classification: string; source: MediaSource;
}
export interface SceneEntity { type: string; id: string; code?: string }
export interface Scene {
  documentId: string; id: string; title: string; order: number;
  /** Optional one-sentence "what this scene shows" from the document (`scene.summary`). */
  summary?: string;
  story: { id: string; title: string; source?: string };
  media: SceneMedia[]; entities: SceneEntity[]; updatedAt?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA = /^[0-9a-f]{64}$/;
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const optional = (v: unknown) => (typeof v === "string" ? v : undefined);
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

function jsonBody(doc: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof doc.body !== "string") return null;
  try {
    const body: unknown = JSON.parse(doc.body);
    return record(body) ? body : null;
  } catch {
    return null;
  }
}

function parseMedia(v: unknown): SceneMedia | null {
  if (!record(v) || !isUuid(v.blob_id) || typeof v.sha256 !== "string" || !SHA.test(v.sha256)) return null;
  if (typeof v.size_bytes !== "number" || v.size_bytes <= 0 || v.size_bytes > MAX_MEDIA) return null;
  if (!text(v.content_type) || !v.content_type.startsWith("video/") || !text(v.label) || !text(v.classification)) return null;
  const s = record(v.source) ? v.source : {};
  const source = { file: optional(s.file), project: optional(s.project), shot: optional(s.shot), renderer: optional(s.renderer), rendition: optional(s.rendition) };
  return { blobId: v.blob_id, sha256: v.sha256, size: v.size_bytes, contentType: v.content_type, label: v.label, classification: v.classification, source };
}

function parseEntity(v: unknown): SceneEntity | null {
  return record(v) && text(v.type) && isUuid(v.id) ? { type: v.type, id: v.id, code: optional(v.code) } : null;
}

const parsedList = <T,>(v: unknown, parse: (x: unknown) => T | null): T[] | null => {
  if (!Array.isArray(v)) return null;
  const out = v.map(parse);
  return out.every((x) => x !== null) ? (out as T[]) : null;
};

/** One scene from its Omegastar document, or null when the document is not a valid scene. */
export function parseScene(doc: unknown): Scene | null {
  if (!record(doc) || !isUuid(doc.id) || doc.kind !== SCENE_KIND || doc.schema !== SCENE_SCHEMA) return null;
  const body = jsonBody(doc);
  if (!body || body.schema !== SCENE_SCHEMA || !record(body.scene) || !record(body.story)) return null;
  const { scene, story } = body;
  if (!text(scene.id) || !text(scene.title) || !Number.isInteger(scene.order) || !text(story.id) || !text(story.title)) return null;
  const media = parsedList(body.media ?? [], parseMedia), entities = parsedList(body.entities ?? [], parseEntity);
  if (!media || !entities) return null;
  return {
    documentId: doc.id, id: scene.id, title: scene.title, order: scene.order as number, summary: optional(scene.summary),
    story: { id: story.id, title: story.title, source: optional(story.source) }, media, entities, updatedAt: optional(doc.updated_at),
  };
}

/** The listed scenes in story order; a scene id uploaded twice keeps its newest document. */
export function scenesFrom(page: Page<unknown> | undefined): { scenes: Scene[]; invalid: number; more: boolean } {
  const items = page?.items ?? [];
  const parsed = items.map(parseScene);
  const seen = new Set<string>(), scenes: Scene[] = [];
  for (const scene of parsed) {
    if (!scene || seen.has(scene.id)) continue;
    seen.add(scene.id);
    scenes.push(scene);
  }
  scenes.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
  return { scenes, invalid: parsed.filter((s) => !s).length, more: !!page?.next_cursor };
}

export function useScenes() {
  const q = useQuery<Page<unknown>>("/documents", SCENES_QUERY);
  const parsed = useMemo(() => scenesFrom(q.data), [q.data]);
  return { ...parsed, loaded: q.data !== undefined, loading: q.loading, error: q.error };
}

export async function loadScenes(): Promise<Scene[]> {
  return scenesFrom(await data.query<Page<unknown>>("/documents", SCENES_QUERY, { maxAgeMs: 0 })).scenes;
}

const CLASSES: Record<string, string> = { recorded_simulation: "Simulated", recorded_screen_capture: "Screen recording" };
export const classLabel = (c: string) => CLASSES[c] ?? c.replace(/[_-]+/g, " ").replace(/^./, (x) => x.toUpperCase());

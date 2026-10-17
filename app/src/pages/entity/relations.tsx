// Thin shim: per-type sections now live in ./sections (one file per type).
import type { ComponentType } from "react";
import type { EntityType } from "./kinds";
import { TYPE_MODULES } from "./sections";

const NoSections = () => null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const RELATIONS = Object.fromEntries(Object.entries(TYPE_MODULES).map(([t, m]) => [t, m.Sections ?? NoSections])) as Record<EntityType, ComponentType<{ row: any }>>;

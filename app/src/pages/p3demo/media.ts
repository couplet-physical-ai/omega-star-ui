import { asset } from "../../omega/platform";

export interface StageMedia {
  src: string;
  poster: string;
  title: string;
  description: string;
  provenance: string;
}

export const MODEL_URL = asset("/p3-demo/p3-lod0.glb");
export const MODEL_POSTER = asset("/p3-demo/crane-poster.webp");

function clip(file: string, poster: string, title: string, description: string, commit: string): StageMedia {
  return {
    src: asset(`/p3-demo/${file}.mp4`),
    poster: asset(`/p3-demo/${poster}-poster.webp`),
    title,
    description,
    provenance: `Recorded Isaac Sim · IS-Deployment ${commit} · illustrative source CAD`,
  };
}

export const STAGE_MEDIA: Record<string, StageMedia> = {
  planned: clip("crane", "crane", "The site is ready for its next P3", "A recorded Hive lift sets the scene. Scan a unit label on the iPad to begin its demo registration.", "6e9b881"),
  registered: clip("hero", "hero", "One scan. One identified unit.", "The shared demo now holds this P3’s registration. This recorded PCU close-up represents the hardware.", "6e9b881"),
  enrolled: clip("connect", "connect", "The unit joins its demo EMS", "A recorded installation scene accompanies the enrollment step; the demo receipt appears on both devices.", "ae38bed"),
  online: clip("hero", "hero", "A connection the whole team can see", "The shared demo marks this P3 online. The hardware footage is prerecorded and does not show a live connection.", "6e9b881"),
  commissioned: clip("field", "field", "From a single unit to the whole site", "A recorded field reveal closes the story while the commissioning receipt stays visible in Omega Star.", "6e9b881"),
};

// Everything behind liveLayer.ts's import(): only DocBody's loader and tests import this file.

export { acquireLiveDoc, dropLiveDoc, nudgeLiveDocs } from "../../data/liveDoc";
export { unsentChanges } from "../../editor/unsent";
export { LiveStatic } from "./LiveStatic";

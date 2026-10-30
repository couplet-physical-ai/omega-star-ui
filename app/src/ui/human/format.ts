import { displayZone } from "../../omega/replay/clock";
import { setDisplayZoneResolver } from "../../../../packages/omegastar-ui/src/human/format";

setDisplayZoneResolver(displayZone);
export * from "../../../../packages/omegastar-ui/src/human/format";

import { OtherApps as KitOtherApps } from "../../../../packages/omegastar-ui/src/flow/Links";
import { openOutside } from "../../shell/external";

export { DeeperLinks, type DeeperLink, type OtherApp } from "../../../../packages/omegastar-ui/src/flow/Links";

/** Desktop opens in the system browser; web opens a new tab. */
export function OtherApps({ onOpen, ...props }: Parameters<typeof KitOtherApps>[0]) {
  return <KitOtherApps {...props} onOpen={onOpen ?? openOutside} />;
}

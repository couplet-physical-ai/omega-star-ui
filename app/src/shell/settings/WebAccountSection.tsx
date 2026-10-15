// Settings › Account in the web build: only Omegastar (the server's Google sign-in signs this page
// in). Bingo's sign-in keeps a key in the keychain, so it stays in the desktop app.

import { Card } from "./Card";
import { OmegastarAccount } from "./OmegastarAccount";

export function WebAccountSection() {
  return (
    <div className="set-page" aria-label="Account">
      <Card title="Omegastar" id="omegastar">
        <OmegastarAccount />
      </Card>
    </div>
  );
}

// The label we draw (qrcode-generator, as in demo mode's qr.svg) decodes with the camera's
// decoder (jsQR) back to the exact code, and the code parses: print → camera → parse.
import { describe, expect, it } from "vitest";
import qrcode from "qrcode-generator";
import jsQR from "jsqr";
import { formatP3Qr, parseP3Qr } from "./p3Qr";

/** The QR as RGBA pixels: `scale` px per module, 4-module quiet zone, black on white. */
function render(text: string, scale = 4) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const quiet = 4;
  const size = (n + quiet * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      if (!q.isDark(r, c)) continue;
      for (let y = 0; y < scale; y++)
        for (let x = 0; x < scale; x++) {
          const i = (((r + quiet) * scale + y) * size + (c + quiet) * scale + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
    }
  return { data, size };
}

describe("P3 QR label round trip", () => {
  for (const serial of ["P3-SIM-0101", "P3-QRSIM-0105", "P3-0042"]) {
    it(`decodes ${serial} back to the same code`, () => {
      const code = formatP3Qr("0.5.1", "2026-10-15", serial);
      const { data, size } = render(code);
      const hit = jsQR(data, size, size);
      expect(hit?.data).toBe(code);
      const p = parseP3Qr(hit!.data);
      expect(p.ok && p.serial).toBe(serial);
    });
  }
});

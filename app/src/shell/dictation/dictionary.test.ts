import { describe, expect, it } from "vitest";
import { correctTranscript, createDictationDictionary } from "./dictionary";
import { commonWordCount } from "./words";

describe("ported Phonon post-corrector", () => {
  const dictionary = createDictationDictionary(["OmegaStar", "Acme"]);

  it("corrects seeded aliases and conservative near-miss names", () => {
    expect(correctTranscript("like chaff, J E V and all the exawood stuff.", dictionary))
      .toBe("like phi, Jev and all the Exowatt stuff.");
    expect(correctTranscript("the autonomous exodine vehicles", dictionary)).toBe("the autonomous ExoDyne vehicles");
    expect(correctTranscript("the postgrass database", dictionary)).toBe("the Postgres database");
  });

  it("keeps ordinary English and disables sound matches for non-English text", () => {
    expect(correctTranscript("look on feeds or wherever", dictionary)).toBe("look on feeds or wherever");
    expect(correctTranscript("el exawood y XWatt", dictionary, "es-ES")).toBe("el Exowatt y XWatt");
  });

  it("uses supplied canonical names and the bundled SCOWL common-word list", () => {
    expect(correctTranscript("the Acmee instance", dictionary)).toBe("the Acme instance");
    expect(commonWordCount()).toBeGreaterThan(70_000);
  });

  it("ports heard-as words and spoken slash-command correction from cached hub vocabulary", () => {
    const local = createDictationDictionary(
      [],
      [{ name: "mac", commands: [{ name: "use-luna", source: "skill" }], models: [], folders: [], updatedAt: 1 }],
      [{ text: "Acme", heardAs: ["ack me"] }],
    );
    expect(correctTranscript("ack me", local)).toBe("Acme");
    expect(correctTranscript("forward slash use luna", local)).toBe("/use-luna");
  });
});

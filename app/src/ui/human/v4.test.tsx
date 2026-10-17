// Kit v4 (wave C2, review R1-R5): distinct unit names, one site name, producer titles with verdicts,
// fault and app-sign-in sentences, status/field words, people and test accounts, units and accuracy,
// fingerprint revisions, LivePill states, and two guards: no "Omegastar" in kit copy, --ink-3 contrast.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { explainCode, revWords, shortenCodes } from "./codes";
import { eventSentence } from "./events";
import { accuracy, describeActor, isTestAccount, personName, scenarioName, timeOfDay } from "./format";
import { displayName, distinctUnitNames, historyTitle, machineLabel, measureValue, siteName, unitName, unitSeries, unitSymbol } from "./helpers";
import { LivePill } from "./more";
import { humanTitle } from "./titles";
import { fieldLabel, statusWord, term } from "./vocab";

afterEach(cleanup);

describe("distinct unit names (R4b F10, R5 F9, R3 P1-3, R1 #22)", () => {
  const cases: [string, string, string][] = [
    ["LIVE0-P3-SIM-0001", "Live demo 0", "P3 #0001 · Live demo 0"],
    ["LIVE3-P3-SIM-0001", "Live demo 3", "P3 #0001 · Live demo 3"],
    ["LIVE-P3-SIM-0002", "Live demo", "P3 #0002 · Live demo"],
    ["P3-QRSIM-0001", "QR rehearsal", "P3 #0001 · QR rehearsal"],
    ["QRS1-P3-QRSIM-0001", "QR rehearsal", "P3 #0001 · QR rehearsal"],
    ["X04R1-QR-P3-0001", "QR bench", "P3 #0001 · QR bench"],
    ["X04R1-P3-SIM-0001", "Middle East", "P3 #0001 · Middle East"],
    ["CWT10161010-P3-SIM-0001", "ChangeWatch test", "P3 #0001 · ChangeWatch test"],
    ["NEB1-P3-SIM-0001", "Run NEB1", "P3 #0001 · Run NEB1"],
    ["LIVE2-P3-SIM-0001-BB", "Live demo 2", "Black box · P3 #0001 · Live demo 2"],
  ];
  it.each(cases)("%s → series %s, distinct %s", (serial, series, distinct) => {
    expect(unitSeries(serial)).toBe(series);
    expect(unitName(serial, { distinct: true })).toBe(distinct);
  });
  it("leaves the default short name alone and non-serials as given", () => {
    expect(unitName("LIVE3-P3-SIM-0001")).toBe("P3 #0001");
    expect(unitSeries("not-a-serial")).toBe("");
    expect(unitName("not-a-serial", { distinct: true })).toBe("not-a-serial");
  });
  it("distinctUnitNames adds the run only where two short names collide", () => {
    const m = distinctUnitNames(["LIVE2-P3-SIM-0001", "X04R1-QR-P3-0001", "X04R1-P3-SIM-0088", null, "LIVE2-P3-SIM-0001"]);
    expect(m.get("LIVE2-P3-SIM-0001")).toBe("P3 #0001 · Live demo 2");
    expect(m.get("X04R1-QR-P3-0001")).toBe("P3 #0001 · QR bench");
    expect(m.get("X04R1-P3-SIM-0088")).toBe("P3 #0088");
    expect(m.size).toBe(3);
  });
});

describe("one site name (R5 F2, R3 P1-1, R2 F11, R5 F43)", () => {
  it("names the Mideast deployment once and drops sim tails", () => {
    expect(siteName({ name: "Simulated deployment (mideast-deployment-sim/X04R1)" })).toBe("Middle East deployment site");
    expect(siteName({ name: "Marfa West candidate parcel (simulated site prep)" })).toBe("Marfa West candidate parcel");
  });
  it("one dash, real arrows, the product name in two words, codes leading a name read as their owner", () => {
    expect(displayName("Austin Lighthouse - Nucleus (sim)")).toBe("Austin Lighthouse – Nucleus");
    expect(displayName("Hive control/comms, unit trench tap -> Hive (simulated cable spec)")).toBe("Hive control/comms, unit trench tap → Hive");
    expect(displayName("P3 unit (simulated line)")).toBe("P3 unit");
    expect(displayName("ExoDyne scenes 11 · OmegaStar event → readback")).toBe("ExoDyne scenes 11 · Omega Star event → readback");
    expect(displayName("X04R1-SITE-SIM-MIDEAST-01 balance-of-system kit (simulated)")).toBe("Balance-of-system kit for Middle East 01 site");
    expect(displayName("Run-on-drain")).toBe("Run-on-drain");
  });
});

describe("producer titles (R5 F6)", () => {
  it("folds the live demo's trailing verdict and count unit", () => {
    expect(historyTitle("P3.lens_panels_installed 3 count pass")).toBe("Lens panels fitted: 3 · passed");
    expect(historyTitle("P3.black_box_installed 1 count pass")).toBe("Black box fitted: 1 · passed");
    expect(historyTitle("insulation_resistance 1450 MOhm fail")).toBe("Insulation resistance: 1,450 MΩ · failed");
    expect(historyTitle("Station_cycle_time 73.737 s")).toBe("Station cycle time: 73.7 s");
  });
  it("drops the step offset of an install and the sim's note after a ship", () => {
    expect(historyTitle("Install LIVE2-P3-SIM-0001-BB at 10")).toBe("Black box fitted");
    expect(historyTitle("Ship from LIVE2-MFG-SIM-ST-SHIP to LIVE2-MFG-SIM-VEH-TRUCK-OUT omega-live/LIVE2:LIVE2-P3-SIM-0001:0107 departs for deployment on Outbound flatbed (vehicle) (simulated)"))
      .toBe("Shipped from Shipping station to Outbound truck");
  });
});

describe("event sentences (R5 F17, R1 oauth + #32)", () => {
  it("names a fault by its own title when the event carries it", () => {
    expect(eventSentence({ action: "fault.created", entity_type: "fault", label: "Drain 1 (site prep)", payload: { title: "Run-on: a flow path draining 8.4 ha crosses the field" } }).text)
      .toBe("Fault reported: Run-on: a flow path draining 8.4 ha crosses the field");
    expect(eventSentence({ action: "fault.closed", entity_type: "fault", label: "Drain 1", payload: { title: "", description: "Water pools by the trench. Modeled." } }).text).toBe("Fault closed: Water pools by the trench");
    expect(eventSentence({ action: "fault.created", entity_type: "fault", label: "Drain 1 (site prep)" }).text).toBe("Fault reported: Drain 1 (site prep)");
  });
  it("says which app was allowed to sign in", () => {
    expect(eventSentence({ action: "oauth_client.authorized", entity_type: "oauth_client", label: "Omega Star (mac-mini)" }).text).toBe("Omega Star on mac-mini was allowed to sign in");
    expect(eventSentence({ action: "oauth_client.registered", entity_type: "oauth_client", label: "Omega Star (mac-mini)#0a1b2c3d" }).text).toBe("Omega Star on mac-mini asked to sign in");
    expect(eventSentence({ action: "oauth_client.authorized", entity_type: "oauth_client", label: "" }).text).toBe("An app was allowed to sign in");
  });
  it("names a sub-assembly's own build once", () => {
    expect(eventSentence({ action: "step_execution.created", label: "X04R1-P3-SIM-0097-BB build/blackbox/5", facts: { result: "pass" } }).text).toBe("P3 #0097: black box build step 5 passed");
    expect(eventSentence({ action: "step_execution.created", label: "X04R1-P3-SIM-0094 build/sa-pcu/5", facts: { result: "pass" } }).text).toBe("P3 #0094: step 5 of the PCU sub-assembly build passed");
  });
});

describe("words (R5 F22, R3 P1-5, R5 F29, R5 F31)", () => {
  it("status and field labels read as states and things", () => {
    expect(statusWord("serial", "in_deployment").label).toBe("Being installed");
    expect(fieldLabel("part_revision_id", "work_order")).toBe("Product");
  });
  it("one EMS pair", () => {
    expect(term("enrolled")?.term).toBe("Enrolled");
    expect(term("Online now")?.def).toMatch(/reading this unit right now/);
  });
  it("the live demo scenario is just the live demo; one name per robot", () => {
    expect(scenarioName("omega-live-sim")).toBe("Live demo");
    expect(machineLabel({ name: "go2-1", description: "Unitree Go2 Pro robot dog (lower shelves)" })).toBe("Go2 robot dog");
    expect(explainCode("X04R1-VEH-GO2-SIM")?.short).toBe("Go2 robot dog (sim)");
  });
});

describe("people (R5 F30)", () => {
  it("prefers the directory name and tags bots", () => {
    expect(describeActor({ kind: "person", name: "zonboardqa@exowatt.com", displayName: "Zztest Onboardqa" }).text).toBe("Zztest Onboardqa");
    expect(describeActor({ kind: "person", name: "marketplace-bot@exowatt.com", displayName: "Marketplace Bot", bot: true }).text).toBe("Marketplace (bot)");
    expect(describeActor({ kind: "person", name: "ada@exowatt.com", displayName: "Ada Lovelace" }).text).toBe("Ada Lovelace");
    expect(personName("Marketplace Bot")).toBe("Marketplace (bot)");
    expect(personName("Felipe Arce")).toBe("Felipe Arce");
  });
  it("spots test accounts", () => {
    for (const t of ["Zztest Onboardqa", "Webhook Test", "Canary Secondtest", "Canary Freshtest", "zonboardqa@exowatt.com"]) expect(isTestAccount(t)).toBe(true);
    for (const t of ["Felipe Arce", "Testa Rossa", "Contessa Lee", null]) expect(isTestAccount(t)).toBe(false);
  });
});

describe("values (R2 F19, R2 F14, F23)", () => {
  it("24-hour clock, one accuracy rule, unit symbols", () => {
    expect(timeOfDay(Date.UTC(2026, 9, 16, 13, 8), "UTC")).toBe("13:08");
    expect(timeOfDay(null)).toBe("");
    expect(accuracy(6.52)).toBe("±6.5 m");
    expect(accuracy(14.2, "Manual")).toBe("±14 m, manual");
    expect(accuracy(undefined)).toBe("");
    expect(unitSymbol("MOhm")).toBe("MΩ");
    expect(measureValue(1450, "MOhm")).toBe("1,450 MΩ");
    expect(measureValue(96.4, "%")).toBe("96.4%");
    expect(measureValue(null, "%")).toBe("");
  });
  it("a fingerprint revision reads by its first six digits", () => {
    const rev = "SIM-BOS-368aa53953b489f96d9290cdf92bcd309567f30049d2edf5d8b19762c870e0d8-0";
    expect(revWords(rev)).toBe("368aa5");
    expect(revWords("A")).toBe("A");
    expect(shortenCodes(`Used in rev ${rev}`)).toBe("Used in rev 368aa5");
    expect(humanTitle("part_revision", { rev }, { partName: "Balance-of-system kit" })).toBe("Balance-of-system kit · rev 368aa5");
  });
});

describe("LivePill states (R5 F20)", () => {
  it("streaming, paused and offline", () => {
    const at = Date.now() - 3 * 60_000;
    const { rerender } = render(<LivePill at={at} streaming />);
    expect(screen.getByText("Live")).toBeTruthy();
    rerender(<LivePill at={at} paused />);
    expect(screen.getByText("Paused · 3 min ago")).toBeTruthy();
    rerender(<LivePill at={at} offline />);
    expect(screen.getByText("Offline · updated 3 min ago").closest(".h-live")?.className).toContain("off");
    rerender(<LivePill at={at} />);
    expect(screen.getByText("Live · 3 min ago")).toBeTruthy();
  });
});

describe("guards", () => {
  it("kit copy says Omega Star, never Omegastar (R1 #23)", () => {
    const files = import.meta.glob(["./*.{ts,tsx}", "!./*.test.{ts,tsx}", "../dataCall.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const hits: string[] = [];
    for (const [path, src] of Object.entries(files)) {
      src.split("\n").forEach((line, i) => {
        if (/^\s*(import|export \{|\/\/|\*|\/\*\*)/.test(line)) return;
        for (const m of line.matchAll(/(["'`])((?:(?!\1).)*)\1/g)) if (/\bOmegastar\b/.test(m[2]) && !/^[\w./:@-]+$/.test(m[2])) hits.push(`${path}:${i + 1} ${m[0]}`);
      });
    }
    const glossary = import.meta.glob("./glossary.json", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    for (const src of Object.values(glossary)) if (/\bOmegastar\b/.test(src)) hits.push("glossary.json");
    expect(hits).toEqual([]);
  });
  it("--ink-3 is readable text on every surface in both themes (R5 F15)", () => {
    const css = readFileSync(resolve(__dirname, "../../styles/app.css"), "utf8");
    const lum = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const blocks = css.split(/\n(?=:root)/).filter((b) => /--ink-3:\s*#/.test(b));
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    for (const b of blocks.slice(0, 2)) {
      const v = (k: string) => b.match(new RegExp(`--${k}:\\s*(#[0-9a-f]{6})`, "i"))?.[1];
      const ink3 = v("ink-3")!;
      for (const bg of ["bg", "panel", "panel-2", "elev"].map(v).filter(Boolean) as string[]) expect(ratio(ink3, bg), `${ink3} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

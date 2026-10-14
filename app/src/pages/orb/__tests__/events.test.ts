// Fixtures are real orb output: the Orb repo's examples/go2-office run through `orb plan` and
// `orb apply --json`, and the example stream in docs/cli-json.md.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isToolMissing, parseEvents, parseLocation, parsePlanText, seamArgs, summarize } from "../events";

const fx = (f: string) => readFileSync(resolve(__dirname, "../fixtures", f), "utf8");

describe("orb plan (text)", () => {
  it("reads a first plan: everything to add, seams and their notes", () => {
    const p = parsePlanText(fx("plan-fresh.txt"));
    expect(p.counts).toEqual({ add: 18, change: 0, destroy: 0 });
    expect(p.changes).toHaveLength(18);
    expect(p.changes.every((c) => c.op === "+")).toBe(true);
    expect(p.changes[0]).toMatchObject({ address: "part.go2_body", type: "part", name: "go2_body" });
    expect(p.changes.find((c) => c.type === "site")).toMatchObject({ name: "austin_office", summary: "4 fixtures" });
    expect(p.seams.map((s) => s.name)).toEqual(["mujoco", "isaac"]);
    expect(p.seams[0].dir).toBe("go2-office/build/mujoco");
    expect(p.seams[1].notes).toEqual(["process go2_final_assembly (kinematic): emitted"]);
    expect(p.noChanges).toBe(false);
    expect(p.errors).toEqual([]);
  });

  it("reads changes and destroys with their attribute details", () => {
    const p = parsePlanText(fx("plan-changes.txt"));
    expect(p.counts).toEqual({ add: 0, change: 3, destroy: 1 });
    expect(p.changes.map((c) => `${c.op} ${c.address}`)).toEqual([
      "~ part.go2_hip",
      "~ assembly.go2",
      "~ site.austin_office",
      "- item.calf-L-0043",
    ]);
    const asm = p.changes[1];
    expect(asm.details).toEqual([{ key: "links" }, { key: "mass", from: "15.017", to: "15.065" }]);
    const site = p.changes[2];
    expect(site.details[0]).toEqual({ key: "address", from: '"Austin, TX"', to: '"Austin, Texas"' });
  });

  it("says when nothing changed", () => {
    const p = parsePlanText("No changes. The twin matches the code.\n\n\nPlan: 0 to add, 0 to change, 0 to destroy.\n");
    expect(p.noChanges).toBe(true);
    expect(p.changes).toEqual([]);
  });

  it("keeps a capture's space-separated address and its hash note", () => {
    const p = parsePlanText("  + capture office-scan (sha256:aab661f3b260, phone LiDAR scan (PhiFactory copy room))\n");
    expect(p.changes[0]).toMatchObject({ type: "capture", name: "office-scan", summary: "sha256:aab661f3b260, phone LiDAR scan (PhiFactory copy room)" });
  });

  it("turns errors into jumpable locations", () => {
    const p = parsePlanText("error: parts.orb:86:26: unit mismatch: cannot + mass and length\n");
    expect(p.errors).toEqual([{ message: "unit mismatch: cannot + mass and length", location: { file: "parts.orb", line: 86, col: 26 } }]);
  });

  it("reads capture reconciliation statuses (ok / drift / missing / unexplained / unverified)", () => {
    const p = parsePlanText(
      [
        "  ok          wall.W-01",
        "  drift       wall.W-02: width 4.100 m -> 4.119 m (tol 5 mm)",
        "  missing     box.B-07",
        "  unexplained box.new-1",
        "  unverified  wall.W-05: coverage 0.30",
      ].join("\n"),
    );
    expect(p.reconcile.map((r) => r.status)).toEqual(["ok", "drift", "missing", "unexplained", "unverified"]);
    expect(p.reconcile[1]).toEqual({ status: "drift", address: "wall.W-02", detail: "width 4.100 m -> 4.119 m (tol 5 mm)" });
    expect(p.noChanges).toBe(false);
  });
});

describe("orb apply --json (events)", () => {
  it("parses the docs/cli-json.md example", () => {
    const ev = parseEvents(fx("cli-json-doc-example.jsonl"));
    expect(ev.map((e) => e.event)).toEqual(["start", "stage", "stage", "stage", "artifact", "log", "done"]);
    const s = summarize(ev);
    expect(s).toMatchObject({ cmd: "apply", ok: true, elapsed: 1.058 });
    expect(s.outputs).toEqual([
      {
        seam: "glb",
        main: "examples/go2-office/build/glb/scene.glb",
        files: ["examples/go2-office/build/glb/scene.glb"],
        seconds: 1.045,
        message: "seam glb: wrote 1 file (examples/go2-office/build/glb/scene.glb) in 1.0 s",
      },
    ]);
    expect(s.plan).toMatchObject({ noChanges: true, counts: { add: 0, change: 0, destroy: 0 } });
    expect(s.stages).toEqual(["compile", "plan", "seam:glb"]);
  });

  it("summarizes a real two-seam apply: the plan stage, outputs per seam, all files", () => {
    const s = summarize(parseEvents(fx("apply-changes.jsonl")), 0);
    expect(s.ok).toBe(true);
    expect(s.plan!.counts).toEqual({ add: 0, change: 3, destroy: 1 });
    expect(s.plan!.changes.map((c) => c.op)).toEqual(["~", "~", "~", "-"]);
    expect(s.outputs.map((o) => [o.seam, o.main, o.files.length])).toEqual([
      ["mujoco", "build/mujoco/scene.xml", 17],
      ["isaac", "build/isaac/scene.usda", 17],
    ]);
    expect(s.files).toHaveLength(34);
    expect(s.logs).toContain("Apply complete. State saved to orb.state.json.");
  });

  it("a first apply adds everything", () => {
    const s = summarize(parseEvents(fx("apply-mujoco.jsonl")), 0);
    expect(s.plan!.counts.add).toBe(18);
    expect(s.outputs[0].seam).toBe("mujoco");
  });

  it("reports a compile error with its location and stage", () => {
    const s = summarize(parseEvents(fx("apply-error.jsonl")), 1);
    expect(s.ok).toBe(false);
    expect(s.error).toEqual({
      stage: "compile",
      message: "unit mismatch: cannot + mass and length",
      location: { file: "parts.orb", line: 86, col: 26 },
    });
    expect(s.outputs).toEqual([]);
  });

  it("reports a seam that can't run (glb without numpy)", () => {
    const s = summarize(parseEvents(fx("apply-glb.jsonl")), 1);
    expect(s.ok).toBe(false);
    expect(s.error!.stage).toBe("seam:glb");
    expect(s.error!.message).toMatch(/needs numpy/);
  });

  it("plan has no --json: the CLI says so in an error event", () => {
    const s = summarize(parseEvents(fx("plan-json-error.jsonl")), 1);
    expect(s.cmd).toBe("plan");
    expect(s.error!.message).toMatch(/unrecognized arguments: --json/);
  });

  it("skips non-JSON lines and survives a stream cut short", () => {
    const lines = fx("apply-changes.jsonl").split("\n").slice(0, 5).join("\n");
    const ev = parseEvents("Resolved 12 packages\n" + lines + "\n{not json");
    expect(ev[0].event).toBe("start");
    const s = summarize(ev, 1);
    expect(s.ok).toBe(false);
    expect(s.outputs).toHaveLength(1);
  });
});

describe("helpers", () => {
  it("parses locations, Windows paths too", () => {
    expect(parseLocation("C:\\Orb\\room\\site.orb:3:1: bad")).toEqual({ message: "bad", location: { file: "C:\\Orb\\room\\site.orb", line: 3, col: 1 } });
    expect(parseLocation("no such project directory: x")).toEqual({ message: "no such project directory: x" });
  });
  it("tells 'orb is missing' from 'orb said no'", () => {
    expect(isToolMissing(new Error("This needs the Omega Star desktop app."))).toBe(true);
    expect(isToolMissing(new Error("tool not found: orb"))).toBe(true);
    expect(isToolMissing(null, { code: 127, stdout: "", stderr: "sh: orb: command not found" })).toBe(true);
    expect(isToolMissing(null, { code: 1, stdout: "", stderr: "error: parts.orb:86:26: unit mismatch" })).toBe(false);
    expect(isToolMissing(null, { code: 1, stdout: "", stderr: "error: file not found: /x/meshes/a.obj (parts.orb:3:1)" })).toBe(false);
    expect(isToolMissing(null, { code: 0, stdout: "ok", stderr: "" })).toBe(false);
  });
  it("builds seam flags", () => {
    expect(seamArgs("")).toEqual([]);
    expect(seamArgs("glb")).toEqual(["--seam", "glb"]);
  });
});

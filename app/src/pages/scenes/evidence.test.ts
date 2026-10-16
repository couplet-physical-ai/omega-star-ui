import { describe, expect, it } from "vitest";
import { classLabel, parseScene, scenesFrom } from "./evidence";
import { sceneDoc, SITE, uuid } from "./testScenes";

describe("scene evidence documents", () => {
  it("parses a scene document's clips and linked records", () => {
    const scene = parseScene(sceneDoc(1, "survey", 5, { media: 2, site: true }))!;
    expect(scene).toMatchObject({ id: "survey", title: "Title survey", order: 5, story: { title: "ExoDyne scenes" } });
    expect(scene.media.map((m) => [m.label, m.size, m.contentType])).toEqual([["survey clip 1", 1000, "video/mp4"], ["survey clip 2", 1001, "video/mp4"]]);
    expect(scene.entities).toEqual([{ type: "site", id: SITE, code: "X04R1-SITE-SIM-MIDEAST-01" }]);
  });

  it("refuses documents that are not well-formed scenes", () => {
    const good = sceneDoc(1, "orb", 1);
    const body = JSON.parse(good.body);
    const broken = [
      { ...good, kind: "manual" },
      { ...good, schema: "exowatt.other/1" },
      { ...good, body: "not json" },
      { ...good, body: JSON.stringify({ ...body, scene: { id: "orb", title: "Orb" } }) },
      { ...good, body: JSON.stringify({ ...body, media: [{ ...body.media[0], sha256: "abc" }] }) },
      { ...good, body: JSON.stringify({ ...body, media: [{ ...body.media[0], content_type: "text/html" }] }) },
      { ...good, body: JSON.stringify({ ...body, media: [{ ...body.media[0], size_bytes: 65 * 1024 * 1024 }] }) },
      { ...good, body: JSON.stringify({ ...body, entities: [{ type: "site", id: "SITE-1" }] }) },
    ];
    for (const doc of broken) expect(parseScene(doc)).toBeNull();
  });

  it("orders scenes by story order, keeps the newest document per scene and counts unreadable ones", () => {
    const newer = sceneDoc(9, "arrival", 4, { media: 2 });
    const page = { items: [newer, sceneDoc(3, "transit", 3), sceneDoc(2, "arrival", 4), { id: uuid(7), kind: "scene-evidence", body: "{}" }], next_cursor: "c" };
    const { scenes, invalid, more } = scenesFrom(page);
    expect(scenes.map((s) => [s.id, s.documentId])).toEqual([["transit", uuid(3)], ["arrival", uuid(9)]]);
    expect([invalid, more]).toEqual([1, true]);
    expect(scenesFrom(undefined)).toEqual({ scenes: [], invalid: 0, more: false });
  });

  it("labels clip classifications in words", () => {
    expect(classLabel("recorded_simulation")).toBe("Recorded simulation");
    expect(classLabel("recorded_screen_capture")).toBe("Recorded screen capture");
    expect(classLabel("field_recording")).toBe("Field recording");
  });
});

import { describe, expect, it } from "vitest";
import { demoAppBase, demoRoute, demoUrl } from "./presentation";

const ID = "0199e9d2-492d-7bd7-8ee6-bc1ef317e443";

describe("commissioning demo pairing", () => {
  it("pairs a desktop session through its web server, never its Tauri origin", () => {
    expect(demoAppBase("tauri://localhost", "/", "https://omega.example.test")).toBe("https://omega.example.test/app/");
    expect(demoAppBase("http://tauri.localhost", "/")).toBe("https://omegastar.exowatt.com/app/");
    expect(demoAppBase("http://127.0.0.1:5293", "/")).toBe("http://127.0.0.1:5293/");
  });
  it("keeps session and role in the query that survives SSO return navigation", () => {
    const link = new URL(demoUrl(ID, "controller", "https://omegastar.exowatt.com/app/"));
    expect(link.pathname).toBe("/app/");
    expect(link.hash).toBe("");
    expect(demoRoute(link.search)).toEqual({ session: ID, view: "controller" });
  });

  it("only opens known routes with valid UUIDv7 session identifiers", () => {
    expect(demoRoute("?p3demo=new")).toEqual({ view: "display" });
    expect(demoRoute(`?p3demo=${ID}&view=unexpected`)).toEqual({ session: ID, view: "display" });
    for (const input of ["", "?p3demo=../other", "?p3demo=https://example.com", "?view=controller"]) expect(demoRoute(input)).toBeNull();
  });
});

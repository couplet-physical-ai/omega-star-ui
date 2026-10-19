import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
const outside = vi.hoisted(() => vi.fn());
vi.mock("../../shell/external", () => ({ openOutside: outside }));
import { DesignNote, DesignSection, EvidenceCard } from "./EvidenceCard";
import { evidenceFixture } from "./__tests__/evidenceFixture";

afterEach(cleanup);

describe("Wiring design card", () => {
  it("is a collapsed section whose badges say Sim and the hash check; three facts inside, the rest behind More details", () => {
    const onRecord = vi.fn();
    render(<DesignSection load={evidenceFixture} connections={[]} onRecord={onRecord} />);
    const head = screen.getByRole("heading", { name: /^Wiring design/ });
    expect(screen.getAllByLabelText(/^Simulated/)).toHaveLength(1);
    expect(within(head).getByText("Unverified")).toBeTruthy();
    expect(screen.queryByText("29 links")).toBeNull();
    fireEvent.click(within(head).getByRole("button"));
    expect(screen.getByText("19.9 kW")).toBeTruthy();
    expect(screen.getByText("29 links")).toBeTruthy();
    // unknowns stay unknown, and words replace enums
    expect(screen.getByText("Unknown")).toBeTruthy();
    expect(screen.getByText("2 runs have no cable chosen yet; not counted in lengths.")).toBeTruthy();
    expect(screen.getByText("1 length unknown")).toBeTruthy();
    expect(screen.queryByText("unresolved")).toBeNull();
    expect(screen.queryByText("power_ac")).toBeNull();
    expect(screen.queryByText("network")).toBeNull();
    expect(screen.getAllByText("Not chosen yet").length).toBeGreaterThan(0);
    // the hash is a chip in the closed disclosure, never body text
    const more = screen.getByText("More details").closest("details")!;
    expect(more.open).toBe(false);
    expect(within(more).getByText(/sha256/)).toBeTruthy();
    fireEvent.click(within(more).getByText("Open record"));
    expect(onRecord).toHaveBeenCalledWith(evidenceFixture.evidence!.documentId);
  });
  it("is one quiet line when no design is published, with no CLI hint", () => {
    render(<DesignNote load={{ evidence: null, error: null, rejected: 0, truncated: false }} />);
    expect(screen.getByText(/published for this site/).textContent).toBe("No wiring design published for this site.");
    expect(screen.queryByText(/omegastar-evidence/)).toBeNull();
    expect(screen.queryByText("19.9 kW")).toBeNull();
  });
  it("keeps failure and partial-history warnings visible, in words", () => {
    render(<DesignNote load={{ evidence: null, error: "HTTP 503", rejected: 2, truncated: true }} />);
    const note = screen.getByRole("status");
    expect(note.textContent).toMatch(/Couldn't read the wiring design/);
    expect(note.textContent).toMatch(/2 unreadable design documents were left out/);
    expect(note.textContent).not.toMatch(/HTTP 503/);
  });
  it("renders untrusted text as text and never follows body URLs", () => {
    const load = structuredClone(evidenceFixture);
    load.evidence!.bom.equipment[0].label = '<img src=x onerror="alert(1)">';
    render(<EvidenceCard load={load} connections={[]} onRecord={vi.fn()} />);
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("a")).toBeNull();
    fireEvent.click(screen.getByText("Wiring model source"));
    expect(outside).toHaveBeenCalledWith("https://github.com/Exowatt-ExoDyne/wiring");
  });
  it("flags a design the runs don't follow, and a partial history, as badges", () => {
    const load = { ...structuredClone(evidenceFixture), truncated: true };
    render(<DesignSection load={load} connections={[]} onRecord={vi.fn()} />);
    expect(within(screen.getByRole("heading", { name: /^Wiring design/ })).getByText("Partial")).toBeTruthy();
    cleanup();
    render(<DesignSection load={{ evidence: null, error: "HTTP 503", rejected: 0, truncated: false }} connections={[]} onRecord={vi.fn()} />);
    expect(within(screen.getByRole("heading", { name: /^Wiring design/ })).getByText("Unreadable")).toBeTruthy();
  });
});

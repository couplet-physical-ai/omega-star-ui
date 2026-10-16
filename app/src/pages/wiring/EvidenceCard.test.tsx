import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EvidenceCard } from "./EvidenceCard";
import { evidenceFixture } from "./__tests__/evidenceFixture";

afterEach(cleanup);

describe("Wiring design evidence card", () => {
  it("separates simulation from current operations and unknowns from zero", () => {
    const onRecord = vi.fn();
    render(<EvidenceCard load={evidenceFixture} connections={[]} onRecord={onRecord} />);
    expect(screen.getByText("Simulated design · bench")).toBeTruthy();
    expect(screen.getByText("19.92 kW")).toBeTruthy();
    expect(screen.getByText("Unknown")).toBeTruthy();
    expect(screen.getByText("29 links")).toBeTruthy();
    expect(screen.getByText("12 ea")).toBeTruthy();
    expect(screen.getByText("+ 1 unknown lengths")).toBeTruthy();
    fireEvent.click(screen.getByText("Omegastar record"));
    expect(onRecord).toHaveBeenCalledWith(evidenceFixture.evidence!.documentId);
  });
  it("shows a missing evidence explanation without inventing a model", () => {
    render(<EvidenceCard load={{ evidence: null, error: null, rejected: 0, truncated: false }} connections={[]} onRecord={vi.fn()} />);
    expect(screen.getByText(/No wiring design evidence/)).toBeTruthy();
    expect(screen.queryByText("19.92 kW")).toBeNull();
  });
  it("keeps failure and partial-history warnings visible", () => {
    render(<EvidenceCard load={{ evidence: null, error: "HTTP 503", rejected: 2, truncated: true }} connections={[]} onRecord={vi.fn()} />);
    expect(screen.getByText(/HTTP 503/)).toBeTruthy();
    expect(screen.getByText(/2 invalid evidence documents ignored/)).toBeTruthy();
  });
  it("renders untrusted text as text and never follows body URLs", () => {
    const load = structuredClone(evidenceFixture);
    load.evidence!.bom.equipment[0].label = '<img src=x onerror="alert(1)">';
    render(<EvidenceCard load={load} connections={[]} onRecord={vi.fn()} />);
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("a")?.getAttribute("href")).toBe("https://github.com/Exowatt-ExoDyne/wiring");
  });
});

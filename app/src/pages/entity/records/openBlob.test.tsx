// A stored file in a browser: PDFs, images, video and text open in a new tab from the same-origin
// bytes (never as a type that could run script); anything else downloads.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const meta = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../../../omega/data", () => ({ useQuery: () => ({ data: meta.current }) }));
vi.mock("../parts", () => ({ useEntityNav: () => ({ openUrl: vi.fn() }) }));

const { BlobFile } = await import("./File");
const { openBlobInTab, previewType, streamUrl } = await import("./openBlob");

const ID = "0190f5c2-7d1e-7a3b-9c4d-5e6f70819a2b";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("what opens in a tab", () => {
  it("PDF, raster images, video and text; HTML and SVG only as plain text", () => {
    expect(previewType("application/pdf", "a.pdf")).toBe("application/pdf");
    expect(previewType("image/png; charset=binary")).toBe("image/png");
    expect(previewType("video/mp4")).toBe("video/mp4");
    expect(previewType("text/markdown", "notes.md")).toBe("text/plain;charset=utf-8");
    expect(previewType("text/html")).toBe("text/plain;charset=utf-8");
    expect(previewType("image/svg+xml")).toBe("text/plain;charset=utf-8");
    expect(previewType("application/octet-stream", "run.log")).toBe("text/plain;charset=utf-8");
    expect(previewType(null, "scan.PDF")).toBe("application/pdf");
  });

  it("the rest downloads", () => {
    expect(previewType("application/zip", "a.zip")).toBeNull();
    expect(previewType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "a.xlsx")).toBeNull();
    expect(previewType("application/octet-stream", "part.step")).toBeNull();
  });

  it("streams same-origin rather than following the storage redirect", () => {
    expect(streamUrl(`/api/v1/blobs/${ID}/content`)).toBe(`/api/v1/blobs/${ID}/content?stream=true`);
  });
});

describe("opening in a tab", () => {
  it("opens the tab in the click, then shows the fetched bytes as the safe type", async () => {
    const tab = { opener: {}, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const fetchMock = vi.fn(async () => new Response("%PDF-1.7"));
    vi.stubGlobal("fetch", fetchMock);
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), "blob:pdf"));
    URL.revokeObjectURL = vi.fn();
    expect(await openBlobInTab(`/api/v1/blobs/${ID}/content`, "application/pdf")).toBe(true);
    expect(window.open).toHaveBeenCalledWith("", "_blank");
    expect(tab.opener).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(`/api/v1/blobs/${ID}/content?stream=true`, { credentials: "same-origin" });
    expect(tab.location.href).toBe("blob:pdf");
    expect(blobs[0].type).toBe("application/pdf");
  });

  it("a blocked tab resolves false; a failed fetch closes the tab", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    expect(await openBlobInTab("/x", "application/pdf")).toBe(false);
    const tab = { opener: {}, location: { href: "" }, close: vi.fn() };
    vi.mocked(window.open).mockReturnValue(tab as unknown as Window);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    await expect(openBlobInTab("/x", "application/pdf")).rejects.toThrow(/404/);
    expect(tab.close).toHaveBeenCalled();
  });
});

describe("the file card in a browser", () => {
  it("a PDF has Open (new tab) and Download", () => {
    meta.current = { id: ID, filename: "test-report.pdf", content_type: "application/pdf", size_bytes: 2048 };
    render(<BlobFile blobId={ID} />);
    expect(screen.getByRole("button", { name: "Open test-report.pdf in a new tab" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download test-report.pdf" }).getAttribute("download")).toBe("test-report.pdf");
    expect(screen.getAllByText(/^Open$|Open$/).length).toBe(1);
  });

  it("a zip only downloads", () => {
    meta.current = { id: ID, filename: "logs.zip", content_type: "application/zip", size_bytes: 2048 };
    render(<BlobFile blobId={ID} />);
    expect(screen.queryByRole("button", { name: /Open/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /^Open/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Download logs.zip" })).toBeTruthy();
  });

  it("a blocked tab says what to do", async () => {
    meta.current = { id: ID, filename: "a.txt", content_type: "text/plain", size_bytes: 3 };
    vi.spyOn(window, "open").mockReturnValue(null);
    render(<BlobFile blobId={ID} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a.txt in a new tab" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/blocked the new tab/));
  });
});

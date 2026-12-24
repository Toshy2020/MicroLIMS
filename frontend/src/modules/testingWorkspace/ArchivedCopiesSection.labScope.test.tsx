import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { toast } from "sonner";
import { ArchivedCopiesSection } from "./reportPrimitives";
import { ArchivedRecordsService, type ArchivedRecordSummary } from "./services/ArchivedRecordsService";
import { apiClient } from "../../services/apiClient";

// G47: archived copies of a Sample follow laboratory scope. The server sends a viewer who reads only
// some of the sample's laboratories a row with canDownload = false and nothing else.

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const fullRow: ArchivedRecordSummary = {
  id: 7,
  entityType: "Sample",
  entityId: 42,
  documentId: "FP2612042",
  fileName: "Sample_FP2612042_20261210.pdf",
  sizeBytes: 20480,
  contentSha256: "ABC",
  reason: "Approved",
  generatedByNameSnapshot: "Alpha Head",
  generatedAt: "2026-12-10T12:00:00Z",
  canDownload: true
};

const partialRow: ArchivedRecordSummary = {
  id: 8,
  entityType: "Sample",
  entityId: 42,
  generatedAt: "2026-12-11T12:00:00Z",
  canDownload: false
};

describe("ArchivedCopiesSection laboratory scope", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("shows a restricted copy with its date and the access sentence and no Download button", () => {
    render(<ArchivedCopiesSection copies={[partialRow]} onDownload={vi.fn()} />);

    const row = screen.getByTestId("archived-copy-restricted");
    expect(within(row).getByText(/Archived copy/)).toBeTruthy();
    expect(within(row).getByText(/2026/)).toBeTruthy();
    expect(within(row).getByText(/You need access to all of this sample's laboratories to open it/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
    expect(screen.queryByText("undefined")).toBeNull();
  });

  it("lists a restricted copy next to a full one; only the full one can be downloaded", async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn();
    render(<ArchivedCopiesSection copies={[partialRow, fullRow]} onDownload={onDownload} />);

    expect(screen.getAllByTestId("archived-copy-restricted")).toHaveLength(1);
    const buttons = screen.getAllByRole("button", { name: /download/i });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0]);
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(onDownload).toHaveBeenCalledWith(7, "Sample_FP2612042_20261210.pdf");
  });

  it("leaves a full row unchanged: reason, person, date, size and a Download button", () => {
    render(<ArchivedCopiesSection copies={[fullRow]} onDownload={vi.fn()} />);

    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getByText(/Alpha Head/)).toBeTruthy();
    expect(screen.getByText(/20 KB/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download Sample_FP2612042_20261210.pdf" })).toBeTruthy();
    expect(screen.queryByTestId("archived-copy-restricted")).toBeNull();
  });

  it("treats a row without canDownload as downloadable (an older server)", () => {
    const { canDownload: _ignored, ...legacy } = fullRow;
    void _ignored;
    render(<ArchivedCopiesSection copies={[legacy]} onDownload={vi.fn()} />);
    expect(screen.getByRole("button", { name: /download/i })).toBeTruthy();
  });
});

describe("ArchivedCopiesSection states and wording", () => {
  afterEach(() => cleanup());

  it("prints the exact date with its time zone and never the word undefined, NaN or null in a restricted row", () => {
    render(<ArchivedCopiesSection copies={[partialRow]} onDownload={vi.fn()} />);
    const row = screen.getByTestId("archived-copy-restricted");
    // Date, time and a time zone name, whatever zone the machine runs in.
    expect(row.textContent).toMatch(/11 Dec 2026, \d{2}:\d{2} \S+/);
    expect(row.textContent).not.toMatch(/undefined|NaN|null/);
  });

  it("shows nothing for an empty list", () => {
    const { container } = render(<ArchivedCopiesSection copies={[]} onDownload={vi.fn()} />);
    expect(container.textContent).toBe("");
  });

  it("shows the load error banner instead of the list", () => {
    render(<ArchivedCopiesSection copies={[partialRow]} onDownload={vi.fn()} error="The archived copies of this record could not be loaded. Reload the page to try again." />);
    expect(screen.getByRole("alert").textContent).toContain("could not be loaded");
    expect(screen.queryByTestId("archived-copy-restricted")).toBeNull();
  });

  it("uses one language for the visible button text and its accessible name", () => {
    render(<ArchivedCopiesSection copies={[fullRow]} onDownload={vi.fn()} />);
    const button = screen.getByRole("button", { name: /Download/ });
    expect(button.textContent).toBe("Download");
    expect(button.getAttribute("aria-label")).toBe("Download Sample_FP2612042_20261210.pdf");
  });

  it("keeps the restricted text in a dark ink, not the shared light grey", () => {
    render(<ArchivedCopiesSection copies={[partialRow]} onDownload={vi.fn()} />);
    const hint = screen.getByText(/You need access to all of this sample's laboratories to open it/);
    expect(hint.style.color).toBe("rgb(17, 17, 17)");
  });
});

describe("ArchivedRecordsService.download refusal", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads the server sentence out of a blob error body through the real apiClient interceptor", async () => {
    const message = "You need access to all of this sample's laboratories to open its archived copy.";
    const original = apiClient.defaults.adapter;
    apiClient.defaults.adapter = async (config) => {
      const response = {
        status: 403, statusText: "Forbidden", headers: {}, config,
        data: new Blob([JSON.stringify({ success: false, message })], { type: "application/json" })
      } as AxiosResponse;
      throw new AxiosError("Request failed with status code 403", "ERR_BAD_REQUEST", config, null, response);
    };
    try {
      await ArchivedRecordsService.download(8, "x.pdf");
    } finally {
      apiClient.defaults.adapter = original;
    }
    expect(toast.error).toHaveBeenCalledWith(message, { duration: Infinity });
  });

  it("keeps every failed download on screen, also when the server sent no sentence", async () => {
    vi.spyOn(apiClient, "get").mockRejectedValue(new Error("boom"));
    await ArchivedRecordsService.download(8, "x.pdf");
    expect(toast.error).toHaveBeenCalledWith("The archived copy could not be downloaded.", { duration: Infinity });
  });

  it("shows the server's own sentence and keeps it on screen when the download is refused", async () => {
    const message = "You need access to all of this sample's laboratories to open its archived copy.";
    const config = { headers: {} } as InternalAxiosRequestConfig;
    const response = { status: 403, data: { success: false, message }, statusText: "", headers: {}, config } as AxiosResponse;
    vi.spyOn(apiClient, "get").mockRejectedValue(new AxiosError("Request failed", "ERR_BAD_REQUEST", config, null, response));

    await ArchivedRecordsService.download(8, "x.pdf");

    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(message, { duration: Infinity });
  });
});

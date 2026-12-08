import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import userEvent from "@testing-library/user-event";
import { evidencePhotoFixture } from "../../components/photos/photoTestFixture";
import { evidencePhotoService } from "../../services/evidencePhotoService";
import { SampleReportPage } from "./SampleReportPage";

const mockGetSummary = vi.fn();
const mockGetArchived = vi.fn();

vi.mock("./services/SampleSummaryService", () => ({
  SampleSummaryService: { getSummary: (...args: unknown[]) => mockGetSummary(...args) }
}));
vi.mock("./services/ArchivedRecordsService", () => ({
  ArchivedRecordsService: { getForEntity: (...args: unknown[]) => mockGetArchived(...args) }
}));

const summary = {
  sampleId: 1,
  itemId: 42,
  labTimeZoneId: "UTC",
  referenceNumber: "FP1126009",
  category: "FinishedProduct",
  displayName: "Product X",
  status: "Approved",
  statusDisplay: "Approved",
  receivedAt: "2026-10-26T10:00:07Z",
  mfgDate: "2026-01-01T00:00:00Z",
  expDate: "2028-10-01T00:00:00Z",
  reviewedByName: "Rana Reviewer",
  reviewedAt: "2026-11-17T09:41:07Z",
  approvedByName: "Sami Head",
  approvedAt: "2026-11-17T10:41:07Z",
  signatures: [],
  testOrders: [
    {
      testOrderId: 201,
      testCode: "TAMC",
      testDisplayName: "Total Aerobic Microbial Count",
      specificationText: "< 100 CFU/g",
      sectionName: "Microbiology",
      status: "Reviewed",
      currentStep: "Reviewed",
      isSuperseded: false,
      outsourcedToLab: null,
      cancelledAtStep: null,
      cancelledAtStage: null,
      locations: [],
      incubations: [],
      results: [
        {
          rawValue: "10",
          interpretedValue: "10 CFU/g",
          type: "Numeric",
          enteredByName: "Amina Analyst",
          enteredAt: "2026-11-24T10:00:00Z"
        }
      ],
      countTestReadings: [],
      pathogenObservations: [],
      biochemicalResults: [],
      workflowHistory: [],
      analysis: null,
      sopCapture: {
        status: "Captured",
        documentMasterId: 10,
        documentCode: "SOP-RPT-01",
        title: "Microbial Limit Test",
        revisionId: 11,
        revisionNumber: "02",
        effectiveDateUtc: "2026-10-01T08:00:00Z",
        capturedAtUtc: "2026-10-02T09:00:00Z"
      },
      newerSopRevision: null
    },
    {
      testOrderId: 202,
      testCode: "TYMC",
      testDisplayName: "Total Yeasts and Moulds",
      specificationText: "< 10 CFU/g",
      sectionName: "Microbiology",
      status: "Reviewed",
      currentStep: "Reviewed",
      isSuperseded: false,
      outsourcedToLab: null,
      cancelledAtStep: null,
      cancelledAtStage: null,
      locations: [],
      incubations: [],
      results: [
        {
          rawValue: "0",
          interpretedValue: "0 CFU/g",
          type: "Numeric",
          enteredByName: "Amina Analyst",
          enteredAt: "2026-11-24T10:00:00Z"
        }
      ],
      countTestReadings: [],
      pathogenObservations: [],
      biochemicalResults: [],
      workflowHistory: [],
      analysis: null,
      sopCapture: null,
      newerSopRevision: null
    }
  ],
  timeline: [],
  certificate: { sample: { matrix: null, simple: null, methodDocuments: [] }, sections: [] }
};

beforeEach(() => {
  mockGetSummary.mockResolvedValue(summary);
  mockGetArchived.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("makes the printable appendix optional and shows no missing-photo warning for optional readings", async () => {
  const user = userEvent.setup();
  const photos = vi.spyOn(evidencePhotoService, "listForSample").mockResolvedValue([]);
  const [first, second] = summary.testOrders;
  mockGetSummary.mockResolvedValue({
    ...summary,
    testOrders: [{ ...first, countTestReadings: [{
      id: 77, stepName: "Reading", plateReadings: "10", dilutionFactor: 1, average: 10,
      calculatedResult: 10, reportedResult: "10 CFU/g", status: "WithinLimits",
      enteredByName: "Amina Analyst", enteredAt: "2026-11-24T10:00:00Z"
    }] }, second]
  });
  try {
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/samples/1/report"]}>
          <Routes><Route path="/samples/:id/report" element={<SampleReportPage />} /></Routes>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const include = await screen.findByRole("checkbox", { name: "Include photos" });
    expect(include).toHaveProperty("checked", false);
    expect(screen.queryByText("Evidence Photos Appendix")).toBeNull();
    expect(screen.queryByText(/missing photo|photo required/i)).toBeNull();
    await user.click(include);
    expect(screen.getByText("Evidence Photos Appendix")).toBeTruthy();
    expect(screen.getByText("No photos recorded.")).toBeTruthy();
    await user.click(include);
    expect(screen.queryByText("Evidence Photos Appendix")).toBeNull();
  } finally {
    photos.mockRestore();
  }
});

it("prints only active photos in the opted-in appendix and isolates appendix timestamps in Ltr", async () => {
  const user = userEvent.setup();
  mockGetSummary.mockResolvedValue({ ...summary, labTimeZoneId: "Africa/Cairo" });
  const photos = vi.spyOn(evidencePhotoService, "listForSample").mockResolvedValue([
    { ...evidencePhotoFixture, testOrderId: 201 },
    { ...evidencePhotoFixture, id: 6, testOrderId: 201, caption: "Voided plate", voidedAtUtc: "2030-05-10T15:00:00Z" }
  ]);
  const display = vi.spyOn(evidencePhotoService, "fetchDisplayBlob")
    .mockRejectedValueOnce(new Error("Image fetch failed"))
    .mockResolvedValue(new Blob(["photo"]));
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:report");
    static revokeObjectURL = vi.fn();
  });
  try {
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/samples/1/report"]}>
          <Routes><Route path="/samples/:id/report" element={<SampleReportPage />} /></Routes>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const include = await screen.findByRole("checkbox", { name: "Include photos" });
    expect(screen.queryByRole("img", { name: "Reference plate" })).toBeNull();
    await user.click(include);
    const appendix = screen.getByTestId("report-photos-appendix");
    const timestamp = appendix.querySelector("bdi[dir='ltr']");
    expect(timestamp?.textContent).toContain("17:30 EEST");
    const print = screen.getByRole("button", { name: "Print / Save PDF" });
    expect(print).toHaveProperty("disabled", true);
    expect((await screen.findByRole("alert")).textContent).toContain("An evidence photo could not be loaded");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    const image = await screen.findByRole("img", { name: "Reference plate" });
    expect(print).toHaveProperty("disabled", true);
    act(() => { image.dispatchEvent(new Event("error")); });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(print).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    const decoded = await screen.findByRole("img", { name: "Reference plate" });
    act(() => { decoded.dispatchEvent(new Event("load")); });
    expect(print).toHaveProperty("disabled", false);
    expect(screen.queryByText("Voided plate")).toBeNull();
    expect(display).toHaveBeenCalledTimes(3);
    for (const [id, signal] of display.mock.calls) {
      expect(id).toBe(5);
      expect(signal).toBeInstanceOf(AbortSignal);
    }
  } finally {
    photos.mockRestore();
    display.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("disables Print while the photo list is loading and retries a failed list fetch", async () => {
  const user = userEvent.setup();
  let resolveList!: (value: typeof evidencePhotoFixture[]) => void;
  let rejectList!: (reason?: unknown) => void;
  const firstList = new Promise<typeof evidencePhotoFixture[]>((res, rej) => {
    resolveList = res;
    rejectList = rej;
  });
  const secondList = new Promise<typeof evidencePhotoFixture[]>((res) => {
    resolveList = res;
  });
  const listForSample = vi.spyOn(evidencePhotoService, "listForSample")
    .mockReturnValueOnce(firstList)
    .mockReturnValueOnce(secondList);
  vi.spyOn(evidencePhotoService, "fetchDisplayBlob").mockResolvedValue(new Blob(["photo"]));
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:report");
    static revokeObjectURL = vi.fn();
  });
  try {
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/samples/1/report"]}>
          <Routes><Route path="/samples/:id/report" element={<SampleReportPage />} /></Routes>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const include = await screen.findByRole("checkbox", { name: "Include photos" });
    await user.click(include);
    const print = screen.getByRole("button", { name: "Print / Save PDF" });
    expect(print).toHaveProperty("disabled", true);
    await act(async () => { rejectList(new Error("Network failure")); });
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load plate photos.");
    expect(print).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(print).toHaveProperty("disabled", true);
    await act(async () => { resolveList([{ ...evidencePhotoFixture, testOrderId: 201 }]); });
    const img = await screen.findByRole("img", { name: "Reference plate" });
    expect(print).toHaveProperty("disabled", true);
    act(() => { img.dispatchEvent(new Event("load")); });
    expect(print).toHaveProperty("disabled", false);
    expect(listForSample).toHaveBeenCalledTimes(2);
  } finally {
    listForSample.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("ignores a late img.decode() settlement from an earlier load after Retry", async () => {
  const user = userEvent.setup();
  const photos = vi.spyOn(evidencePhotoService, "listForSample").mockResolvedValue([
    { ...evidencePhotoFixture, id: 5, testOrderId: 201, caption: "Plate 1" },
    { ...evidencePhotoFixture, id: 6, testOrderId: 201, caption: "Plate 2" },
    { ...evidencePhotoFixture, id: 7, testOrderId: 201, caption: "Plate 3" }
  ]);
  const display = vi.spyOn(evidencePhotoService, "fetchDisplayBlob").mockResolvedValue(new Blob(["photo"]));
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:report");
    static revokeObjectURL = vi.fn();
  });

  let resolveFirst1!: () => void;
  let resolveSecond1!: () => void;
  let rejectFirst3!: (reason?: unknown) => void;
  const firstDecode1 = new Promise<void>((res) => { resolveFirst1 = res; });
  const secondDecode1 = new Promise<void>((res) => { resolveSecond1 = res; });
  const firstDecode3 = new Promise<void>((_, rej) => { rejectFirst3 = rej; });
  let plate1Calls = 0;
  let plate3Calls = 0;
  const originalDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "decode");
  Object.defineProperty(HTMLImageElement.prototype, "decode", {
    configurable: true,
    value(this: HTMLImageElement) {
      if (this.alt === "Plate 1") {
        plate1Calls += 1;
        return plate1Calls === 1 ? firstDecode1 : secondDecode1;
      }
      if (this.alt === "Plate 3") {
        plate3Calls += 1;
        return plate3Calls === 1 ? firstDecode3 : Promise.resolve();
      }
      return Promise.resolve();
    }
  });

  try {
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/samples/1/report"]}>
          <Routes><Route path="/samples/:id/report" element={<SampleReportPage />} /></Routes>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const include = await screen.findByRole("checkbox", { name: "Include photos" });
    await user.click(include);

    const img1First = await screen.findByRole("img", { name: "Plate 1" });
    const img2First = await screen.findByRole("img", { name: "Plate 2" });
    const img3First = await screen.findByRole("img", { name: "Plate 3" });
    act(() => {
      img1First.dispatchEvent(new Event("load"));
      img3First.dispatchEvent(new Event("load"));
      img2First.dispatchEvent(new Event("error"));
    });

    const print = screen.getByRole("button", { name: "Print / Save PDF" });
    expect(print).toHaveProperty("disabled", true);
    await user.click(await screen.findByRole("button", { name: "Retry" }));

    const img1Retry = await screen.findByRole("img", { name: "Plate 1" });
    const img2Retry = await screen.findByRole("img", { name: "Plate 2" });
    const img3Retry = await screen.findByRole("img", { name: "Plate 3" });
    await act(async () => {
      img2Retry.dispatchEvent(new Event("load"));
      img3Retry.dispatchEvent(new Event("load"));
      img1Retry.dispatchEvent(new Event("load"));
    });
    expect(print).toHaveProperty("disabled", true);

    // Late resolution from the first Plate 1 load must not mark the retried load ready.
    await act(async () => {
      resolveFirst1();
    });
    expect(print).toHaveProperty("disabled", true);

    await act(async () => {
      resolveSecond1();
    });
    expect(print).toHaveProperty("disabled", false);

    // Late rejection from the first Plate 3 load must not fail the already-ready retried load.
    await act(async () => {
      rejectFirst3(new Error("Stale decode failure"));
    });
    expect(print).toHaveProperty("disabled", false);
    expect(screen.queryByRole("alert")).toBeNull();
  } finally {
    if (originalDecode) {
      Object.defineProperty(HTMLImageElement.prototype, "decode", originalDecode);
    } else {
      Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
    }
    photos.mockRestore();
    display.mockRestore();
    vi.unstubAllGlobals();
  }
});

describe("SampleReportPage SOP display", () => {
  it("renders captured SOP and pre-capture not-recorded text on test result cards", async () => {
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/samples/1/report"]}>
          <Routes>
            <Route path="/samples/:id/report" element={<SampleReportPage />} />
          </Routes>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await screen.findAllByText("FP1126009");
    expect(screen.getByText((_, el) => el?.tagName === "P" && (el.textContent ?? "").includes("SOP-RPT-01 rev. 02"))).toBeTruthy();
    expect(screen.getByText(/Microbial Limit Test/)).toBeTruthy();
    expect(screen.getByText("SOP not recorded")).toBeTruthy();
  });
});

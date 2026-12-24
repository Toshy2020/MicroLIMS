// Non-passing colour parity for physical output (W5-1.1 fix round 3).
//
// printParity.test.tsx hashes the passing path only. This file pins the colours
// that mark out-of-limit, rejected, destroyed, superseded and outsourced records.
// Every expected value below is a LITERAL copied from the pre-token-swap code
// (the untouched W5-1.1 base worktree), never read back from printTokens, so a
// wrong token mapping cannot make the expectation follow the bug.
//
// Inline colours are asserted through getComputedStyle (jsdom normalises hex to
// rgb()). CSS-class colours use var(--...) which jsdom cannot resolve, so for
// those the test asserts the rendered class and that the page's own <style>
// text contains the original literal declaration.
import type { ReactNode } from "react";
import { AxiosHeaders } from "axios";
import { ThemeProvider } from "@mui/material/styles";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../contexts/AuthContext";
import { evidencePhotoFixture } from "../components/photos/photoTestFixture";
import { CryovialReportPage } from "../modules/laboratoryConfiguration/cryovials/CryovialReportPage";
import { SampleCoaPage } from "../modules/testingWorkspace/SampleCoaPage";
import { LOCATION_STATUS_COLOR, SampleReportPage } from "../modules/testingWorkspace/SampleReportPage";
import type { SampleSummary, TestOrderSummaryDetail } from "../modules/testingWorkspace/types/sampleSummaryTypes";
import { apiClient } from "../services/apiClient";
import { signInForTest } from "../services/drafts/draftTestUtils";
import { getTheme } from "./index";
import { cryovial, sample } from "./printParityFixtures";

const originalAdapter = apiClient.defaults.adapter;
const originalTitle = document.title;

beforeEach(() => {
  signInForTest(51);
});

afterEach(() => {
  cleanup();
  document.title = originalTitle;
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function serve(responses: Map<string, unknown>) {
  apiClient.defaults.adapter = async (config) => {
    const url = config.url ?? "";
    if (!responses.has(url)) throw new Error("Unexpected fixture request " + url);
    const body = responses.get(url);
    return { config, data: body instanceof Blob ? body : { data: body }, status: 200, statusText: "OK", headers: new AxiosHeaders() };
  };
}

function renderAt(path: string, route: string, view: ReactNode) {
  return render(
    <ThemeProvider theme={getTheme("light")}>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={view} /></Routes></MemoryRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

const styleOf = (root: Element) =>
  Array.from(root.querySelectorAll("style")).map((s) => (s.textContent ?? "").replace(/\r/g, "")).join("\n");

// Original (base) status chip colours, as rgb() after jsdom normalisation.
const RGB = {
  green: "rgb(22, 163, 74)", // #16a34a
  amber: "rgb(245, 158, 11)", // #f59e0b
  orange: "rgb(234, 88, 12)", // #ea580c
  red: "rgb(220, 38, 38)", // #dc2626
  grey: "rgb(107, 114, 128)" // #6b7280
};

describe("non-passing print colours match the pre-token values", () => {
  it("pins LOCATION_STATUS_COLOR to the original hex per status", () => {
    expect(LOCATION_STATUS_COLOR).toEqual({
      WithinLimits: "#16a34a",
      LimitsNotConfigured: "#f59e0b",
      AlertLimitExceeded: "#f59e0b",
      ActionLimitExceeded: "#ea580c",
      OutOfSpecification: "#dc2626",
      Detected: "#dc2626",
      Absent: "#16a34a"
    });
  });

  it("prints each location status, superseded/outsourced and photo badges in the original colours", async () => {
    const user = userEvent.setup();
    const count = sample.testOrders[1];
    const statuses: [string, string, string][] = [
      ["Room OOS", "OutOfSpecification", RGB.red],
      ["Room Detected", "Detected", RGB.red],
      ["Room Action", "ActionLimitExceeded", RGB.orange],
      ["Room Alert", "AlertLimitExceeded", RGB.amber],
      ["Room NoLimits", "LimitsNotConfigured", RGB.amber]
    ];
    const locations = statuses.map(([name, status], index) => ({
      ...count.locations[0], locationKey: "k" + index, locationName: name, status,
      sampleLocationId: name === "Room OOS" ? 73 : null
    }));
    const analysis = (id: number, status: string) => ({
      id, testOrderId: id, analysisType: "Observation", equipmentId: null, equipmentCode: null, equipmentName: null,
      analysedAt: "2026-11-02T09:00:00Z", unitAmount: null, conditionsJson: null, validityRecordType: null,
      validityRecordId: null, enteredByName: "Analyst Two", enteredAt: "2026-11-02T09:00:00Z", comment: null,
      parameterResults: [{
        id: id, specificationId: 1, parameterName: "Parameter " + id, reportedValue: 1, reportedDisplay: "1 mg",
        unit: "mg", specLimit: "<= 0", resultBasis: null, comparisonStatus: status, overRange: false,
        belowLoq: false, calculationJson: null, stageReached: null, readings: []
      }]
    });
    const orders: TestOrderSummaryDetail[] = [
      { ...count, locations },
      { ...count, testOrderId: 303, testCode: "B-OOS", testDisplayName: "Out of spec analysis", locations: [], countTestReadings: [],
        analysis: analysis(303, "OutOfSpecification") } as TestOrderSummaryDetail,
      { ...count, testOrderId: 304, testCode: "C-SUP", testDisplayName: "Retested analysis", locations: [], countTestReadings: [],
        isSuperseded: true, outsourcedToLab: "Ext Lab", analysis: analysis(304, "WithinLimits") } as TestOrderSummaryDetail
    ];
    const photos = [
      { ...evidencePhotoFixture, id: 5, testOrderId: 301, sampleLocationId: 73, countTestReadingId: null },
      { ...evidencePhotoFixture, id: 6, testOrderId: 301, sampleLocationId: 73, countTestReadingId: null, caption: "Voided plate",
        addedLater: false, addedLaterReason: null, voidedAtUtc: "2026-11-02T10:00:00Z", voidedByName: "Alex Morgan", voidReason: "Wrong plate" }
    ];
    const blob = new Blob(["photo"], { type: "image/jpeg" });
    serve(new Map<string, unknown>([
      ["/samples/251/summary", { ...sample, testOrders: orders }], ["/archived-records", []],
      ["/evidence-photos/sample/251", photos],
      ["/evidence-photos/5/thumb", blob], ["/evidence-photos/6/thumb", blob]
    ]));
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = () => "blob:report-photo";
      static revokeObjectURL = () => {};
    });

    const { container } = renderAt("/samples/251/report", "/samples/:id/report", <SampleReportPage />);
    await user.click(await screen.findByRole("checkbox", { name: "Include photos" }));

    for (const [name, , rgb] of statuses) {
      await screen.findAllByText(name, { exact: false });
      const cell = Array.from(container.querySelectorAll("td.loc-name")).find((c) => c.textContent === name);
      const row = cell?.closest("tr");
      expect(row, name).not.toBeNull();
      const pill = Array.from(container.querySelectorAll(".result-pill")).find((c) => c.textContent?.startsWith(name));
      expect(pill?.classList.contains("is-danger"), name).toBe(true);
      const chip = row!.querySelector(".location-status-chip");
      expect(chip, name).not.toBeNull();
      expect(getComputedStyle(chip!).backgroundColor, name).toBe(rgb);
    }
    // The analysis card's own status chip uses the same map: OutOfSpecification is red.
    const analysisRow = screen.getByText("Parameter 303").closest("tr")!;
    expect(getComputedStyle(analysisRow.querySelector(".location-status-chip")!).backgroundColor).toBe(RGB.red);

    // Outsourced lab badge (#6b7280) on a superseded card.
    const outsourced = Array.from(container.querySelectorAll(".location-status-chip")).find((c) => c.textContent?.includes("Ext Lab"));
    expect(outsourced).toBeDefined();
    expect(getComputedStyle(outsourced!).backgroundColor).toBe(RGB.grey);
    const supersededCard = outsourced!.closest(".test-card");
    expect(supersededCard?.classList.contains("is-superseded")).toBe(true);
    expect(supersededCard?.textContent).toContain("Superseded");
    // Exception card: the failing icon and badge carry is-danger.
    expect(container.querySelector(".test-icon.is-danger")).not.toBeNull();

    // Photo badges: added later (amber) and voided (grey).
    const added = screen.getByRole("button", { name: "View photo Reference plate" }).nextElementSibling!.querySelector("span")!;
    expect(getComputedStyle(added).backgroundColor).toBe("rgb(254, 243, 199)"); // #FEF3C7
    expect(getComputedStyle(added).color).toBe("rgb(146, 64, 14)"); // #92400E
    const voided = screen.getByRole("button", { name: "View photo Voided plate" }).nextElementSibling!.querySelector("span")!;
    expect(getComputedStyle(voided).backgroundColor).toBe("rgb(243, 244, 246)"); // #F3F4F6
    expect(getComputedStyle(voided).color).toBe("rgb(75, 85, 99)"); // #4B5563

    // Class-based colours: the page style text keeps the original literals.
    const css = styleOf(container);
    for (const literal of [
      "--color-positive: #16a34a;", "--color-danger: #dc2626;", "--color-warning: #d97706;",
      ".status-badge.is-danger { background: rgba(220, 38, 38, 0.1); color: var(--color-danger); }",
      ".test-icon.is-danger { background: rgba(220, 38, 38, 0.12); color: var(--color-danger); }",
      ".test-icon.is-neutral { background: #e8e8e8; color: var(--color-text-tertiary); }",
      ".result-pill.is-danger { background: rgba(220, 38, 38, 0.1); color: var(--color-danger); }",
      ".status-badge.is-neutral { background: #eee; color: var(--color-text-secondary); }"
    ]) expect(css).toContain(literal);
  });

  it.each([
    ["Rejected", { approvalStatus: "Rejected", isDestroyed: false }, "Rejected"],
    ["Destroyed", { approvalStatus: "Approved", isDestroyed: true }, "Destroyed"]
  ])("prints a %s cryovial record with the danger badge", async (_name, patch, label) => {
    serve(new Map<string, unknown>([["/cryovials/312/summary", { ...cryovial, ...patch }], ["/archived-records", []]]));
    const { container } = renderAt("/cryovials/312/report", "/cryovials/:id/report", <CryovialReportPage />);
    const badge = (await screen.findByText(label, { selector: ".status-badge" })).closest(".status-badge")!;
    expect(badge.classList.contains("is-danger")).toBe(true);
    expect(container.querySelector(".test-icon.is-danger, .status-badge.is-danger svg")).not.toBeNull();
    const css = styleOf(container);
    expect(css).toContain("--color-danger: #dc2626;");
    expect(css).toContain(".status-badge.is-danger { background: rgba(220, 38, 38, 0.1); color: var(--color-danger); }");
  });

  it("prints a failing per-laboratory CoA with the original failing colours", async () => {
    const signature = (meaning: string, printedName: string, username: string, role: string, signedAt: string) => ({
      printedName, username, role, meaning, meaningText: `${meaning} by ${printedName}`, signedAt, comment: null
    });
    const section = (sectionId: number, sectionName: string) => ({
      sectionId, sectionCode: sectionName.slice(0, 3).toUpperCase(), sectionName, status: "Approved" as const, canView: true,
      reviewedByName: "Alex Morgan", reviewedAt: "2026-11-02T10:30:00Z", approvedByName: "Alex Morgan",
      approvedAt: "2026-11-03T14:45:00Z", approvalDecision: "Approve", certificateRemarks: null, coaAvailable: true,
      closedByName: null, closedAt: null, closeReason: null,
      signatures: [
        signature("Reviewed", "Alex Morgan", `alex.rev.${sectionId}`, "Reviewer", "2026-11-02T10:30:00Z"),
        signature("Approved", "Dana Head", `dana.head.${sectionId}`, "SectionHead", "2026-11-03T14:45:00Z")
      ]
    });
    const scope = (row: NonNullable<SampleSummary["certificate"]["sample"]["simple"]>["rows"][number], complies: boolean) => ({
      matrix: null, simple: { overallComplies: complies, rows: [row] }, supportingRows: [], complies,
      conclusionText: complies ? "Complies." : "Does not comply.", resultDate: "2026-11-02T09:30:00Z", methodDocuments: []
    });
    const rows = sample.certificate.sample.simple!.rows;
    const failing = { ...rows[0], conform: false, result: "90.0%" };
    const summary: SampleSummary = {
      ...sample, sections: [section(10, "Physicochemical"), section(20, "Microbiology")],
      certificate: {
        sample: scope(failing, false),
        sections: [{ sectionId: 10, sectionName: "Physicochemical", scope: scope(failing, false) },
          { sectionId: 20, sectionName: "Microbiology", scope: scope(rows[1], true) }]
      }
    };
    serve(new Map<string, unknown>([
      ["/samples/251/summary", summary], ["/archived-records", []], ["/evidence-photos/sample/251", []]
    ]));
    const { container } = renderAt("/samples/251/coa", "/samples/:id/coa", <SampleCoaPage />);
    await screen.findByText("Physicochemical Test Results");
    expect(screen.getByText("Microbiology Test Results")).toBeTruthy();
    // The signed blocks, from the recorded signatures (no legacy fallback, no Not signed).
    expect(screen.getByText("@dana.head.10 · Section head · Physicochemical")).toBeTruthy();
    expect(screen.getByText("@alex.rev.20 · Reviewer · Microbiology")).toBeTruthy();
    expect(container.textContent).toContain("Approved by Dana Head");
    expect(container.textContent).not.toContain("Not signed");
    expect(container.textContent).not.toContain("Signature record unavailable");
    expect(container.querySelector("td.r-fail")).not.toBeNull();
    expect(container.querySelector("td.r-pass")).not.toBeNull();
    expect(container.querySelector(".coa-overall.is-fail")).not.toBeNull();
    const failCell = container.querySelector("td.r-fail")!;
    expect(within(failCell as HTMLElement).getByText("90.0%")).toBeTruthy();
    const css = styleOf(container);
    for (const literal of [
      "--coa-header: #0B3B2E; --coa-green: #0F6B3F; --coa-green-bg: #E4F5EB;",
      "--coa-red: #B3261E; --coa-red-bg: #FCEBEA;",
      "table.coa-simple td.r-fail { color: var(--coa-red); font-weight: 700; background: var(--coa-red-bg); }",
      ".coa-overall { background: var(--coa-green-bg); border: 1px solid #7FCBA0;",
      ".coa-overall.is-fail { background: var(--coa-red-bg); border-color: #E7A19C; }"
    ]) expect(css).toContain(literal);
  });
});

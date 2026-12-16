import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { createTheme, ThemeProvider, useTheme } from "@mui/material/styles";
import { deepmerge } from "@mui/utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { LiveProvider } from "../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../contexts/testing/fakeLiveConnection";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { baseThemeOptions, darkThemeOptions } from "../../theme/palette";
import { BenchModeProvider } from "../../theme/BenchModeContext";
import { ThemeModeProvider } from "../../theme/ThemeModeContext";
import { SampleCoaPage } from "./SampleCoaPage";
import { SampleReportPage } from "./SampleReportPage";
import { SampleSummaryDialog } from "./SampleSummaryDialog";
import type { SampleSummary } from "./types/sampleSummaryTypes";

const darkHostTheme = createTheme(deepmerge(baseThemeOptions, darkThemeOptions));
const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ZONED_TIME_REGEX = /\d{2} [A-Za-z]{3} \d{4},? \d{2}:\d{2} (?:UTC|GMT[+-]\d+(?::\d{2})?|[A-Z]{2,5})/;

const baseSummary: SampleSummary = {
  sampleId: 251,
  referenceNumber: "FP-251",
  category: "FinishedProduct",
  displayName: "Amoxicillin 500 mg",
  productionStage: "Final",
  causeOfTesting: "Routine",
  batchNumber: "B-251",
  grade: null,
  version: 9,
  stability: {
    protocolId: 1,
    protocolNumber: "STAB-251",
    conditionCode: "25C/60RH",
    conditionLabel: "25°C / 60% RH",
    months: 6,
    batchNumber: "B-251",
    pullId: 1
  },
  retentionQuantity: null,
  retentionQuantityUnit: null,
  controlNumber: "CTRL-251",
  status: "Approved",
  statusDisplay: "Approved",
  overallStatus: "Approved",
  receivedByName: "Receiver User",
  receivedAt: "2026-11-01T08:15:00Z",
  sampledBy: "Sampler User",
  sampleQuantity: "20 tablets",
  mfgDate: "2026-10-01",
  expDate: "2028-10-01",
  waterSamplingPointCode: null,
  waterSamplingPointLocation: null,
  storageCondition: null,
  storageTimeHours: null,
  reviewedByName: "Alex Morgan",
  reviewedAt: "2026-11-02T10:30:00Z",
  approvedByName: "Alex Morgan",
  approvedAt: "2026-11-03T14:45:00Z",
  approvalDecision: "Approve",
  certificateRemarks: "Released for distribution.",
  preparation: null,
  testOrders: [
    {
      testOrderId: 302,
      testCode: "Z-ASSAY",
      testDisplayName: "Assay (HPLC)",
      specificationText: "95.0 - 105.0%",
      status: "Approved",
      currentStep: "Completed",
      isSuperseded: false,
      sectionId: 10,
      sectionName: "Physicochemical",
      cancelledAtStep: null,
      cancelledAtStage: null,
      incubations: [],
      results: [{ rawValue: "99.4%", interpretedValue: null, type: "Measurement", enteredByName: "Analyst One", enteredAt: "2026-11-02T09:00:00Z" }],
      countTestReadings: [],
      pathogenObservations: [],
      biochemicalResults: [],
      workflowHistory: [],
      locations: []
    },
    {
      testOrderId: 301,
      testCode: "A-TAMC",
      testDisplayName: "Total Aerobic Microbial Count",
      specificationText: "<= 100 CFU/g",
      status: "Approved",
      currentStep: "Completed",
      isSuperseded: false,
      sectionId: 20,
      sectionName: "Microbiology",
      cancelledAtStep: null,
      cancelledAtStage: null,
      incubations: [],
      results: [{ rawValue: "10 CFU/g", interpretedValue: null, type: "Count", enteredByName: "Analyst Two", enteredAt: "2026-11-02T09:30:00Z" }],
      countTestReadings: [],
      pathogenObservations: [],
      biochemicalResults: [],
      workflowHistory: [],
      locations: []
    }
  ],
  timeline: [
    { eventType: "SubmittedForReview", performedByName: "Analyst One", timestamp: "2026-11-02T09:45:00Z", comment: null, decision: null },
    { eventType: "ApprovalDecisionMade", performedByName: "Alex Morgan", timestamp: "2026-11-03T14:45:00Z", comment: null, decision: "Approve" }
  ],
  signatures: [
    {
      printedName: "Alex Morgan",
      username: "alex.rev",
      role: "Reviewer",
      meaning: "Reviewed",
      meaningText: "I reviewed the analytical data and confirm completeness.",
      signedAt: "2026-11-02T10:30:00Z",
      comment: "All raw chromatograms checked."
    },
    {
      printedName: "Alex Morgan",
      username: "alex.app",
      role: "SectionHead",
      meaning: "Approved",
      meaningText: "I approve release of this batch to specification.",
      signedAt: "2026-11-03T14:45:00Z",
      comment: null
    },
    {
      printedName: "Samira Haddad",
      username: "samira.qa",
      role: "QualityAssurance",
      meaning: "Responsibility",
      meaningText: "I take quality oversight responsibility for this record.",
      signedAt: "2026-11-04T07:10:00Z",
      comment: "Verified archival copy."
    }
  ],
  combinedCoaAvailable: true,
  allSectionsVisible: true,
  reviewSignature: { meaning: "Reviewed", meaningText: "Default server review statement." },
  decisionSignatures: {
    Approve: { meaning: "Approved", meaningText: "Default server approve statement." },
    Reject: { meaning: "Rejected", meaningText: "Default server reject statement." },
    RetestRetainedSample: { meaning: "RetestRequested", meaningText: "Default server retest statement." },
    NewSampleRequest: { meaning: "NewSampleRequested", meaningText: "Default server new sample statement." }
  },
  certificate: {
    sample: {
      matrix: null,
      simple: {
        overallComplies: true,
        rows: [
          {
            kind: "Tested",
            sectionId: 10,
            testOrderId: 302,
            testCode: "Z-ASSAY",
            testDisplayName: "Assay (HPLC)",
            specification: "95.0 - 105.0%",
            result: "99.4%",
            analystName: "Analyst One",
            analystAt: "2026-11-02T09:00:00Z",
            conform: true,
            limitsNotConfigured: false,
            noResult: false
          },
          {
            kind: "Tested",
            sectionId: 20,
            testOrderId: 301,
            testCode: "A-TAMC",
            testDisplayName: "Total Aerobic Microbial Count",
            specification: "<= 100 CFU/g",
            result: "10 CFU/g",
            analystName: "Analyst Two",
            analystAt: "2026-11-02T09:30:00Z",
            conform: true,
            limitsNotConfigured: false,
            noResult: false,
            reportableRetest: {
              referenceNumber: "FP-251-R1",
              retestNumber: 1,
              planRevision: 2,
              meaningText: "I authorize reporting this retest result.",
              signerFullName: "Dana Retest",
              signedAtUtc: "2026-11-02T16:20:00Z"
            }
          }
        ]
      },
      supportingRows: [],
      complies: true,
      conclusionText: "Complies with finished product specifications.",
      resultDate: "2026-11-02T09:30:00Z",
      methodDocuments: []
    },
    sections: []
  }
};

function installPrintAdapter(summary: SampleSummary, options?: { pdfBlob?: Blob; pdfStatus?: number; pdfError?: object }) {
  const requests: Array<{ method: string; url: string; params: unknown; headers: Record<string, string>; responseType?: string }> = [];
  let resolvePdf: ((res: AxiosResponse | Error) => void) | null = null;

  apiClient.defaults.adapter = async (config) => {
    const url = config.url ?? "";
    const method = (config.method ?? "get").toLowerCase();
    const reqHeaders = { ...config.headers.toJSON() } as Record<string, string>;
    requests.push({
      method,
      url,
      params: config.params,
      headers: reqHeaders,
      responseType: config.responseType
    });

    const reply = (status: number, data: unknown): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });

    if (url === `/samples/${summary.sampleId}/summary`) {
      return reply(200, { data: summary });
    }
    if (url === "/archived-records") {
      return reply(200, { data: [] });
    }
    if (url === `/evidence-photos/sample/${summary.sampleId}`) {
      return reply(200, { data: [] });
    }
    if (url === `/oos-investigations/for-sample/${summary.sampleId}`) {
      return reply(200, { data: [] });
    }
    if (url === `/actions/sample/${summary.sampleId}`) {
      return reply(200, { data: [] });
    }
    if (url === `/identification/samples/${summary.sampleId}/requirements`) {
      return reply(200, { data: { requirements: [], allMet: true } });
    }
    if (method === "post" && url === "/labels/status") {
      return reply(200, { data: [] });
    }
    if (url.startsWith(`/samples/${summary.sampleId}/summary/pdf`)) {
      const outcome = await new Promise<AxiosResponse | Error>((resolve) => {
        if (options?.pdfStatus && options.pdfStatus >= 400) {
          resolvePdf = resolve;
          return;
        }
        resolvePdf = resolve;
      });
      if (outcome instanceof Error) throw outcome;
      return outcome;
    }

    throw new Error(`Unexpected ${method.toUpperCase()} ${url}`);
  };

  return {
    requests,
    resolvePdfSuccess: (blob: Blob) => {
      if (!resolvePdf) throw new Error("No pending PDF request");
      const fn = resolvePdf;
      resolvePdf = null;
      fn({
        config: { headers: new AxiosHeaders() },
        data: blob,
        status: 200,
        statusText: "200",
        headers: new AxiosHeaders()
      });
    },
    rejectPdf: (status: number, body: object) => {
      if (!resolvePdf) throw new Error("No pending PDF request");
      const fn = resolvePdf;
      resolvePdf = null;
      const blob = new Blob([JSON.stringify(body)], { type: "application/json" });
      const response: AxiosResponse = {
        config: { headers: new AxiosHeaders() },
        data: blob,
        status,
        statusText: String(status),
        headers: new AxiosHeaders({ "content-type": "application/json" })
      };
      fn(new AxiosError("Request failed", undefined, response.config, undefined, response));
    }
  };
}

function DarkThemeProbe() {
  const theme = useTheme();
  return <output data-testid="host-theme-mode">{theme.palette.mode}</output>;
}

describe("Row 25 — SampleReportPage print surface", () => {
  it("requests GET /samples/{id}/summary without forCertificate, renders every signature card with distinct username, zoned time and meaningText, keeps server test order, uses PinnedLightTheme in dark host, and calls window.print()", async () => {
    vi.stubEnv("TZ", "UTC");
    const printSpy = vi.fn();
    vi.stubGlobal("print", printSpy);
    const { requests } = installPrintAdapter(baseSummary);
    signInForTest(11);
    const user = userEvent.setup();

    const { container } = render(
      <ThemeProvider theme={darkHostTheme}>
        <DarkThemeProbe />
        <MemoryRouter initialEntries={["/samples/251/report"]}>
          <Routes>
            <Route path="/samples/:id/report" element={<SampleReportPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
    );

    expect(screen.getByTestId("host-theme-mode").textContent).toBe("dark");
    await screen.findAllByText("FP-251");

    const summaryCall = requests.find((r) => r.url === "/samples/251/summary");
    expect(summaryCall).toStrictEqual({
      method: "get",
      url: "/samples/251/summary",
      params: undefined,
      headers: {
        Accept: "application/json, text/plain, */*",
        Authorization: "Bearer h.e30=.s"
      },
      responseType: undefined
    });

    // Server order preserved on test cards (Z-ASSAY before A-TAMC, not client-sorted)
    const testCardTitles = Array.from(container.querySelectorAll(".test-card .test-card-header .test-title")).map((el) => el.textContent?.trim());
    expect(testCardTitles).toStrictEqual(["Z-ASSAY: Assay (HPLC)", "A-TAMC: Total Aerobic Microbial Count"]);

    // Every signature card carries its own name, @username, humanized role, zoned time, meaningText, and optional comment
    const cards = Array.from(container.querySelectorAll(".signature-card"));
    expect(cards).toHaveLength(3);

    const actualCards = cards.map((card) => ({
      name: card.querySelector(".sig-name")?.textContent,
      username: card.querySelector(".sig-username")?.textContent,
      role: card.querySelector(".sig-role")?.textContent,
      time: card.querySelector(".sig-time")?.textContent ?? "",
      meaning: card.querySelector(".sig-meaning")?.textContent,
      comment: card.querySelector(".sig-comment")?.textContent ?? null
    }));

    expect(actualCards).toStrictEqual([
      {
        name: "Alex Morgan",
        username: "@alex.rev",
        role: "Reviewer",
        time: "02 Nov 2026, 10:30 UTC",
        meaning: "Meaning: I reviewed the analytical data and confirm completeness.",
        comment: "“All raw chromatograms checked.”"
      },
      {
        name: "Alex Morgan",
        username: "@alex.app",
        role: "Section head",
        time: "03 Nov 2026, 14:45 UTC",
        meaning: "Meaning: I approve release of this batch to specification.",
        comment: null
      },
      {
        name: "Samira Haddad",
        username: "@samira.qa",
        role: "Quality assurance",
        time: "04 Nov 2026, 07:10 UTC",
        meaning: "Meaning: I take quality oversight responsibility for this record.",
        comment: "“Verified archival copy.”"
      }
    ]);

    for (const card of actualCards) {
      expect(card.time).toMatch(ZONED_TIME_REGEX);
    }
    const reportChip = screen.getByText(/STAB-251/).closest(".MuiChip-root") as HTMLElement;
    expect(getComputedStyle(reportChip).backgroundColor).toBe("rgb(230, 238, 251)");
    expect(getComputedStyle(reportChip).color).toBe("rgb(29, 78, 150)");

    await user.click(screen.getByRole("button", { name: "Print / Save PDF" }));
    expect(printSpy).toHaveBeenCalledTimes(1);
  });
});

describe("Row 25 — SampleCoaPage print surface, variants, and signature manifestation", () => {
  it("requests GET /samples/{id}/summary?forCertificate=true, keeps server row order, prints reportable retest with zoned timestamp, forces PinnedLightTheme over dark host, and calls window.print()", async () => {
    vi.stubEnv("TZ", "UTC");
    const printSpy = vi.fn();
    vi.stubGlobal("print", printSpy);
    const { requests } = installPrintAdapter(baseSummary);
    signInForTest(11);
    const user = userEvent.setup();

    const { container } = render(
      <ThemeProvider theme={darkHostTheme}>
        <DarkThemeProbe />
        <MemoryRouter initialEntries={["/samples/251/coa"]}>
          <Routes>
            <Route path="/samples/:id/coa" element={<SampleCoaPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
    );

    expect(screen.getByTestId("host-theme-mode").textContent).toBe("dark");
    await screen.findByText("Certificate of Analysis");
    const coaChip = screen.getByText(/STAB-251/).closest(".MuiChip-root") as HTMLElement;
    expect(getComputedStyle(coaChip).backgroundColor).toBe("rgb(230, 238, 251)");
    expect(getComputedStyle(coaChip).color).toBe("rgb(29, 78, 150)");

    const summaryCall = requests.find((r) => r.url === "/samples/251/summary");
    expect(summaryCall).toStrictEqual({
      method: "get",
      url: "/samples/251/summary",
      params: { forCertificate: true },
      headers: {
        Accept: "application/json, text/plain, */*",
        Authorization: "Bearer h.e30=.s"
      },
      responseType: undefined
    });

    // Server row order preserved (Z-ASSAY row first, A-TAMC second)
    const rowLabels = Array.from(container.querySelectorAll("table.coa-simple tbody tr td:first-child")).map((td) => td.textContent ?? "");
    expect(rowLabels[0]).toContain("Assay (HPLC)");
    expect(rowLabels[1]).toContain("Total Aerobic Microbial Count");
    expect(rowLabels[1]).toContain("FP-251-R1");
    expect(rowLabels[1]).toContain("Dana Retest");
    expect(rowLabels[1]).toContain("I authorize reporting this retest result.");
    expect(rowLabels[1]).toMatch(ZONED_TIME_REGEX);

    await user.click(screen.getByRole("button", { name: "Print / Save PDF" }));
    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it("GMP DEFECT (pinned): single-section CoA omits @username, drops repeated/extra signatures via lastSignatureByMeaning, and leaves same-named reviewer/approver indistinguishable", async () => {
    vi.stubEnv("TZ", "UTC");
    const repeatedSummary: SampleSummary = {
      ...baseSummary,
      sampleId: 252,
      signatures: [
        {
          printedName: "First Reviewer",
          username: "rev.one",
          role: "Reviewer",
          meaning: "Reviewed",
          meaningText: "Earlier review statement that gets dropped.",
          signedAt: "2026-11-01T11:00:00Z",
          comment: null
        },
        ...baseSummary.signatures
      ]
    };
    installPrintAdapter(repeatedSummary);
    signInForTest(11);

    const { container } = render(
      <MemoryRouter initialEntries={["/samples/252/coa"]}>
        <Routes>
          <Route path="/samples/:id/coa" element={<SampleCoaPage />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("Certificate of Analysis");
    const blocks = Array.from(container.querySelectorAll(".coa-sig-block")).map((el) => ({
      name: el.querySelector(".sn")?.textContent,
      role: el.querySelector(".sr")?.textContent,
      meaning: el.querySelector(".sm")?.textContent,
      time: el.querySelector(".st")?.textContent ?? ""
    }));

    expect(blocks).toStrictEqual([
      {
        name: "Alex Morgan",
        role: "Reviewer",
        meaning: '"I reviewed the analytical data and confirm completeness."',
        time: "02 Nov 2026, 10:30 UTC"
      },
      {
        name: "Alex Morgan",
        role: "Section head",
        meaning: '"I approve release of this batch to specification."',
        time: "03 Nov 2026, 14:45 UTC"
      }
    ]);
    for (const block of blocks) {
      expect(block.time).toMatch(ZONED_TIME_REGEX);
    }
    // Omitted: @alex.rev / @alex.app, earlier Reviewer ("First Reviewer"), and Responsibility signer ("Samira Haddad")
    expect(container.textContent).not.toContain("alex.rev");
    expect(container.textContent).not.toContain("alex.app");
    expect(container.textContent).not.toContain("First Reviewer");
    expect(container.textContent).not.toContain("Samira Haddad");
  });

  it("GMP DEFECT (pinned): propagated outcome prints the Approver block with the Approve statement (SampleCoaPage.tsx:524-527)", async () => {
    vi.stubEnv("TZ", "UTC");
    const propagatedSummary: SampleSummary = {
      ...baseSummary,
      sampleId: 253,
      approvalDecision: "RetestRetainedSample",
      signatures: [baseSummary.signatures[0]]
    };
    installPrintAdapter(propagatedSummary);
    signInForTest(11);

    const { container } = render(
      <MemoryRouter initialEntries={["/samples/253/coa"]}>
        <Routes>
          <Route path="/samples/:id/coa" element={<SampleCoaPage />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("Certificate of Analysis");
    const blocks = Array.from(container.querySelectorAll(".coa-sig-block")).map((el) => ({
      name: el.querySelector(".sn")?.textContent,
      role: el.querySelector(".sr")?.textContent,
      meaning: el.querySelector(".sm")?.textContent,
      time: el.querySelector(".st")?.textContent ?? ""
    }));

    expect(blocks[1]).toStrictEqual({
      name: "Alex Morgan",
      role: "Approver",
      meaning: '"Default server approve statement."',
      time: "03 Nov 2026, 14:45 UTC"
    });
    expect(container.textContent).not.toContain("Default server retest statement.");
  });

  it("GMP DEFECT (pinned): multi-section CoA combined and per-section variants omit @username and per-signer meaningText, omit reviewers in combined view, hard-code Closed meaning, and force PinnedLightTheme", async () => {
    vi.stubEnv("TZ", "UTC");
    const multiSummary: SampleSummary = {
      ...baseSummary,
      sampleId: 254,
      status: "Rejected",
      signatures: [
        {
          printedName: "Jordan Lee",
          username: "jordan.chem",
          role: "Reviewer",
          meaning: "Reviewed",
          meaningText: "Chem-specific review attestation.",
          signedAt: "2026-11-02T09:00:00Z",
          comment: null
        },
        {
          printedName: "Jordan Lee",
          username: "jordan.micro",
          role: "Reviewer",
          meaning: "Reviewed",
          meaningText: "Micro-specific review attestation.",
          signedAt: "2026-11-02T11:00:00Z",
          comment: null
        },
        {
          printedName: "Taylor Brooks",
          username: "taylor.chem",
          role: "SectionHead",
          meaning: "Approved",
          meaningText: "Chem-specific approval attestation.",
          signedAt: "2026-11-03T10:00:00Z",
          comment: null
        },
        {
          printedName: "App Micro",
          username: "app.micro",
          role: "SectionHead",
          meaning: "Rejected",
          meaningText: "Micro-specific rejection attestation.",
          signedAt: "2026-11-03T12:00:00Z",
          comment: null
        },
        {
          printedName: "Closer Pack",
          username: "closer.pack",
          role: "SectionHead",
          meaning: "Closed",
          meaningText: "Server closing statement for packaging.",
          signedAt: "2026-11-03T13:00:00Z",
          comment: null
        }
      ],
      sections: [
        {
          sectionId: 10,
          sectionCode: "FP",
          sectionName: "Physicochemical",
          status: "Approved",
          canView: true,
          reviewedByName: "Jordan Lee",
          reviewedAt: "2026-11-02T09:00:00Z",
          approvedByName: "Taylor Brooks",
          approvedAt: "2026-11-03T10:00:00Z",
          approvalDecision: "Approve",
          certificateRemarks: "Chem remarks",
          coaAvailable: true,
          closedByName: null,
          closedAt: null,
          closeReason: null
        },
        {
          sectionId: 20,
          sectionCode: "MICRO",
          sectionName: "Microbiology",
          status: "Rejected",
          canView: true,
          reviewedByName: "Jordan Lee",
          reviewedAt: "2026-11-02T11:00:00Z",
          approvedByName: "App Micro",
          approvedAt: "2026-11-03T12:00:00Z",
          approvalDecision: "Reject",
          certificateRemarks: null,
          coaAvailable: false,
          closedByName: null,
          closedAt: null,
          closeReason: null
        },
        {
          sectionId: 30,
          sectionCode: "PACK",
          sectionName: "Packaging",
          status: "Closed",
          canView: true,
          reviewedByName: null,
          reviewedAt: null,
          approvedByName: null,
          approvedAt: null,
          approvalDecision: null,
          certificateRemarks: null,
          coaAvailable: false,
          closedByName: "Closer Pack",
          closedAt: "2026-11-03T13:00:00Z",
          closeReason: "Microbiology rejected batch"
        }
      ],
      testOrders: [
        baseSummary.testOrders[0],
        baseSummary.testOrders[1],
        {
          testOrderId: 303,
          testCode: "PK-1",
          testDisplayName: "Container Seal",
          specificationText: "Intact",
          status: "Cancelled",
          currentStep: "Incubation",
          isSuperseded: false,
          sectionId: 30,
          sectionName: "Packaging",
          cancelledAtStep: "Incubation",
          cancelledAtStage: 1,
          incubations: [],
          results: [],
          countTestReadings: [],
          pathogenObservations: [],
          biochemicalResults: [],
          workflowHistory: [],
          locations: []
        }
      ],
      certificate: {
        sample: baseSummary.certificate.sample,
        sections: [
          {
            sectionId: 10,
            sectionName: "Physicochemical",
            scope: {
              matrix: null,
              simple: {
                overallComplies: true,
                rows: [baseSummary.certificate.sample.simple!.rows[0]]
              },
              supportingRows: [],
              complies: true,
              conclusionText: "Physicochemical conforms.",
              resultDate: "2026-11-02T09:00:00Z",
              methodDocuments: []
            }
          }
        ]
      }
    };
    installPrintAdapter(multiSummary);
    signInForTest(11);
    const user = userEvent.setup();

    function VariantWrapper() {
      return (
        <ThemeProvider theme={darkHostTheme}>
          <DarkThemeProbe />
          <SampleCoaPage />
        </ThemeProvider>
      );
    }

    const { container } = render(
      <MemoryRouter initialEntries={["/samples/254/coa"]}>
        <Routes>
          <Route path="/samples/:id/coa" element={<VariantWrapper />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByTestId("host-theme-mode").textContent).toBe("dark");
    await screen.findByText("Certificate of Analysis");
    const combinedBtn = screen.getByRole("button", { name: "Combined" });
    const chemBtn = screen.getByRole("button", { name: "Physicochemical" });
    expect(combinedBtn.getAttribute("aria-pressed")).toBe("true");
    // PinnedLightTheme forces light-palette chip & MUI surfaces inside dark host
    const multiChip = screen.getByText(/STAB-251/).closest(".MuiChip-root") as HTMLElement;
    expect(getComputedStyle(multiChip).backgroundColor).toBe("rgb(230, 238, 251)");
    expect(getComputedStyle(multiChip).color).toBe("rgb(29, 78, 150)");

    // Cancelled test order inside closed section is explicitly printed
    expect(container.textContent).toContain("Container Seal: Not completed, testing closed (Incubation, stage 1).");

    const combinedBlocks = Array.from(container.querySelectorAll(".coa-sig-block")).map((el) => ({
      name: el.querySelector(".sn")?.textContent,
      role: el.querySelector(".sr")?.textContent,
      texts: Array.from(el.querySelectorAll(".sm")).map((m) => m.textContent),
      time: el.querySelector(".st")?.textContent ?? ""
    }));
    expect(combinedBlocks).toStrictEqual([
      {
        name: "Taylor Brooks",
        role: "Approver: Physicochemical",
        texts: ['"Default server approve statement."'],
        time: "03 Nov 2026, 10:00 UTC"
      },
      {
        name: "App Micro",
        role: "Rejected by Microbiology",
        texts: ['"Default server reject statement."'],
        time: "03 Nov 2026, 12:00 UTC"
      },
      {
        name: "Closer Pack",
        role: "Testing closed by Packaging",
        texts: [
          '"I am closing this laboratory\'s testing; it will not be resumed on this sample."',
          "Reason: Microbiology rejected batch"
        ],
        time: "03 Nov 2026, 13:00 UTC"
      }
    ]);
    // Combined variant omits reviewers, all @usernames, and all per-signer meaningText statements (hard-coding Closed)
    expect(container.textContent).not.toContain("Jordan Lee");
    expect(container.textContent).not.toContain("jordan.chem");
    expect(container.textContent).not.toContain("jordan.micro");
    expect(container.textContent).not.toContain("taylor.chem");
    expect(container.textContent).not.toContain("app.micro");
    expect(container.textContent).not.toContain("closer.pack");
    expect(container.textContent).not.toContain("Chem-specific approval attestation.");
    expect(container.textContent).not.toContain("Micro-specific rejection attestation.");
    expect(container.textContent).not.toContain("Server closing statement for packaging.");

    // Switch to multi-section per-section variant (Physicochemical): passes sig={undefined}, omitting @username & per-signer meaningText
    await user.click(chemBtn);
    await screen.findByText("Certificate of Analysis - Physicochemical");
    const sectionBlocks = Array.from(container.querySelectorAll(".coa-sig-block")).map((el) => ({
      name: el.querySelector(".sn")?.textContent,
      role: el.querySelector(".sr")?.textContent,
      meaning: el.querySelector(".sm")?.textContent,
      time: el.querySelector(".st")?.textContent ?? ""
    }));
    expect(sectionBlocks).toStrictEqual([
      {
        name: "Jordan Lee",
        role: "Reviewer",
        meaning: '"Default server review statement."',
        time: "02 Nov 2026, 09:00 UTC"
      },
      {
        name: "Taylor Brooks",
        role: "Approver",
        meaning: '"Default server approve statement."',
        time: "03 Nov 2026, 10:00 UTC"
      }
    ]);
    expect(container.textContent).not.toContain("jordan.chem");
    expect(container.textContent).not.toContain("taylor.chem");
    expect(container.textContent).not.toContain("Chem-specific review attestation.");
    expect(container.textContent).not.toContain("Chem-specific approval attestation.");
  });

  it("renders missing signature data as em-dash fallback without crashing", async () => {
    const missingSigSummary: SampleSummary = {
      ...baseSummary,
      sampleId: 255,
      reviewedByName: null,
      reviewedAt: null,
      approvedByName: null,
      approvedAt: null,
      signatures: [],
      reviewSignature: undefined,
      decisionSignatures: undefined
    };
    installPrintAdapter(missingSigSummary);
    signInForTest(11);

    const { container } = render(
      <MemoryRouter initialEntries={["/samples/255/coa"]}>
        <Routes>
          <Route path="/samples/:id/coa" element={<SampleCoaPage />} />
        </Routes>
      </MemoryRouter>
    );

    await screen.findByText("Certificate of Analysis");
    const blocks = Array.from(container.querySelectorAll(".coa-sig-block")).map((el) => ({
      name: el.querySelector(".sn")?.textContent,
      role: el.querySelector(".sr")?.textContent,
      meaning: el.querySelector(".sm")?.textContent ?? null,
      time: el.querySelector(".st")?.textContent
    }));
    expect(blocks).toStrictEqual([
      { name: "—", role: "Reviewer", meaning: null, time: "—" },
      { name: "—", role: "Approver", meaning: null, time: "—" }
    ]);
  });

  it("shows CoA ineligibility details for single-section InTesting and multi-section pending labs", async () => {
    const inTesting: SampleSummary = {
      ...baseSummary,
      sampleId: 256,
      status: "InTesting",
      combinedCoaAvailable: false
    };
    installPrintAdapter(inTesting);
    signInForTest(11);

    render(
      <MemoryRouter initialEntries={["/samples/256/coa"]}>
        <Routes>
          <Route path="/samples/:id/coa" element={<SampleCoaPage />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText(/only available once this sample has been approved or rejected/i)).toBeTruthy();

    cleanup();
    const multiPending: SampleSummary = {
      ...baseSummary,
      sampleId: 257,
      combinedCoaAvailable: false,
      sections: [
        {
          sectionId: 10, sectionCode: "FP", sectionName: "Physicochemical", status: "UnderReview",
          canView: true, reviewedByName: null, reviewedAt: null, approvedByName: null, approvedAt: null,
          approvalDecision: null, certificateRemarks: null, coaAvailable: false, closedByName: null, closedAt: null, closeReason: null
        },
        {
          sectionId: 20, sectionCode: "MICRO", sectionName: "Microbiology", status: "Rejected",
          canView: true, reviewedByName: null, reviewedAt: null, approvedByName: null, approvedAt: null,
          approvalDecision: "Reject", certificateRemarks: null, coaAvailable: false, closedByName: null, closedAt: null, closeReason: null
        }
      ]
    };
    installPrintAdapter(multiPending);
    signInForTest(11);
    render(
      <MemoryRouter initialEntries={["/samples/257/coa"]}>
        <Routes>
          <Route path="/samples/:id/coa" element={<SampleCoaPage />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText("Certificate of Analysis Not Available")).toBeTruthy();
    expect(screen.getByText(/Physicochemical/)).toBeTruthy();
    expect(screen.queryByText(/Microbiology/)).toBeNull();
  });
});

describe("Row 25 — SampleSummaryDialog PDF export", () => {
  it("downloads PDF with and without includePhotos=true, sends bearer, cleans up object URL, disables while pending, and surfaces 403/500 refusals with re-enabled button after timer advance", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
    const adapter = installPrintAdapter(baseSummary);
    signInForTest(11);
    const connection = createFakeLiveConnection();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    const createUrlSpy = vi.fn(() => "blob:pdf-object-251");
    const revokeUrlSpy = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: createUrlSpy, revokeObjectURL: revokeUrlSpy });

    const createdDownloads: Array<{ href: string; download: string }> = [];
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tagName, options);
      if (tagName.toLowerCase() === "a") {
        vi.spyOn(el as HTMLAnchorElement, "click").mockImplementation(() => {
          createdDownloads.push({
            href: (el as HTMLAnchorElement).getAttribute("href") ?? "",
            download: (el as HTMLAnchorElement).getAttribute("download") ?? ""
          });
        });
      }
      return el;
    }) as typeof document.createElement);

    render(
      <BenchModeProvider>
        <ThemeModeProvider>
          <MemoryRouter>
            <AuthProvider>
              <LiveProvider connection={connection}>
                <SampleSummaryDialog open sampleId={251} onClose={vi.fn()} />
              </LiveProvider>
            </AuthProvider>
          </MemoryRouter>
        </ThemeModeProvider>
      </BenchModeProvider>
    );

    const exportBtn = await screen.findByRole("button", { name: "Export PDF" });
    await user.click(exportBtn);

    await waitFor(() => expect(adapter.requests.some((r) => r.url === "/samples/251/summary/pdf")).toBe(true));
    expect(adapter.requests.find((r) => r.url === "/samples/251/summary/pdf")).toStrictEqual({
      method: "get",
      url: "/samples/251/summary/pdf",
      params: undefined,
      headers: {
        Accept: "application/json, text/plain, */*",
        Authorization: "Bearer h.e30=.s"
      },
      responseType: "blob"
    });
    expect(screen.getByRole("button", { name: "Exporting…" })).toHaveProperty("disabled", true);
    expect(createUrlSpy).not.toHaveBeenCalled();

    const stubPdfBlob = new Blob(["%PDF-1.4 stub"], { type: "application/pdf" });
    adapter.resolvePdfSuccess(stubPdfBlob);

    await waitFor(() => expect(revokeUrlSpy).toHaveBeenCalledWith("blob:pdf-object-251"));
    expect(createUrlSpy).toHaveBeenCalledWith(stubPdfBlob);
    expect(createdDownloads).toStrictEqual([{ href: "blob:pdf-object-251", download: "SampleSummary_FP-251.pdf" }]);
    expect(await screen.findByRole("button", { name: "Export PDF" })).toHaveProperty("disabled", false);

    // Toggle includePhotos=true and export again -> assert full request + bearer + responseType + pending state + download
    await user.click(screen.getByRole("checkbox", { name: "Include photos" }));
    await user.click(screen.getByRole("button", { name: "Export PDF" }));
    await waitFor(() => expect(adapter.requests.some((r) => r.url === "/samples/251/summary/pdf?includePhotos=true")).toBe(true));
    const expectedPhotoPdfReq = {
      method: "get",
      url: "/samples/251/summary/pdf?includePhotos=true",
      params: undefined,
      headers: {
        Accept: "application/json, text/plain, */*",
        Authorization: "Bearer h.e30=.s"
      },
      responseType: "blob"
    };
    expect(adapter.requests.find((r) => r.url === "/samples/251/summary/pdf?includePhotos=true")).toStrictEqual(expectedPhotoPdfReq);
    expect(screen.getByRole("button", { name: "Exporting…" })).toHaveProperty("disabled", true);

    adapter.resolvePdfSuccess(stubPdfBlob);
    await waitFor(() => expect(revokeUrlSpy).toHaveBeenCalledTimes(2));
    expect(createdDownloads).toStrictEqual([
      { href: "blob:pdf-object-251", download: "SampleSummary_FP-251.pdf" },
      { href: "blob:pdf-object-251", download: "SampleSummary_FP-251.pdf" }
    ]);
    expect(await screen.findByRole("button", { name: "Export PDF" })).toHaveProperty("disabled", false);

    // 403 Refusal decodes JSON error blob, does not download, re-enables button, and stays visible past timer advance
    await user.click(screen.getByRole("button", { name: "Export PDF" }));
    await waitFor(() => expect(adapter.requests.filter((r) => r.url === "/samples/251/summary/pdf?includePhotos=true")).toHaveLength(2));
    expect(adapter.requests.filter((r) => r.url === "/samples/251/summary/pdf?includePhotos=true")[1]).toStrictEqual(expectedPhotoPdfReq);
    expect(screen.getByRole("button", { name: "Exporting…" })).toHaveProperty("disabled", true);

    adapter.rejectPdf(403, { message: "Certificate generation blocked by open OOS." });
    expect(await screen.findByText("Certificate generation blocked by open OOS.")).toBeTruthy();
    expect(createUrlSpy).toHaveBeenCalledTimes(2);
    expect(revokeUrlSpy).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText("Certificate generation blocked by open OOS.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export PDF" })).toHaveProperty("disabled", false);

    // 500 Refusal on retry: full request + bearer + responseType, pending disabled, error stays and button re-enables after timer advance
    await user.click(screen.getByRole("button", { name: "Export PDF" }));
    await waitFor(() => expect(adapter.requests.filter((r) => r.url === "/samples/251/summary/pdf?includePhotos=true")).toHaveLength(3));
    expect(adapter.requests.filter((r) => r.url === "/samples/251/summary/pdf?includePhotos=true")[2]).toStrictEqual(expectedPhotoPdfReq);
    expect(screen.getByRole("button", { name: "Exporting…" })).toHaveProperty("disabled", true);

    adapter.rejectPdf(500, { message: "Internal report renderer failure." });
    expect(await screen.findByText("Internal report renderer failure.")).toBeTruthy();
    expect(createUrlSpy).toHaveBeenCalledTimes(2);
    expect(revokeUrlSpy).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText("Internal report renderer failure.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export PDF" })).toHaveProperty("disabled", false);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { i18n } from "../../../i18n";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { HplcSampleEntryPage } from "./HplcSampleEntryPage";
import { HplcWorkspaceService } from "../services/HplcWorkspaceService";
import type { HplcSampleEntryDto } from "../types";

const auth = vi.hoisted(() => ({
  current: {
    userId: 1,
    username: "admin",
    fullName: "System Admin",
    role: "SystemAdministrator" as string,
    permissions: [] as string[]
  }
}));

vi.mock("../../../contexts/AuthContext", () => ({
  useAuth: () => auth.current
}));

vi.mock("../services/HplcWorkspaceService", () => ({
  HplcWorkspaceService: {
    getSampleEntry: vi.fn(),
    getRun: vi.fn().mockResolvedValue(null),
    saveReplicates: vi.fn()
  }
}));

vi.mock("../../laboratoryConfiguration/masterDataSimple/services/HplcMethodService", () => ({
  HplcMethodService: { getById: vi.fn() }
}));

vi.mock("../evidence/ReportUploadPanel", () => ({
  ReportUploadPanel: () => null
}));

vi.mock("./SendForReviewDialog", () => ({
  SendForReviewDialog: () => null
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useParams: () => ({ instrumentId: "3", runId: "7", runSampleId: "101" }),
    useNavigate: () => vi.fn()
  };
});

// An editable, not-yet-submitted sample: the only thing that differs between
// the tests below is who is signed in.
const editableSample: HplcSampleEntryDto = {
  runSampleId: 101,
  hplcRunId: 7,
  runCode: "RUN-HPLC-2026-0001",
  sstCode: "SST-1",
  sstStatus: "Passed",
  testOrderId: 501,
  sampleNumber: "SMP-2026-0012",
  batchNumber: "B260901",
  productName: "Test Tablet",
  testCode: "HPLC-ASSAY",
  stageName: "Finished Product",
  status: "Assigned",
  basis: "Label",
  requiredReplicates: 1,
  methodWeights: [
    {
      hplcMethodAnalyteId: 10,
      analyteName: "Methanol",
      theoreticalWeightStdMg: 100,
      theoreticalWeightTestMg: 100
    }
  ],
  replicates: [
    {
      replicateNo: 1,
      actualWeightMg: 100,
      responses: [{ hplcMethodAnalyteId: 10, response: 5 }]
    }
  ],
  preview: [],
  official: [],
  evidence: [],
  editable: true,
  editableReason: null,
  submitted: false,
  canSubmit: true,
  canSubmitReason: null
} as unknown as HplcSampleEntryDto;

function renderPage() {
  return render(
    <PinnedLightTheme>
      <MemoryRouter initialEntries={["/hplc/3/run/7/sample/101"]}>
        <HplcSampleEntryPage />
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.mocked(HplcWorkspaceService.getSampleEntry).mockResolvedValue(editableSample);
});

afterEach(cleanup);

const isDisabled = (el: HTMLElement) => (el as HTMLButtonElement | HTMLInputElement).disabled;

describe("HplcSampleEntryPage operator controls", () => {
  it("gives a SystemAdministrator without Hplc.Operate read-only entry controls", async () => {
    auth.current = { ...auth.current, role: "SystemAdministrator", permissions: [] };
    renderPage();

    const sendButton = await screen.findByRole("button", { name: "Send for Review" });
    expect(isDisabled(sendButton)).toBe(true);

    const inputs = screen.getAllByRole("spinbutton");
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs) {
      expect(isDisabled(input)).toBe(true);
    }
  });

  it("enables the same entry controls for a user who holds Hplc.Operate", async () => {
    auth.current = { ...auth.current, role: "Analyst", permissions: ["Hplc.Operate"] };
    renderPage();

    const sendButton = await screen.findByRole("button", { name: "Send for Review" });
    await waitFor(() => expect(isDisabled(sendButton)).toBe(false));

    for (const input of screen.getAllByRole("spinbutton")) {
      expect(isDisabled(input)).toBe(false);
    }
  });
});

describe("HplcSampleEntryPage language change", () => {
  it("keeps typed replicate values when the interface language changes", async () => {
    auth.current = { ...auth.current, role: "Analyst", permissions: ["Hplc.Operate"] };
    const user = userEvent.setup();
    vi.mocked(HplcWorkspaceService.getSampleEntry).mockClear();
    renderPage();

    const input = (await screen.findAllByRole("spinbutton"))[0] as HTMLInputElement;
    await waitFor(() => expect(input.disabled).toBe(false));
    await user.clear(input);
    await user.type(input, "12.5");
    try {
      await act(async () => {
        await i18n.changeLanguage("ar");
      });
      expect(HplcWorkspaceService.getSampleEntry).toHaveBeenCalledTimes(1);
      expect(input.value).toBe("12.5");
    } finally {
      await act(async () => {
        await i18n.changeLanguage("en");
      });
    }
  });

  it("names the analytes the first result's limit does not cover on a retest", async () => {
    auth.current = { ...auth.current, role: "Analyst", permissions: ["Hplc.Operate"] };
    vi.mocked(HplcWorkspaceService.getSampleEntry).mockResolvedValue({
      ...editableSample, limitOfFirstResult: true, notInFirstResult: ["Caffeine"], notInThisVersion: ["Ethanol"]
    });
    renderPage();

    expect(await screen.findByText(/limit of this method version is used: Caffeine\./)).toBeTruthy();
    expect(screen.getByText(/not tested here: Ethanol\./)).toBeTruthy();
    expect(screen.getByText(/judged against the limit of the first result/)).toBeTruthy();
  });

  it("shows before any typing that a failed substance is missing from the method version", async () => {
    auth.current = { ...auth.current, role: "Analyst", permissions: ["Hplc.Operate"] };
    vi.mocked(HplcWorkspaceService.getSampleEntry).mockResolvedValue({
      ...editableSample, limitOfFirstResult: true, failedNotInVersion: ["Caffeine"], canSubmit: false
    });
    renderPage();

    expect(await screen.findByText(/Failed in the first result and not in this method version: Caffeine\./)).toBeTruthy();
  });
});

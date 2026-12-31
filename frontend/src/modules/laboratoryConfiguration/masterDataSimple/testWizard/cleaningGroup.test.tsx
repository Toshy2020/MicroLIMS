import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { resetDraftDb, signInForTest } from "../../../../services/drafts/draftTestUtils";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import * as laboratorySectionService from "../../../../services/laboratorySectionService";
import { masterDataUsageService } from "../../../../services/masterDataUsageService";
import { TestMasterWizard, type TestMasterWizardProps } from "./TestMasterWizard";

// Only the HTTP service layer is mocked; the real wizard runs (CLAUDE.md Rule 4.5).
vi.mock("../../../../services/masterDataOptions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../services/masterDataOptions")>();
  return {
    ...actual,
    masterDataOptions: {
      ...actual.masterDataOptions,
      getTestDefinitions: vi.fn().mockResolvedValue([]),
      validateTestDefinition: vi.fn().mockResolvedValue([]),
      getTestWorkflowSteps: vi.fn().mockResolvedValue([]),
      getTestDefinitionStageReplicates: vi.fn().mockResolvedValue([]),
      getMediaProducts: vi.fn().mockResolvedValue([]),
      getMediaIncubationConditions: vi.fn().mockResolvedValue([]),
      getOrganisms: vi.fn().mockResolvedValue([])
    }
  };
});
vi.mock("../../../../services/masterDataUsageService", () => ({ masterDataUsageService: { getUsage: vi.fn() } }));
vi.mock("../../../../services/laboratorySectionService", () => ({ getSections: vi.fn(), getMySections: vi.fn() }));
vi.mock("../services/HplcMethodService", () => ({ HplcMethodService: { getAll: vi.fn().mockResolvedValue([]) } }));
vi.mock("../services/SolutionMasterService", () => ({ SolutionMasterService: { getAll: vi.fn().mockResolvedValue([]) } }));
vi.mock("../services/MaterialMasterService", () => ({ MaterialMasterService: { getAll: vi.fn().mockResolvedValue([]) } }));

const fpSection = {
  sectionId: 1, sectionCode: "FP", sectionName: "Finished Product",
  departmentId: 1, departmentCode: "QC", departmentName: "Quality Control"
};

const stored: TestDefinitionOption = {
  id: 71, version: 2, code: "PH", displayName: "pH", sectionId: 1, isActive: true,
  workflowType: "Measurement", equationType: "Measurement", replicateCount: 3, evaluationBasis: "Mean",
  physchemArea: "FinishedProduct", cleaningGroup: "UvScan", cleaningTechnique: "UV"
};

function renderWizard(overrides: Partial<TestMasterWizardProps> = {}) {
  const onCreateWithSteps = vi.fn<TestMasterWizardProps["onCreateWithSteps"]>().mockResolvedValue({ ...stored, id: 901 });
  const onUpdateTest = vi.fn<TestMasterWizardProps["onUpdateTest"]>().mockResolvedValue(stored);
  render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <TestMasterWizard
            open
            lab="fp"
            area="fp"
            defaultSectionId={1}
            sections={[fpSection]}
            mySections={[fpSection]}
            hplcMethods={[]}
            onCreateWithSteps={onCreateWithSteps}
            onUpdateTest={onUpdateTest}
            onReloadDefinitions={vi.fn().mockResolvedValue(undefined)}
            onClose={vi.fn()}
            onSaved={vi.fn()}
            {...overrides}
          />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
  return { onCreateWithSteps, onUpdateTest, user: userEvent.setup() };
}

const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>("radio", { name });
const next = () => screen.getByRole("button", { name: /^Next$/i });

async function chooseWorkflow(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(screen.getByLabelText("Workflow Type"));
  await user.click(await screen.findByRole("option", { name }));
}

async function saveFromBasics(user: ReturnType<typeof userEvent.setup>) {
  const dialog = screen.getByRole("dialog");
  while (within(dialog).queryByRole("button", { name: /^Next$/i })) await user.click(next());
  const save = await within(dialog).findByRole<HTMLButtonElement>("button", { name: /^Save$/i });
  await waitFor(() => expect(save.disabled).toBe(false));
  await user.click(save);
}

describe("Test Master: group in after cleaning", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await resetDraftDb();
    signInForTest(7);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([fpSection]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([fpSection]);
    vi.mocked(masterDataUsageService.getUsage).mockResolvedValue({
      type: "TestDefinition", id: 71, openWorkCount: 0, historicalCount: 0, lines: []
    });
  });
  afterEach(cleanup);

  it("preselects nothing, refuses to go on without a choice, then sends the chosen group", async () => {
    const { user, onCreateWithSteps } = renderWizard();
    await chooseWorkflow(user, /^Measurement/);
    await user.type(screen.getByLabelText(/^Code/), "PH-CLEAN");
    await user.type(screen.getByLabelText(/^Display Name/), "pH after cleaning");

    expect(radio(/^UV scan/).checked).toBe(false);
    expect(radio(/^Other test/).checked).toBe(false);

    await user.click(next());
    expect(await screen.findAllByText("Choose the group of this test in after cleaning (UV scan or Other test).")).not.toHaveLength(0);
    expect(screen.queryByLabelText(/^Replicate Count/)).toBeNull();

    await user.click(radio(/^Other test/));
    await saveFromBasics(user);

    await waitFor(() => expect(onCreateWithSteps).toHaveBeenCalledTimes(1));
    expect(onCreateWithSteps.mock.calls[0][0].test).toMatchObject({
      code: "PH-CLEAN", workflowType: "Measurement", cleaningGroup: "OtherTest"
    });
  });

  it("locks a UV spectrophotometry test to UV scan", async () => {
    const { user } = renderWizard();
    await chooseWorkflow(user, /UV/);
    expect(radio(/^UV scan/).checked).toBe(true);
    expect(radio(/^UV scan/).disabled).toBe(true);
    expect(radio(/^Other test/).disabled).toBe(true);
    expect(screen.getByText("A UV spectrophotometry test is always a UV scan.")).toBeTruthy();
  });

  it("offers no group for an HPLC method assay", () => {
    renderWizard();
    expect(screen.queryByRole("radio", { name: /^UV scan/ })).toBeNull();
  });

  it("asks a raw and packaging test for a group only once finished product is included", async () => {
    const { user } = renderWizard({ area: "rmpm" });
    await chooseWorkflow(user, /^Measurement/);
    expect(screen.queryByRole("radio", { name: /^UV scan/ })).toBeNull();
    await user.type(screen.getByLabelText(/^Code/), "RM-PH");
    await user.type(screen.getByLabelText(/^Display Name/), "pH of raw material");
    await user.click(next());

    await user.click(await screen.findByRole("checkbox", { name: "Also used for FP" }));

    expect(radio(/^UV scan/).checked).toBe(false);
    expect(radio(/^Other test/).checked).toBe(false);
    await user.click(next());
    expect(await screen.findAllByText("Choose the group of this test in after cleaning (UV scan or Other test).")).not.toHaveLength(0);
  });

  it("warns when a stored test is moved and sends the new group on update", async () => {
    const { user, onUpdateTest } = renderWizard({ editingTest: stored });
    expect(radio(/^UV scan/).checked).toBe(true);
    expect(screen.queryByText("Before you save")).toBeNull();

    await user.click(radio(/^Other test/));
    expect(screen.getByText("Before you save")).toBeTruthy();
    expect(screen.getByText("Machine parts keep their limit. Check it in After Cleaning.")).toBeTruthy();
    await saveFromBasics(user);

    await waitFor(() => expect(onUpdateTest).toHaveBeenCalledTimes(1));
    expect(onUpdateTest.mock.calls[0][0]).toBe(71);
    expect(onUpdateTest.mock.calls[0][1]).toMatchObject({ code: "PH", cleaningGroup: "OtherTest" });
  });

  it("warns when a stored Other test becomes a UV spectrophotometry test", async () => {
    const { user } = renderWizard({ editingTest: { ...stored, cleaningGroup: "OtherTest", cleaningTechnique: "Other" } });
    expect(radio(/^Other test/).checked).toBe(true);
    expect(screen.queryByText("Before you save")).toBeNull();

    await chooseWorkflow(user, /UV/);

    expect(radio(/^UV scan/).checked).toBe(true);
    expect(screen.getByText("Before you save")).toBeTruthy();
  });

  it("shows the chosen group in the check step", async () => {
    const { user } = renderWizard({ editingTest: stored });
    await user.click(radio(/^Other test/));
    const dialog = screen.getByRole("dialog");
    while (within(dialog).queryByRole("button", { name: /^Next$/i })) await user.click(next());

    // The check step lists the value twice: in the summary and in the table of changes.
    const labels = await within(dialog).findAllByText("Group in after cleaning");
    const summary = labels.find((label) => label.tagName === "P")!;
    expect(summary.parentElement?.textContent).toContain("Other test");
    const changed = labels.find((label) => label.tagName === "TD")!;
    expect(changed.closest("tr")?.textContent).toMatch(/UV scan.*Other test/);
  });
});

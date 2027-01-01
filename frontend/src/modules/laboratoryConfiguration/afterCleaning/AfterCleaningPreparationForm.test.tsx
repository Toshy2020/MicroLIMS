import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AfterCleaningPreparationForm } from "./AfterCleaningPreparationForm";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";

const mockParts = [
  { id: 1, name: "Hopper" },
  { id: 2, name: "Nozzle" },
  { id: 3, name: "Tank" }
];

const mockPartConfigs: Record<number, { id: number; testType: string; testCode: string }[]> = {
  1: [
    { id: 11, testType: "Swab", testCode: "TAMC-Swab" },
    { id: 12, testType: "Rinse", testCode: "HPLC-Rinse" }
  ],
  2: [
    { id: 21, testType: "Swab", testCode: "TAMC-Swab" }
  ],
  3: [
    { id: 31, testType: "Swab", testCode: "UV-Clean" },
    { id: 32, testType: "Rinse", testCode: "HPLC-Clean" },
    { id: 33, testType: "Rinse", testCode: "ICP-Clean" }
  ]
};

const mockTestDefs: TestDefinitionOption[] = [
  {
    id: 1,
    code: "TAMC-Swab",
    displayName: "TAMC Swab",
    isActive: true,
    workflowType: "CountTest",
    sectionId: 1,
    section: { id: 1, name: "Microbiology", code: "MICRO" }
  },
  {
    id: 2,
    code: "HPLC-Rinse",
    displayName: "HPLC Rinse",
    isActive: true,
    workflowType: "QuantitativeTest",
    cleaningTechnique: "UV",
    sectionId: 2,
    section: { id: 2, name: "Physicochemical", code: "FP" }
  },
  {
    id: 3,
    code: "UV-Clean",
    displayName: "UV Clean Scan",
    isActive: true,
    workflowType: "Measurement",
    cleaningTechnique: "UV",
    sectionId: 2,
    section: { id: 2, name: "Physicochemical", code: "FP" }
  },
  {
    id: 4,
    code: "HPLC-Clean",
    displayName: "HPLC Clean Assay",
    isActive: true,
    workflowType: "HplcMethodAssay",
    cleaningTechnique: "HPLC",
    sectionId: 2,
    section: { id: 2, name: "Physicochemical", code: "FP" }
  },
  {
    id: 5,
    code: "ICP-Clean",
    displayName: "ICP Clean Assay",
    isActive: true,
    workflowType: "IcpMethodAssay",
    cleaningTechnique: "ICP",
    sectionId: 2,
    section: { id: 2, name: "Physicochemical", code: "FP" }
  }
];

const acServiceMock = vi.hoisted(() => ({
  getPartsForMachine: vi.fn(),
  getPartConfigurations: vi.fn(),
  prepare: vi.fn()
}));

vi.mock("./services/AfterCleaningPreparationService", () => ({
  AfterCleaningPreparationService: acServiceMock
}));

const testDefsMock = vi.hoisted(() => ({
  error: null as Error | null,
  reload: vi.fn().mockResolvedValue(undefined)
}));

vi.mock("../../../hooks/useTestDefinitions", () => ({
  useTestDefinitions: () => ({
    options: testDefsMock.error ? [] : mockTestDefs,
    loading: false,
    error: testDefsMock.error,
    reload: testDefsMock.reload,
    addNew: vi.fn()
  })
}));

vi.mock("../../monitoringPlan/components/MonitoringChecklist", () => ({
  MonitoringChecklist: () => <div data-testid="monitoring-checklist" />
}));

beforeEach(() => {
  testDefsMock.error = null;
  testDefsMock.reload.mockReset().mockResolvedValue(undefined);
  acServiceMock.getPartsForMachine.mockReset().mockResolvedValue(mockParts);
  acServiceMock.getPartConfigurations.mockReset().mockImplementation((partId: number) =>
    Promise.resolve(mockPartConfigs[partId] ?? [])
  );
  acServiceMock.prepare.mockReset().mockResolvedValue({});
});

afterEach(cleanup);

describe("AfterCleaningPreparationForm filtering", () => {
  it("offers only FP configurations when labSectionId is 2", async () => {
    const onComplete = vi.fn();
    render(
      <PinnedLightTheme>
        <AfterCleaningPreparationForm
          sampleId={456}
          machineId={10}
          cleaningTechniques={["UV"]}
          labSectionId={2}
          onComplete={onComplete}
        />
      </PinnedLightTheme>
    );

    await screen.findByText("Hopper");

    // Hopper has HPLC-Rinse; TAMC-Swab is not offered
    expect(screen.getByText("HPLC-Rinse")).toBeDefined();
    expect(screen.queryByText("TAMC-Swab")).toBeNull();

    // Nozzle has only TAMC-Swab, so for FP lab it has 0 allowed configs (disabled)
    const nozzleCard = screen.getByText("Nozzle").closest(".MuiCard-root");
    expect(nozzleCard).toBeDefined();

    // Select Hopper
    fireEvent.click(screen.getByText("Hopper"));

    // Confirm preparation
    const confirmButton = screen.getByRole("button", { name: /Start Testing/i });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      // Must only submit config 12 (HPLC-Rinse), never config 11 (TAMC-Swab)
      expect(acServiceMock.prepare).toHaveBeenCalledWith(456, [12], []);
      expect(onComplete).toHaveBeenCalled();
    });
  });

  it("offers only MICRO configurations when labSectionId is null", async () => {
    const onComplete = vi.fn();
    render(
      <PinnedLightTheme>
        <AfterCleaningPreparationForm
          sampleId={789}
          machineId={10}
          cleaningTechniques={null}
          labSectionId={null}
          onComplete={onComplete}
        />
      </PinnedLightTheme>
    );

    await screen.findByText("Hopper");

    // TAMC-Swab is offered; HPLC-Rinse is not offered
    expect(screen.getAllByText("TAMC-Swab").length).toBeGreaterThan(0);
    expect(screen.queryByText("HPLC-Rinse")).toBeNull();

    // Select Hopper and Nozzle
    fireEvent.click(screen.getByText("Hopper"));
    fireEvent.click(screen.getByText("Nozzle"));

    // Confirm preparation
    const confirmButton = screen.getByRole("button", { name: /Start Testing/i });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      // Must submit configs 11 and 21 (TAMC-Swab), not 12 (HPLC-Rinse)
      expect(acServiceMock.prepare).toHaveBeenCalledWith(789, [11, 21], []);
      expect(onComplete).toHaveBeenCalled();
    });
  });

  it("filters part configs by cleaningTechniques in physchem lab (UV only)", async () => {
    const onComplete = vi.fn();
    render(
      <PinnedLightTheme>
        <AfterCleaningPreparationForm
          sampleId={101}
          machineId={10}
          labSectionId={2}
          cleaningTechniques={["UV"]}
          onComplete={onComplete}
        />
      </PinnedLightTheme>
    );

    await screen.findByText("Tank");

    // Tank offers UV-Clean; HPLC-Clean and ICP-Clean are listed with why they cannot be chosen
    expect(screen.getByText("UV-Clean")).toBeDefined();
    expect(screen.getAllByText('Cannot be chosen: "HPLC" was not ticked at receipt.').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Cannot be chosen: "ICP" was not ticked at receipt.').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByText("Tank"));
    const confirmButton = screen.getByRole("button", { name: /Start Testing/i });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      // Config 31 is UV-Clean
      expect(acServiceMock.prepare).toHaveBeenCalledWith(101, [31], []);
      expect(onComplete).toHaveBeenCalled();
    });
  });

  it("filters part configs by cleaningTechniques in physchem lab (HPLC only)", async () => {
    const onComplete = vi.fn();
    render(
      <PinnedLightTheme>
        <AfterCleaningPreparationForm
          sampleId={102}
          machineId={10}
          labSectionId={2}
          cleaningTechniques={["HPLC"]}
          onComplete={onComplete}
        />
      </PinnedLightTheme>
    );

    await screen.findByText("Tank");

    expect(screen.getAllByText('Cannot be chosen: "UV" was not ticked at receipt.').length).toBeGreaterThan(0);
    expect(screen.getByText("HPLC-Clean")).toBeDefined();
    expect(screen.getAllByText('Cannot be chosen: "ICP" was not ticked at receipt.').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByText("Tank"));
    const confirmButton = screen.getByRole("button", { name: /Start Testing/i });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      // Config 32 is HPLC-Clean
      expect(acServiceMock.prepare).toHaveBeenCalledWith(102, [32], []);
      expect(onComplete).toHaveBeenCalled();
    });
  });

  it("offers multiple techniques when sample has UV and HPLC", async () => {
    const onComplete = vi.fn();
    render(
      <PinnedLightTheme>
        <AfterCleaningPreparationForm
          sampleId={103}
          machineId={10}
          labSectionId={2}
          cleaningTechniques={["UV", "HPLC"]}
          onComplete={onComplete}
        />
      </PinnedLightTheme>
    );

    await screen.findByText("Tank");

    expect(screen.getByText("UV-Clean")).toBeDefined();
    expect(screen.getByText("HPLC-Clean")).toBeDefined();
    expect(screen.getAllByText('Cannot be chosen: "ICP" was not ticked at receipt.').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByText("Tank"));
    const confirmButton = screen.getByRole("button", { name: /Start Testing/i });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      // Configs 31 (UV-Clean) and 32 (HPLC-Clean)
      expect(acServiceMock.prepare).toHaveBeenCalledWith(103, [31, 32], []);
      expect(onComplete).toHaveBeenCalled();
    });
  });

  it("shows LoadErrorAlert with Retry when test definitions fail to load", async () => {
    const user = userEvent.setup();
    testDefsMock.error = new Error("network down");
    render(
      <PinnedLightTheme>
        <AfterCleaningPreparationForm sampleId={104} machineId={10} cleaningTechniques={null} labSectionId={2} onComplete={vi.fn()} />
      </PinnedLightTheme>
    );
    expect(await screen.findByText("Could not load test definitions.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Start Testing/i })).toBeNull();
    await user.click(screen.getByRole("button", { name: /Retry/i }));
    expect(testDefsMock.reload).toHaveBeenCalledTimes(1);
  });
});

describe("AfterCleaningPreparationForm: tests that cannot be chosen", () => {
  const phDef: TestDefinitionOption = {
    id: 6,
    code: "PH-Clean",
    displayName: "pH",
    isActive: true,
    workflowType: "Measurement",
    cleaningTechnique: "Other",
    sectionId: 2,
    section: { id: 2, name: "Physicochemical", code: "FP" }
  };

  beforeEach(() => {
    mockTestDefs.push(phDef);
    acServiceMock.getPartConfigurations.mockImplementation((partId: number) =>
      Promise.resolve(
        {
          1: [{ id: 41, testType: "Rinse", testCode: "UV-Clean" }],
          2: [{ id: 51, testType: "Rinse", testCode: "HPLC-Clean" }],
          3: [
            { id: 61, testType: "Swab", testCode: "UV-Clean" },
            { id: 62, testType: "Rinse", testCode: "PH-Clean", isActive: true, needsLimitCheck: true }
          ]
        }[partId] ?? []
      )
    );
  });

  afterEach(() => {
    mockTestDefs.pop();
  });

  const renderForm = (ticks: string[]) =>
    render(
      <PinnedLightTheme>
        <AfterCleaningPreparationForm sampleId={200} machineId={10} labSectionId={2} cleaningTechniques={ticks} onComplete={vi.fn()} />
      </PinnedLightTheme>
    );

  it("lists an unticked test with its reason and sends only the ticked ones", async () => {
    const user = userEvent.setup();
    renderForm(["UV"]);
    await screen.findByText("Tank");

    expect(screen.getByText('Cannot be chosen: "Other tests" was not ticked at receipt.')).toBeTruthy();
    expect(screen.getAllByText('Cannot be chosen: "HPLC" was not ticked at receipt.').length).toBeGreaterThan(0);
    expect(screen.getByText("No test of this part can be chosen.")).toBeTruthy();
    expect(screen.queryByText(/No tests configured/i)).toBeNull();

    expect(screen.getByText("Nozzle").closest("button")?.disabled).toBe(true);
    await user.click(screen.getByText("Hopper"));
    await user.click(screen.getByText("Tank"));
    await user.click(screen.getByRole("button", { name: /Start Testing/i }));

    await waitFor(() => expect(acServiceMock.prepare).toHaveBeenCalledWith(200, [41, 61], []));
  });

  it("holds the whole part while an Other test still expects 'No peaks', and says which", async () => {
    const user = userEvent.setup();
    renderForm(["UV", "Other"]);
    await screen.findByText("Tank");

    expect(screen.getByText("Its limit still expects 'No peaks'. Correct it in After Cleaning.")).toBeTruthy();
    expect(screen.getByText(/This part must wait: correct the limit of PH-Clean/)).toBeTruthy();

    expect(screen.getByText("Tank").closest("button")?.disabled).toBe(true);
    await user.click(screen.getByText("Hopper"));
    await user.click(screen.getByRole("button", { name: /Start Testing/i }));

    await waitFor(() => expect(acServiceMock.prepare).toHaveBeenCalledWith(200, [41], []));
  });

  it("neither offers nor sends a limit or a part that is switched off", async () => {
    const user = userEvent.setup();
    acServiceMock.getPartsForMachine.mockResolvedValue([...mockParts.slice(0, 2), { ...mockParts[2], isActive: false }]);
    acServiceMock.getPartConfigurations.mockImplementation((partId: number) =>
      Promise.resolve(
        partId === 1
          ? [
              { id: 41, testType: "Rinse", testCode: "UV-Clean", isActive: true },
              { id: 63, testType: "Rinse", testCode: "PH-Clean", isActive: false, needsLimitCheck: true }
            ]
          : []
      )
    );
    renderForm(["UV", "Other"]);
    await screen.findByText("Hopper");

    expect(screen.queryByText("Tank")).toBeNull();
    expect(screen.queryByText("PH-Clean")).toBeNull();
    expect(screen.queryByText(/This part must wait/)).toBeNull();

    await user.click(screen.getByText("Hopper"));
    await user.click(screen.getByRole("button", { name: /Start Testing/i }));

    await waitFor(() => expect(acServiceMock.prepare).toHaveBeenCalledWith(200, [41], []));
  });

  it("shows a raw materials and packaging test with its reason and does not send it", async () => {
    const user = userEvent.setup();
    mockTestDefs.push({ ...phDef, id: 7, code: "RM-ONLY", inAfterCleaningArea: false });
    acServiceMock.getPartConfigurations.mockImplementation((partId: number) =>
      Promise.resolve(
        partId === 1
          ? [
              { id: 41, testType: "Rinse", testCode: "UV-Clean" },
              { id: 71, testType: "Rinse", testCode: "RM-ONLY", needsLimitCheck: true }
            ]
          : []
      )
    );
    try {
      renderForm(["UV", "Other"]);
      await screen.findByText("Hopper");

      expect(screen.getByText("RM-ONLY")).toBeTruthy();
      expect(screen.getByText("Cannot be chosen: this test is for raw materials and packaging only.")).toBeTruthy();
      // The reasons sit inside the card button, which may not hold a list.
      const card = screen.getByText("Hopper").closest("button")!;
      expect(card.querySelector("ul, ol, li")).toBeNull();
      expect(card.textContent).toMatch(/UV-Clean.*RM-ONLY.*raw materials and packaging only/);

      await user.click(screen.getByText("Hopper"));
      await user.click(screen.getByRole("button", { name: /Start Testing/i }));
      await waitFor(() => expect(acServiceMock.prepare).toHaveBeenCalledWith(200, [41], []));
    } finally {
      mockTestDefs.pop();
    }
  });
});

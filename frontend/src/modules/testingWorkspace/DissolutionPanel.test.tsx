import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { DissolutionPanel } from "./DissolutionPanel";
import { SpecificationService } from "../laboratoryConfiguration/specifications/services/SpecificationService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { EquipmentConfigurationService } from "../laboratoryConfiguration/masterDataSimple/services/EquipmentConfigurationService";
import { getSections } from "../../services/laboratorySectionService";
import { HplcWorkspaceService } from "../hplcWorkspace/services/HplcWorkspaceService";

vi.mock("../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ ResultRecorded: "Recorded ResultRecorded" })
}));
vi.mock("../laboratoryConfiguration/specifications/services/SpecificationService", () => ({
  SpecificationService: { getForTestOrder: vi.fn() }
}));
vi.mock("../../services/masterDataOptions", () => ({
  masterDataOptions: { getTestDefinitions: vi.fn() }
}));
vi.mock("../laboratoryConfiguration/masterDataSimple/services/EquipmentConfigurationService", () => ({
  EquipmentConfigurationService: { getConfiguredSummary: vi.fn() }
}));
vi.mock("../../services/laboratorySectionService", () => ({
  getSections: vi.fn()
}));
vi.mock("../hplcWorkspace/services/HplcWorkspaceService", () => ({
  HplcWorkspaceService: { getDissolutionStandard: vi.fn() }
}));

beforeEach(() => {
  startNewLabsSession();
  vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
    { id: 1, code: "DISS", displayName: "Dissolution" } as never
  ]);
  vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
    { id: 10, testCode: "DISS", parameterName: "Dissolution", limitType: "DissolutionQ", lowerLimit: 80, specLimit: "Q = 80%" } as never
  ]);
  vi.mocked(getSections).mockResolvedValue([]);
  vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([]);
  vi.mocked(HplcWorkspaceService.getDissolutionStandard).mockResolvedValue({
    standard: {
      hplcRunId: 1,
      equipmentId: 2,
      runCode: "RUN-1",
      sstCode: "SST-1",
      meanResponse: 1000,
      standardWeightMg: 10,
      purityPercent: 99.5,
      moisturePercent: 0.2,
      standardDilution: 100,
      cs: 0.0993
    }
  } as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("DissolutionPanel", () => {
  it("shows the recorded ResultRecorded meaning and stage 1 context in the signature dialog", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter><AuthProvider><PinnedLightTheme>
        <DissolutionPanel
          testOrderId={1}
          displayName="Dissolution"
          testCode="DISS"
          itemId={5}
          current={{ testName: "DISS", allStepsComplete: false }}
          onRecorded={vi.fn()}
        />
      </PinnedLightTheme></AuthProvider></MemoryRouter>
    );

    for (let i = 1; i <= 6; i++) {
      const input = await screen.findByLabelText(new RegExp(`Vessel ${i}`, "i"));
      await user.type(input, "1000");
    }
    await user.click(screen.getByRole("button", { name: /sign.*stage 1/i }));

    expect(await screen.findByText("Recorded ResultRecorded")).toBeTruthy();
    expect(screen.queryByText("I entered these stage 1 dissolution vessel results and am recording this test result.")).toBeNull();
    expect(screen.getByText("Stage 1")).toBeTruthy();
    expect(screen.getByText("900 mL")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign and record" })).toBeTruthy();
  });
});

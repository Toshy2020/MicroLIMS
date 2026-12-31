import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { DisintegrationPanel } from "./DisintegrationPanel";
import { SpecificationService } from "../laboratoryConfiguration/specifications/services/SpecificationService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { EquipmentConfigurationService } from "../laboratoryConfiguration/masterDataSimple/services/EquipmentConfigurationService";
import { getSections } from "../../services/laboratorySectionService";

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

beforeEach(() => {
  startNewLabsSession();
  vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
    { id: 1, code: "DISINT", displayName: "Disintegration", disintegrationStage1Units: 1, disintegrationStage2Units: 2 } as never
  ]);
  vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
    { id: 10, testCode: "DISINT", parameterName: "Disintegration", limitType: "DisintegrationTime", upperLimit: 15, specLimit: "NMT 15 min" } as never
  ]);
  vi.mocked(getSections).mockResolvedValue([]);
  vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("DisintegrationPanel", () => {
  it("shows the recorded ResultRecorded meaning and stage 1 context in the signature dialog", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter><AuthProvider><PinnedLightTheme>
        <DisintegrationPanel
          testOrderId={1}
          displayName="Disintegration"
          testCode="DISINT"
          itemId={5}
          current={{ testName: "DISINT", allStepsComplete: false }}
          onRecorded={vi.fn()}
        />
      </PinnedLightTheme></AuthProvider></MemoryRouter>
    );

    const unit1Input = await screen.findByLabelText(/Unit 1/i);
    await user.type(unit1Input, "5");
    await user.click(screen.getByRole("button", { name: /sign.*stage 1/i }));

    expect(await screen.findByText("Recorded ResultRecorded")).toBeTruthy();
    expect(screen.queryByText("I entered these stage 1 disintegration unit times and am recording this test result.")).toBeNull();
    expect(screen.getByText("Stage 1")).toBeTruthy();
    expect(screen.getByText("5 min")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign and record" })).toBeTruthy();
  });

  it("asks a retest for the units kept with the first result, not the ones configured today", async () => {
    render(
      <MemoryRouter><AuthProvider><PinnedLightTheme>
        <DisintegrationPanel
          testOrderId={1}
          displayName="Disintegration"
          testCode="DISINT"
          itemId={5}
          current={{ testName: "DISINT", allStepsComplete: false, firstResultSettings: { disintegrationStage1Units: 3 } }}
          onRecorded={vi.fn()}
        />
      </PinnedLightTheme></AuthProvider></MemoryRouter>
    );

    expect(await screen.findByLabelText(/Unit 3/i)).toBeTruthy();
    expect(screen.queryByLabelText(/Unit 4/i)).toBeNull();
  });
});

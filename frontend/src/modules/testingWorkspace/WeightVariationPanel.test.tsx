import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { WeightVariationPanel } from "./WeightVariationPanel";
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
  masterDataOptions: { getTestDefinitions: vi.fn(), getEquipment: vi.fn() }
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
    { id: 1, code: "WV", displayName: "Weight Variation", wvUnitCount: 1 } as never
  ]);
  vi.mocked(masterDataOptions.getEquipment).mockResolvedValue([]);
  vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
    { id: 10, testCode: "WV", parameterName: "Weight Variation", limitType: "WeightVariation", dosageForm: "Tablet", specLimit: "USP" } as never
  ]);
  vi.mocked(getSections).mockResolvedValue([]);
  vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("WeightVariationPanel", () => {
  it("shows the recorded ResultRecorded meaning and stage 1 context in the signature dialog", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter><AuthProvider><PinnedLightTheme>
        <WeightVariationPanel
          testOrderId={1}
          displayName="Weight Variation"
          testCode="WV"
          itemId={5}
          current={{ testName: "WV", allStepsComplete: false }}
          onRecorded={vi.fn()}
        />
      </PinnedLightTheme></AuthProvider></MemoryRouter>
    );

    const unit1Input = await screen.findByLabelText(/Unit 1/i);
    await user.type(unit1Input, "500");
    await user.click(screen.getByRole("button", { name: /sign.*stage 1/i }));

    const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
    expect(await sig.findByText("Recorded ResultRecorded")).toBeTruthy();
    expect(sig.queryByText("I entered these stage 1 weight variation unit weights and am recording this test result.")).toBeNull();
    expect(sig.getByText("Stage 1")).toBeTruthy();
    expect(sig.getByText("1")).toBeTruthy();
    expect(sig.getAllByText("Weight Variation").length).toBeGreaterThanOrEqual(1);
    expect(sig.getByRole("button", { name: "Sign and record" })).toBeTruthy();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { GravimetricPanel } from "./GravimetricPanel";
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
    { id: 1, code: "LOD", displayName: "Loss on Drying", replicateCount: 1, equationType: "GravimetricLoss", gravimetricUsesTare: false } as never
  ]);
  vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
    { id: 10, testCode: "LOD", parameterName: "Loss on Drying", specLimit: "NMT 5%", upperLimit: 5 } as never
  ]);
  vi.mocked(getSections).mockResolvedValue([]);
  vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("GravimetricPanel", () => {
  it("shows the recorded ResultRecorded meaning and gravimetric context in the signature dialog", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter><AuthProvider><PinnedLightTheme>
        <GravimetricPanel
          testOrderId={1}
          displayName="Loss on Drying"
          testCode="LOD"
          itemId={5}
          current={{ testName: "LOD", allStepsComplete: false }}
          onRecorded={vi.fn()}
        />
      </PinnedLightTheme></AuthProvider></MemoryRouter>
    );

    const initialInput = await screen.findByLabelText(/Rep 1.*Initial/i);
    const finalInput = screen.getByLabelText(/Rep 1.*Final/i);
    await user.type(initialInput, "10");
    await user.type(finalInput, "9.8");
    await user.click(screen.getByRole("button", { name: /sign and record result/i }));

    expect(await screen.findByText("Recorded ResultRecorded")).toBeTruthy();
    expect(screen.queryByText("I entered these gravimetric measurements and am recording this test result.")).toBeNull();
    expect(screen.getByText("Initial 10 g, final 9.8 g")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign and record" })).toBeTruthy();
  });
});

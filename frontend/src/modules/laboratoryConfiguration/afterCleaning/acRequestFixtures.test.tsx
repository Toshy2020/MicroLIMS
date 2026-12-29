import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AcCountTestPanel, AcMachinePanel, AcPartPanel, AcPathogenPanel } from "./components/AcPanels";
import { AfterCleaningConfigService } from "./services/AfterCleaningConfigService";
import type { Machine, MachinePart, PartConfig } from "./acConfigTypes";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";

const TEST_DEFS: TestDefinitionOption[] = [
  { id: 1, code: "TAMC-Swab", displayName: "TAMC Swab", isActive: true, workflowType: "CountTest", section: { id: 1, name: "Microbiology", code: "MICRO" } },
  { id: 2, code: "PATH-A", displayName: "Pathogen A", isActive: true, workflowType: "Observation", section: { id: 1, name: "Microbiology", code: "MICRO" } },
  { id: 3, code: "PATH-B", displayName: "Pathogen B", isActive: true, workflowType: "Observation", section: { id: 1, name: "Microbiology", code: "MICRO" } }
];

vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getTestDefinitions: vi.fn(async () => TEST_DEFS),
    getEditableTestCodes: vi.fn(async () => ["TAMC-Swab", "PATH-A", "PATH-B"])
  }
}));

vi.mock("./services/AfterCleaningConfigService", () => ({
  AfterCleaningConfigService: {
    getMachines: vi.fn(),
    updateMachine: vi.fn(),
    updateMachinePart: vi.fn(),
    getPartConfigurations: vi.fn(),
    createPartConfiguration: vi.fn(),
    updatePartConfiguration: vi.fn(),
    deletePartConfiguration: vi.fn()
  }
}));

const MACHINE: Machine = { id: 1, version: 2, name: "Filler 1", parts: [] };
const PART: MachinePart = { id: 5, version: 3, name: "Needles", machineId: 1 };
const COUNT_CFG: PartConfig = {
  id: 21,
  version: 4,
  machinePartId: 5,
  testType: "Swab",
  testCode: "TAMC-Swab",
  alertLimit: "10",
  actionLimit: "25",
  specLimit: "50",
  isPathogenTest: false,
  unit: "CFU/25 cm2"
};
const PATH_CFG: PartConfig = {
  id: 22,
  version: 1,
  machinePartId: 5,
  testType: "Pathogen",
  testCode: "PATH-A",
  alertLimit: "",
  actionLimit: "",
  specLimit: "",
  isPathogenTest: true,
  unit: ""
};

beforeEach(() => {
  vi.mocked(AfterCleaningConfigService.updateMachine).mockResolvedValue({ ...MACHINE, version: 3 });
  vi.mocked(AfterCleaningConfigService.updateMachinePart).mockResolvedValue({ ...PART, version: 4 });
  vi.mocked(AfterCleaningConfigService.updatePartConfiguration).mockResolvedValue({ ...COUNT_CFG, version: 5 });
  vi.mocked(AfterCleaningConfigService.createPartConfiguration).mockResolvedValue({ id: 23, version: 1 });
  vi.mocked(AfterCleaningConfigService.deletePartConfiguration).mockResolvedValue({} as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("After Cleaning request fixtures (baseline contract)", () => {
  it("captures machine, part, count config, and pathogen panel requests with If-Match versions", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AcMachinePanel open machine={MACHINE} onClose={vi.fn()} onSaved={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const machineInput = screen.getByDisplayValue("Filler 1");
    await user.clear(machineInput);
    await user.type(machineInput, "Filler 1A");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(AfterCleaningConfigService.updateMachine).toHaveBeenCalledWith(1, "Filler 1A", 2));

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AcPartPanel open part={PART} defaultMachineId={1} machines={[MACHINE]} onClose={vi.fn()} onSaved={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const partInput = screen.getByDisplayValue("Needles");
    await user.clear(partInput);
    await user.type(partInput, "Needles Set");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(AfterCleaningConfigService.updateMachinePart).toHaveBeenCalledWith(5, "Needles Set", 1, 3));

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AcCountTestPanel open part={PART} config={COUNT_CFG} editableCodes={new Set(["TAMC-Swab"])} onClose={vi.fn()} onSaved={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    // Wait for test definitions effect to settle before typing (current panel resets form when options arrive).
    await screen.findByDisplayValue(/TAMC-Swab/);
    const alertInput = document.getElementById("ac-limit-alert")!;
    await user.clear(alertInput);
    await user.type(alertInput, "8");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(AfterCleaningConfigService.updatePartConfiguration).toHaveBeenCalledWith(
        21,
        "Swab",
        "TAMC-Swab",
        "8",
        "25",
        "50",
        false,
        "CFU/25 cm2",
        4,
        undefined
      )
    );

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AcPathogenPanel open part={PART} configs={[PATH_CFG]} editableCodes={new Set(["PATH-A", "PATH-B"])} onClose={vi.fn()} onSaved={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const input = await screen.findByLabelText(/Pathogen tests/i);
    await user.click(input);
    await user.click(await screen.findByRole("option", { name: /Pathogen B/i }));
    await user.click(screen.getByRole("button", { name: /Save/i }));
    await waitFor(() =>
      expect(AfterCleaningConfigService.createPartConfiguration).toHaveBeenCalledWith(5, "Pathogen", "PATH-B", "", "", "", true, "")
    );
  });
});

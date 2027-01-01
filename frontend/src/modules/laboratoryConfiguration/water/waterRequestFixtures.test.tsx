import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { WaterDepartmentPanel } from "./components/WaterDepartmentPanel";
import { WaterLocationPanel } from "./components/WaterLocationPanel";
import { WaterConfigService } from "./services/WaterConfigService";
import type { SamplingConfig, SamplingPoint, WaterDept } from "./waterConfigTypes";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";

const TEST_OPTIONS: TestDefinitionOption[] = [
  {
    id: 1,
    code: "TAMC-Water",
    displayName: "Total aerobic microbial count",
    isActive: true,
    workflowType: "CountTest",
    section: { id: 1, name: "Microbiology", code: "MICRO" }
  },
  {
    id: 2,
    code: "PH",
    displayName: "pH",
    isActive: true,
    workflowType: "Measurement",
    section: { id: 2, name: "Physicochemical", code: "FP" }
  }
];

vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getTestDefinitions: vi.fn(async () => TEST_OPTIONS),
    getEditableTestCodes: vi.fn(async () => ["TAMC-Water", "PH"])
  }
}));

vi.mock("./services/WaterConfigService", () => ({
  WaterConfigService: {
    getWaterDepartments: vi.fn(),
    createWaterDepartment: vi.fn(),
    updateWaterDepartment: vi.fn(),
    getSamplingPoints: vi.fn(),
    createSamplingPoint: vi.fn(),
    updateSamplingPoint: vi.fn(),
    createSamplingConfiguration: vi.fn(),
    updateSamplingConfiguration: vi.fn(),
    setPointLabFrequency: vi.fn(),
    deletePointLabFrequency: vi.fn()
  }
}));

const DEPT: WaterDept = { id: 1, version: 3, name: "Purified water loop A", samplingPoints: [] };
const POINT: SamplingPoint = {
  id: 10,
  version: 7,
  code: "PW-01",
  location: "Filling line 1",
  testingFrequency: "Weekly on Monday",
  assignedTestCodes: ["TAMC-Water", "PH"],
  waterDepartmentId: 1,
  frequencyType: "Weekly",
  frequencyInterval: 1,
  samplingWeekday: "Monday",
  labFrequencies: [
    { id: 41, sectionId: 1, sectionCode: "MICRO", frequencyType: "Daily", frequencyInterval: 1, description: "Daily" }
  ]
};
const CONFIGS: SamplingConfig[] = [
  {
    id: 101,
    version: 4,
    waterSamplingPointId: 10,
    testCode: "TAMC-Water",
    alertLimit: "50",
    actionLimit: "80",
    specLimit: "100",
    unit: "CFU/mL"
  },
  {
    id: 102,
    version: 5,
    waterSamplingPointId: 10,
    testCode: "PH",
    alertLimit: "",
    actionLimit: "",
    specLimit: "6.5-8.5",
    unit: "pH",
    limitType: "Range",
    lowerLimit: 6.5,
    upperLimit: 8.5,
    lowerInclusive: true,
    upperInclusive: true,
    expectedResultText: ""
  }
];

beforeEach(() => {
  vi.mocked(WaterConfigService.createWaterDepartment).mockResolvedValue({ id: 2, version: 1, name: "WFI loop" });
  vi.mocked(WaterConfigService.updateWaterDepartment).mockResolvedValue({ ...DEPT, version: 4 });
  vi.mocked(WaterConfigService.createSamplingPoint).mockResolvedValue({ id: 20, version: 1, code: "PW-02" });
  vi.mocked(WaterConfigService.updateSamplingPoint).mockResolvedValue({ ...POINT, version: 8 });
  vi.mocked(WaterConfigService.createSamplingConfiguration).mockResolvedValue({ id: 201, version: 1 });
  vi.mocked(WaterConfigService.updateSamplingConfiguration).mockResolvedValue({ id: 101, version: 5 });
  vi.mocked(WaterConfigService.setPointLabFrequency).mockResolvedValue({
    id: 41,
    sectionId: 1,
    sectionCode: "MICRO",
    frequencyType: "Daily",
    frequencyInterval: 1,
    description: "Daily"
  });
  vi.mocked(WaterConfigService.deletePointLabFrequency).mockResolvedValue({} as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Water request fixtures (baseline contract)", () => {
  it("captures WaterDepartmentPanel create and update requests with If-Match version", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const { rerender } = render(
      <PinnedLightTheme>
        <MemoryRouter>
          <WaterDepartmentPanel open dept={null} onClose={vi.fn()} onSaved={onSaved} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    await user.type(screen.getByLabelText(/Name|System name/i), "WFI loop");
    await user.click(screen.getByRole("button", { name: /Add/i }));
    await waitFor(() => expect(WaterConfigService.createWaterDepartment).toHaveBeenCalledWith("WFI loop"));

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <WaterDepartmentPanel open dept={DEPT} onClose={vi.fn()} onSaved={onSaved} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const input = screen.getByDisplayValue("Purified water loop A");
    await user.clear(input);
    await user.type(input, "Purified water loop A2");
    await user.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() => expect(WaterConfigService.updateWaterDepartment).toHaveBeenCalledWith(1, "Purified water loop A2", 3));
  });

  it("captures WaterLocationPanel update point, count config, chemistry config, and lab frequency requests", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <WaterLocationPanel
            open
            point={POINT}
            defaultDepartmentId={1}
            departments={[DEPT]}
            configs={CONFIGS}
            isCountTest={(code) => code === "TAMC-Water"}
            editableCodes={new Set(["TAMC-Water", "PH"])}
            onClose={vi.fn()}
            onSaved={onSaved}
          />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    // Wait for test definitions effect to settle before typing (current panel resets form when options arrive).
    await waitFor(() => expect(screen.getByText("MICRO")).toBeTruthy());
    const alertInput = document.getElementById("water-limit-TAMC-Water-alert")!;
    await user.clear(alertInput);
    await user.type(alertInput, "40");

    const upperInput = document.getElementById("water-limit-PH-upper")!;
    await user.clear(upperInput);
    await user.type(upperInput, "8");

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(WaterConfigService.updateSamplingPoint).toHaveBeenCalledTimes(1));
    expect(WaterConfigService.updateSamplingPoint).toHaveBeenCalledWith(
      10,
      "PW-01",
      "Filling line 1",
      "Weekly on Monday",
      ["TAMC-Water", "PH"],
      1,
      7,
      { type: "Weekly", interval: 1, samplingWeekday: "Monday", anchorMonth: null, weekOfMonth: null }
    );
    expect(WaterConfigService.updateSamplingConfiguration).toHaveBeenCalledWith(
      101,
      "TAMC-Water",
      "40",
      "80",
      "100",
      "CFU/mL",
      4
    );
    expect(WaterConfigService.updateSamplingConfiguration).toHaveBeenCalledWith(
      102,
      "PH",
      null,
      null,
      "6.5-8",
      "pH",
      5,
      "Range",
      6.5,
      8,
      true,
      true,
      ""
    );

    const microRow = within(screen.getByTestId("lab-freq-row-MICRO"));
    await user.click(microRow.getByRole("button", { name: "Reset to default" }));
    await waitFor(() => expect(WaterConfigService.deletePointLabFrequency).toHaveBeenCalledWith(10, 1));
  });
});

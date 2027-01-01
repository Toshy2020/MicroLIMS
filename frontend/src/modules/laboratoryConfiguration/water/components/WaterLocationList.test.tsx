import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { WaterLocationList } from "./WaterLocationList";
import type { SamplingPoint, PointHealth, SamplingConfig } from "../waterConfigTypes";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";

const mockOptions: TestDefinitionOption[] = [
  {
    id: 1,
    code: "TAMC-Water",
    displayName: "TAMC for Water",
    isActive: true,
    workflowType: "CountTest",
    section: { id: 1, name: "Microbiology", code: "MICRO" }
  },
  {
    id: 2,
    code: "WATER_CHEM",
    displayName: "Water Chemistry",
    isActive: true,
    workflowType: "CountTest",
    section: { id: 2, name: "Physicochemical", code: "FP" }
  }
];

vi.mock("../../../../hooks/useTestDefinitions", () => ({
  useTestDefinitions: () => ({
    options: mockOptions,
    activeOptions: mockOptions.filter((o) => o.isActive),
    addNew: vi.fn(),
    update: vi.fn(),
    setActive: vi.fn(),
    reload: vi.fn()
  })
}));

vi.mock("../../../../hooks/useEditableTestCodes", () => ({
  useEditableTestCodes: () => ({
    codes: ["TAMC-Water"],
    editableCodes: new Set(["TAMC-Water"]),
    loading: false,
    reload: vi.fn()
  })
}));

afterEach(cleanup);

describe("WaterLocationList", () => {
  const points: SamplingPoint[] = [
    {
      id: 101,
      code: "PW-01",
      location: "Building A",
      waterDepartmentId: 1,
      testingFrequency: "Weekly",
      assignedTestCodes: ["TAMC-Water", "WATER_CHEM"],
      version: 1
    },
    {
      id: 102,
      code: "PW-02",
      location: "Building B",
      waterDepartmentId: 1,
      testingFrequency: "Weekly",
      assignedTestCodes: ["TAMC-Water"],
      version: 1
    }
  ];

  const configsByPoint: Record<number, SamplingConfig[]> = {
    101: [
      { id: 1, waterSamplingPointId: 101, testCode: "TAMC-Water", alertLimit: "10", actionLimit: "100", specLimit: "500", unit: "CFU/mL" },
      { id: 2, waterSamplingPointId: 101, testCode: "WATER_CHEM", alertLimit: "5", actionLimit: "10", specLimit: "20", unit: "ppm" }
    ],
    102: [
      { id: 3, waterSamplingPointId: 102, testCode: "TAMC-Water", alertLimit: "10", actionLimit: "100", specLimit: "500", unit: "CFU/mL" }
    ]
  };

  const healthByPoint: Record<number, PointHealth> = {
    101: { noTests: false, missingLimitCodes: [] },
    102: { noTests: false, missingLimitCodes: [] }
  };

  const getEntry = (pointId: number) => ({
    status: "loaded" as const,
    data: configsByPoint[pointId] ?? [],
    hasLoaded: true,
    error: null
  });

  it("disables delete location when the point has locked codes from another lab", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(
      <PinnedLightTheme>
        <WaterLocationList
          points={points}
          getEntry={getEntry}
          healthByPoint={healthByPoint}
          isCountTest={() => true}
          testName={(c) => c}
          onEdit={vi.fn()}
          onDelete={onDelete}
          onRetry={vi.fn()}
          onAdd={vi.fn()}
          addLabel="Add location"
          editableCodes={new Set(["TAMC-Water"])}
        />
      </PinnedLightTheme>
    );

    // PW-01 has WATER_CHEM which is outside editableCodes -> delete button disabled (first card is expanded)
    const deletePw01 = screen.getByLabelText("Delete PW-01");
    expect((deletePw01 as HTMLButtonElement).disabled).toBe(true);

    // Expand PW-02 and verify delete button enabled (only editable TAMC-Water)
    await user.click(screen.getAllByRole("button", { name: "Show tests" })[0]);
    const deletePw02 = screen.getByLabelText("Delete PW-02");
    expect((deletePw02 as HTMLButtonElement).disabled).toBe(false);
  });

  it("renders locked count-test limit rows as read-only with owning lab caption", async () => {
    const onEdit = vi.fn();
    render(
      <PinnedLightTheme>
        <WaterLocationList
          points={[points[0]]}
          getEntry={getEntry}
          healthByPoint={healthByPoint}
          isCountTest={() => true}
          testName={(c) => c}
          onEdit={onEdit}
          onDelete={vi.fn()}
          onRetry={vi.fn()}
          onAdd={vi.fn()}
          addLabel="Add location"
          editableCodes={new Set(["TAMC-Water"])}
        />
      </PinnedLightTheme>
    );

    // First card is expanded by default -> own test TAMC-Water is editable (not read-only),
    // locked test WATER_CHEM shows owning lab caption "Physicochemical" and "Read-only".
    const tamcRow = screen.getByText("TAMC-Water").closest("tr")!;
    expect(tamcRow.textContent).not.toMatch(/Read-only/);
    expect(tamcRow.textContent).not.toMatch(/Physicochemical/);

    const chemRow = screen.getByText("WATER_CHEM").closest("tr")!;
    expect(chemRow.textContent).toMatch(/Physicochemical/);
    expect(chemRow.textContent).toMatch(/Read-only/);

    // Edit point action is enabled and invokes onEdit for the point.
    const editBtn = screen.getByRole("button", { name: "Edit PW-01" });
    expect((editBtn as HTMLButtonElement).disabled).toBe(false);
    await userEvent.setup().click(editBtn);
    expect(onEdit).toHaveBeenCalledWith(points[0], expect.anything());
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { EmDepartmentPanel, EmRoomPanel, EmTestConfigPanel } from "./components/EmPanels";
import { EMConfigService } from "./services/EMConfigService";
import type { EmDepartment, EmRoom, RoomTestConfig } from "./emConfigTypes";

vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getTestDefinitions: vi.fn(async () => [
      { id: 1, code: "AIR-ACT", displayName: "Active Air", isActive: true, workflowType: "CountTest", section: { id: 1, name: "Microbiology", code: "MICRO" } }
    ])
  }
}));

vi.mock("./services/EMConfigService", () => ({
  EMConfigService: {
    getDepartments: vi.fn(),
    createDepartment: vi.fn(),
    updateDepartment: vi.fn(),
    getRooms: vi.fn(),
    getEmGradeOptions: vi.fn(),
    createRoom: vi.fn(),
    updateRoom: vi.fn(),
    getRoomTestConfigurations: vi.fn(),
    createRoomTestConfiguration: vi.fn(),
    updateRoomTestConfiguration: vi.fn()
  }
}));

const DEPT: EmDepartment = {
  id: 10,
  version: 2,
  name: "Sterile Suite",
  class: "Grade A",
  testingFrequency: "Daily",
  frequencyType: "Daily",
  frequencyInterval: 1,
  rooms: []
};
const ROOM: EmRoom = {
  id: 7,
  version: 4,
  name: "Filling Room",
  departmentId: 10,
  gradeClassification: "Grade A",
  gradeId: 1,
  kind: "Room",
  frequencyType: "Daily",
  frequencyInterval: 1
};
const CONFIG: RoomTestConfig = {
  id: 30,
  version: 6,
  roomId: 7,
  testType: "ActiveAirSample",
  testCode: "AIR-ACT",
  alertLimit: "5",
  actionLimit: "10",
  specLimit: "20",
  unit: "CFU/m³"
};

beforeEach(() => {
  vi.mocked(EMConfigService.updateDepartment).mockResolvedValue({ ...DEPT, version: 3 });
  vi.mocked(EMConfigService.getEmGradeOptions).mockResolvedValue({
    isMappingComplete: true,
    grades: [{ id: 1, name: "Grade A", order: 1 }]
  });
  vi.mocked(EMConfigService.updateRoom).mockResolvedValue({ ...ROOM, version: 5 });
  vi.mocked(EMConfigService.updateRoomTestConfiguration).mockResolvedValue({ ...CONFIG, version: 7 });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Environmental Monitoring request fixtures (baseline contract)", () => {
  it("captures department, room, and room test config update requests with If-Match versions", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <PinnedLightTheme>
        <MemoryRouter>
          <EmDepartmentPanel open dept={DEPT} onClose={vi.fn()} onSaved={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const deptName = screen.getByDisplayValue("Sterile Suite");
    await user.clear(deptName);
    await user.type(deptName, "Sterile Suite B");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(EMConfigService.updateDepartment).toHaveBeenCalledWith(
        10,
        "Sterile Suite B",
        "Grade A",
        "Daily",
        2,
        { type: "Daily", interval: 1, samplingWeekday: null, anchorMonth: null, weekOfMonth: null }
      )
    );

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <EmRoomPanel open room={ROOM} defaultDepartmentId={10} departments={[DEPT]} onClose={vi.fn()} onSaved={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    await waitFor(() => expect(EMConfigService.getEmGradeOptions).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(EMConfigService.updateRoom).toHaveBeenCalledWith(
        7,
        "Filling Room",
        10,
        "Grade A",
        4,
        {
          kind: "Room",
          parentRoomId: null,
          frequency: { type: "Daily", interval: 1, samplingWeekday: null, anchorMonth: null, weekOfMonth: null },
          gradeId: 1
        }
      )
    );

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <EmTestConfigPanel open room={ROOM} config={CONFIG} onClose={vi.fn()} onSaved={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const alertInput = document.getElementById("em-limit-alert")!;
    await user.clear(alertInput);
    await user.type(alertInput, "4");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(EMConfigService.updateRoomTestConfiguration).toHaveBeenCalledWith(
        30,
        "ActiveAirSample",
        "AIR-ACT",
        "4",
        "10",
        "20",
        "CFU/m³",
        6
      )
    );
  });
});

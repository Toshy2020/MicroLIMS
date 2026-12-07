import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { i18n } from "../../../../i18n";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import type { EmDepartment, EmRoom } from "../emConfigTypes";
import { EMConfigService } from "../services/EMConfigService";
import { EmDepartmentPanel, EmRoomPanel } from "./EmPanels";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderPanel = () =>
  render(
    <PinnedLightTheme>
      <EmDepartmentPanel open dept={null} onClose={vi.fn()} onSaved={vi.fn()} />
    </PinnedLightTheme>
  );

describe("EmDepartmentPanel language", () => {
  it("shows the English title by default", async () => {
    renderPanel();
    expect((await screen.findAllByText("Add department")).length).toBeGreaterThan(0);
  });

  it("shows the Arabic title and field label when Arabic is active", async () => {
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["labConfig"]);
    try {
      renderPanel();
      expect(await screen.findAllByText("إضافة قسم")).toBeTruthy();
      expect(screen.getByLabelText(/^الفئة/)).toBeTruthy();
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});

const DEPARTMENTS: EmDepartment[] = [
  {
    id: 10,
    name: "Sterile Suite",
    class: "Grade A",
    testingFrequency: "Daily",
    rooms: []
  }
];

describe("EmRoomPanel controlled grade picker", () => {
  it("preserves custom legacy gradeClassification and omits gradeId on save before mapping completes", async () => {
    const user = userEvent.setup();
    const legacyRoom: EmRoom = {
      id: 7,
      version: 4,
      name: "Legacy Prep",
      departmentId: 10,
      gradeClassification: "Custom X",
      gradeId: null,
      kind: "Room"
    };
    vi.spyOn(EMConfigService, "getRooms").mockResolvedValue([legacyRoom]);
    vi.spyOn(EMConfigService, "getEmGradeOptions").mockResolvedValue({
      isMappingComplete: false,
      grades: [{ id: 1, name: "Grade A", order: 1 }]
    });
    const updateRoomSpy = vi.spyOn(EMConfigService, "updateRoom").mockResolvedValue(legacyRoom);
    const onSaved = vi.fn();

    render(
      <PinnedLightTheme>
        <EmRoomPanel
          open
          room={legacyRoom}
          defaultDepartmentId={10}
          departments={DEPARTMENTS}
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </PinnedLightTheme>
    );

    const gradeSelect = await screen.findByRole("combobox", { name: "Grade" });
    await waitFor(() => {
      expect(EMConfigService.getEmGradeOptions).toHaveBeenCalledTimes(1);
    });
    expect(gradeSelect.textContent).toBe("Custom X");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(updateRoomSpy).toHaveBeenCalledTimes(1);
    });
    const [, , , savedGradeText, , savedExtra] = updateRoomSpy.mock.calls[0];
    expect(savedGradeText).toBe("Custom X");
    expect(savedExtra).not.toHaveProperty("gradeId");
  });

  it("displays controlled grade picker and sends gradeId on save after mapping completes", async () => {
    const user = userEvent.setup();
    vi.spyOn(EMConfigService, "getEmGradeOptions").mockResolvedValue({
      isMappingComplete: true,
      grades: [
        { id: 1, name: "Grade A", order: 1 },
        { id: 2, name: "Grade B", order: 2 }
      ]
    });
    const createRoomSpy = vi.spyOn(EMConfigService, "createRoom").mockResolvedValue({
      id: 99,
      name: "New Fill Room",
      departmentId: 10,
      gradeClassification: "Grade B",
      gradeId: 2,
      kind: "Room"
    });
    const onSaved = vi.fn();

    render(
      <PinnedLightTheme>
        <EmRoomPanel
          open
          room={null}
          defaultDepartmentId={10}
          departments={DEPARTMENTS}
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </PinnedLightTheme>
    );

    await waitFor(() => {
      expect(EMConfigService.getEmGradeOptions).toHaveBeenCalledTimes(1);
    });
    await user.type(screen.getByLabelText(/Room name/i), "New Fill Room");
    await user.click(screen.getByRole("combobox", { name: "Grade" }));
    await user.click(await screen.findByRole("option", { name: "Grade B" }));
    await user.click(screen.getByRole("button", { name: "Add room" }));

    await waitFor(() => {
      expect(createRoomSpy).toHaveBeenCalledWith(
        "New Fill Room",
        10,
        "Grade B",
        expect.objectContaining({ gradeId: 2 })
      );
    });
  });

  it("displays an error alert when getEmGradeOptions fails instead of silently hiding failure", async () => {
    const user = userEvent.setup();
    vi.spyOn(EMConfigService, "getEmGradeOptions").mockRejectedValue(new Error("Options endpoint unavailable"));
    const createRoomSpy = vi.spyOn(EMConfigService, "createRoom").mockResolvedValue({});

    render(
      <PinnedLightTheme>
        <EmRoomPanel
          open
          room={null}
          defaultDepartmentId={10}
          departments={DEPARTMENTS}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </PinnedLightTheme>
    );

    expect(await screen.findByText("Could not load cleanroom grades.")).toBeTruthy();

    await user.type(screen.getByLabelText(/Room name/i), "Blocked Room");
    await user.click(screen.getByRole("button", { name: "Add room" }));
    expect(createRoomSpy).not.toHaveBeenCalled();
    expect(screen.getByText("Could not load cleanroom grades.")).toBeTruthy();
  });
});

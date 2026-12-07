import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import {
  emAnalyticsService,
  type EmGradeDto,
  type EmGradeMappingStatus,
  type EmRuleDto,
  type EmRuleVersionDto,
  type EmSeasonDto,
  type EmTargetsDto
} from "../../services/emAnalyticsService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { EmAnalyticsPage } from "./EmAnalyticsPage";
import { GradesTab } from "./GradeMappingDialog";
import { RulesPage } from "./RulesPage";
import { SeasonsCard } from "./SeasonsCard";

vi.mock("../../services/emAnalyticsService", () => ({
  emAnalyticsService: {
    listAreas: vi.fn(),
    listDrawings: vi.fn(),
    readDrawing: vi.fn(),
    getAreaState: vi.fn(),
    getRoomPanel: vi.fn(),
    getFlora: vi.fn(),
    listRules: vi.fn(),
    listRuleVersions: vi.fn(),
    createRule: vi.fn(),
    editRule: vi.fn(),
    retireRule: vi.fn(),
    listGrades: vi.fn(),
    createGrade: vi.fn(),
    updateGrade: vi.fn(),
    deleteGrade: vi.fn(),
    getGradeMapping: vi.fn(),
    mapGrades: vi.fn(),
    getTargets: vi.fn(),
    listSeasons: vi.fn(),
    createSeason: vi.fn(),
    updateSeason: vi.fn(),
    deleteSeason: vi.fn()
  }
}));

function renderUi(ui: React.ReactNode) {
  localStorage.setItem("microlims_user_id", "12");
  localStorage.setItem("microlims_full_name", "Head User");
  localStorage.setItem(
    "microlims_permissions",
    JSON.stringify([PERMISSIONS.EM_ANALYTICS_VIEW, PERMISSIONS.EM_ANALYTICS_CONFIGURE])
  );
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/em-analytics"]}>
          <Routes>
            <Route path="*" element={ui} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

const gradesFixture: EmGradeDto[] = [
  { id: 1, name: "Grade A", order: 1, isActive: true, version: 10 },
  { id: 2, name: "Grade B", order: 2, isActive: true, version: 11 }
];

const targetsFixture: EmTargetsDto = {
  rooms: [{ id: 101, name: "Filling Suite", gradeId: 1, gradeName: "Grade A", sectionIds: [1] }],
  waterPoints: [],
  sections: [{ id: 1, name: "Microbiology", code: "MICRO" }]
};

const existingRule: EmRuleDto = {
  id: 31,
  type: "ConsecutiveAlert",
  gradeId: 1,
  roomId: null,
  testType: null,
  sectionId: 1,
  isActive: true,
  latestVersionNo: 1,
  version: 9
};

const versionsFixture: EmRuleVersionDto[] = [
  {
    id: 501,
    versionNo: 2,
    effectiveFrom: "2026-12-20",
    parametersJson: "{\"n\":4}",
    createdByUserId: 12,
    createdAtUtc: "2026-12-07T10:00:00Z"
  },
  {
    id: 500,
    versionNo: 1,
    effectiveFrom: "2026-12-01",
    parametersJson: "{\"n\":3}",
    createdByUserId: 12,
    createdAtUtc: "2026-12-01T10:00:00Z"
  }
];

const seasonFixture: EmSeasonDto = {
  id: 14,
  name: "Winter",
  startMonth: 11,
  endMonth: 2,
  version: 6,
  sectionId: 1
};

describe("RulesPage, SeasonsCard & GradeMappingDialog", () => {
  beforeEach(() => {
    vi.mocked(emAnalyticsService.listAreas).mockResolvedValue([]);
    vi.mocked(emAnalyticsService.listRules).mockResolvedValue([existingRule]);
    vi.mocked(emAnalyticsService.listRuleVersions).mockResolvedValue(versionsFixture);
    vi.mocked(emAnalyticsService.createRule).mockResolvedValue({ ...existingRule, id: 32, isActive: false });
    vi.mocked(emAnalyticsService.editRule).mockResolvedValue({ ...existingRule, latestVersionNo: 2, version: 10 });
    vi.mocked(emAnalyticsService.retireRule).mockResolvedValue(undefined);
    vi.mocked(emAnalyticsService.listGrades).mockResolvedValue(gradesFixture);
    vi.mocked(emAnalyticsService.createGrade).mockResolvedValue({ id: 3, name: "Grade C", order: 3, isActive: true, version: 1 });
    vi.mocked(emAnalyticsService.updateGrade).mockResolvedValue({ id: 1, name: "Grade A+", order: 1, isActive: true, version: 11 });
    vi.mocked(emAnalyticsService.deleteGrade).mockResolvedValue(undefined);
    vi.mocked(emAnalyticsService.getTargets).mockResolvedValue(targetsFixture);
    vi.mocked(emAnalyticsService.listSeasons).mockResolvedValue([seasonFixture]);
    vi.mocked(emAnalyticsService.createSeason).mockResolvedValue(seasonFixture);
    vi.mocked(emAnalyticsService.updateSeason).mockResolvedValue({ ...seasonFixture, version: 7 });
    vi.mocked(emAnalyticsService.deleteSeason).mockResolvedValue(undefined);
    const mappingStatus: EmGradeMappingStatus = {
      isComplete: false,
      unmappedTexts: ["Class 100", "Class 10000"],
      mappings: []
    };
    vi.mocked(emAnalyticsService.getGradeMapping).mockResolvedValue(mappingStatus);
    vi.mocked(emAnalyticsService.mapGrades).mockResolvedValue(undefined);
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("RulesPage offers all 5 rule types with none active by default, creates a rule, appends version with If-Match, retires with If-Match, and opens version history", async () => {
    const user = userEvent.setup();
    renderUi(<RulesPage showSeasons={false} />);

    await screen.findByText("Adverse-Trend Rules");
    // All 5 rule types advertised
    expect(screen.getAllByText("Consecutive alert-level results").length).toBeGreaterThan(0);
    expect(screen.getByText("Count within window")).toBeTruthy();
    expect(screen.getByText("Contamination recovery rate")).toBeTruthy();
    expect(screen.getByText("Repeating organism")).toBeTruthy();
    expect(screen.getByText("Control-chart run rules")).toBeTruthy();

    // Open Add rule dialog: verify Active switch defaults to off and nothing is pre-filled
    await user.click(screen.getByRole("button", { name: "Add rule" }));
    const createDialog = await screen.findByRole("dialog");
    expect((within(createDialog).getByRole("switch", { name: "Active" }) as HTMLInputElement).checked).toBe(false);

    await user.click(within(createDialog).getByRole("combobox", { name: /Rule type/i }));
    await user.click(await screen.findByRole("option", { name: "Consecutive alert-level results" }));

    await user.click(within(createDialog).getByRole("combobox", { name: /Section/i }));
    await user.click(await screen.findByRole("option", { name: "Microbiology" }));

    await user.click(within(createDialog).getByRole("combobox", { name: /Grade/i }));
    await user.click(await screen.findByRole("option", { name: "Grade A" }));

    await user.type(within(createDialog).getByLabelText(/Effective from/i), "2026-12-10");
    await user.type(within(createDialog).getByLabelText(/Consecutive readings \(N\)/i), "3");
    await user.click(within(createDialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(emAnalyticsService.createRule).toHaveBeenCalledWith({
        type: "ConsecutiveAlert",
        sectionId: 1,
        gradeId: 1,
        roomId: null,
        testType: null,
        isActive: false,
        initialVersion: { effectiveFrom: "2026-12-10", parameters: { n: 3 } }
      });
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Append new version sending rule.version (9)
    await user.click(screen.getByRole("button", { name: "New version" }));
    const versionDialog = await screen.findByRole("dialog");
    await user.type(within(versionDialog).getByLabelText(/Effective from/i), "2026-12-20");
    await user.type(within(versionDialog).getByLabelText(/Consecutive readings \(N\)/i), "4");
    await user.click(within(versionDialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(emAnalyticsService.editRule).toHaveBeenCalledWith(
        31,
        { isActive: null, newVersion: { effectiveFrom: "2026-12-20", parameters: { n: 4 } } },
        9
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // View immutable version history
    await user.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByText("{\"n\":4}")).toBeTruthy();
    expect(screen.getByText("{\"n\":3}")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close version history" }));
    await waitFor(() => expect(screen.queryByRole("presentation")).toBeNull());

    // Retire rule sending If-Match version (9)
    await user.click(screen.getByRole("button", { name: "Retire" }));
    const confirmDialog = await screen.findByRole("dialog");
    await user.click(within(confirmDialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(emAnalyticsService.retireRule).toHaveBeenCalledWith(31, 9);
    });
  });

  it("SeasonsCard creates, edits, and deletes wrapping year-end seasons with If-Match", async () => {
    const user = userEvent.setup();
    renderUi(<SeasonsCard sections={targetsFixture.sections} />);

    const table = await screen.findByRole("table", { name: "Seasons" });
    expect(within(table).getByText("Winter")).toBeTruthy();
    expect(within(table).getByText("November – February (wraps year-end)")).toBeTruthy();

    // Create wrapping season
    await user.click(screen.getByRole("button", { name: "Add season" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Season/i), "Monsoon");
    await user.click(within(dialog).getByRole("combobox", { name: "Start month" }));
    await user.click(await screen.findByRole("option", { name: "November" }));
    await user.click(within(dialog).getByRole("combobox", { name: "End month" }));
    await user.click(await screen.findByRole("option", { name: "February" }));
    expect(within(dialog).getByText(/wraps across year-end/i)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(emAnalyticsService.createSeason).toHaveBeenCalledWith({
        name: "Monsoon",
        startMonth: 11,
        endMonth: 2,
        sectionId: 1
      });
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Edit existing season with version 6
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const editDialog = await screen.findByRole("dialog");
    const nameInput = within(editDialog).getByLabelText(/Season/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Extended Winter");
    await user.click(within(editDialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(emAnalyticsService.updateSeason).toHaveBeenCalledWith(
        14,
        { name: "Extended Winter", startMonth: 11, endMonth: 2, sectionId: 1 },
        6
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Delete with version 6
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const deleteDialog = await screen.findByRole("dialog");
    await user.click(within(deleteDialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(emAnalyticsService.deleteSeason).toHaveBeenCalledWith(14, 6);
    });
  });

  it("GradesTab and GradeMappingDialog map all legacy texts to active grades and show server refusal inline", async () => {
    const user = userEvent.setup();
    renderUi(<GradesTab />);

    await screen.findByText("Controlled Cleanroom Grades");

    // Edit grade sending version 10
    const editButtons = screen.getAllByRole("button", { name: "Edit" });
    await user.click(editButtons[0]);
    const editDialog = await screen.findByRole("dialog");
    const nameInput = within(editDialog).getByLabelText(/Grade/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Grade A+");
    await user.click(within(editDialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(emAnalyticsService.updateGrade).toHaveBeenCalledWith(
        1,
        { name: "Grade A+", order: 1, isActive: true },
        10
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Open mapping dialog
    await user.click(screen.getByRole("button", { name: "Map existing grades" }));
    const mapDialog = await screen.findByRole("dialog");

    await user.click(within(mapDialog).getByRole("combobox", { name: /Class 100"/i }));
    await user.click(await screen.findByRole("option", { name: "Grade A" }));

    await user.click(within(mapDialog).getByRole("combobox", { name: /Class 10000"/i }));
    await user.click(await screen.findByRole("option", { name: "Grade B" }));

    // First submit refuses inline
    vi.mocked(emAnalyticsService.mapGrades).mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { message: "Choose an active grade." } }
    });
    await user.click(within(mapDialog).getByRole("button", { name: "Complete mapping" }));
    expect(await within(mapDialog).findByText("Choose an active grade.")).toBeTruthy();

    // Retry succeeds
    vi.mocked(emAnalyticsService.mapGrades).mockResolvedValueOnce(undefined);
    await user.click(within(mapDialog).getByRole("button", { name: "Complete mapping" }));
    await waitFor(() => {
      expect(emAnalyticsService.mapGrades).toHaveBeenLastCalledWith([
        { text: "Class 100", gradeId: 1 },
        { text: "Class 10000", gradeId: 2 }
      ]);
    });
  });

  it("RulesPage creates CountInWindow, RecoveryRate, RepeatOrganism, and ControlChart rules with tri-state excludeOutOfSpec", async () => {
    const user = userEvent.setup();
    renderUi(<RulesPage showSeasons={false} />);
    await screen.findByText("Adverse-Trend Rules");

    // 1. CountInWindow (by samples)
    await user.click(screen.getByRole("button", { name: "Add rule" }));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: /Rule type/i }));
    await user.click(await screen.findByRole("option", { name: "Count within window" }));
    await user.click(within(dialog).getByRole("combobox", { name: /Section/i }));
    await user.click(await screen.findByRole("option", { name: "Microbiology" }));
    await user.click(within(dialog).getByRole("combobox", { name: /Grade/i }));
    await user.click(await screen.findByRole("option", { name: "Grade A" }));
    await user.type(within(dialog).getByLabelText(/Effective from/i), "2026-12-10");
    await user.type(within(dialog).getByLabelText(/Threshold readings/i), "2");
    await user.type(within(dialog).getByLabelText(/Window size \(samples\)/i), "5");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(emAnalyticsService.createRule).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: "CountInWindow",
          initialVersion: {
            effectiveFrom: "2026-12-10",
            parameters: { x: 2, windowSamples: 5, windowDays: null }
          }
        })
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // 2. RecoveryRate
    await user.click(screen.getByRole("button", { name: "Add rule" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: /Rule type/i }));
    await user.click(await screen.findByRole("option", { name: "Contamination recovery rate" }));
    await user.click(within(dialog).getByRole("combobox", { name: /Section/i }));
    await user.click(await screen.findByRole("option", { name: "Microbiology" }));
    await user.click(within(dialog).getByRole("combobox", { name: /Grade/i }));
    await user.click(await screen.findByRole("option", { name: "Grade A" }));
    await user.type(within(dialog).getByLabelText(/Effective from/i), "2026-12-11");
    await user.type(within(dialog).getByLabelText(/Maximum recovery rate/i), "15");
    await user.click(within(dialog).getByRole("combobox", { name: /Evaluation period/i }));
    await user.click(await screen.findByRole("option", { name: "Quarter" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(emAnalyticsService.createRule).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: "RecoveryRate",
          initialVersion: {
            effectiveFrom: "2026-12-11",
            parameters: { maxPercent: 15, period: "Quarter" }
          }
        })
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // 3. RepeatOrganism
    await user.click(screen.getByRole("button", { name: "Add rule" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: /Rule type/i }));
    await user.click(await screen.findByRole("option", { name: "Repeating organism" }));
    await user.click(within(dialog).getByRole("combobox", { name: /Section/i }));
    await user.click(await screen.findByRole("option", { name: "Microbiology" }));
    await user.click(within(dialog).getByRole("combobox", { name: /Grade/i }));
    await user.click(await screen.findByRole("option", { name: "Grade A" }));
    await user.type(within(dialog).getByLabelText(/Effective from/i), "2026-12-12");
    await user.type(within(dialog).getByLabelText(/Occurrences \(K\)/i), "3");
    await user.type(within(dialog).getByLabelText(/Within days \(D\)/i), "30");
    await user.click(within(dialog).getByRole("combobox", { name: /Match level/i }));
    await user.click(await screen.findByRole("option", { name: "Genus" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(emAnalyticsService.createRule).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: "RepeatOrganism",
          initialVersion: {
            effectiveFrom: "2026-12-12",
            parameters: { k: 3, days: 30, level: "Genus" }
          }
        })
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // 4a. ControlChart with excludeOutOfSpec = "false"
    await user.click(screen.getByRole("button", { name: "Add rule" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: /Rule type/i }));
    await user.click(await screen.findByRole("option", { name: "Control-chart run rules" }));
    await user.click(within(dialog).getByRole("combobox", { name: /Section/i }));
    await user.click(await screen.findByRole("option", { name: "Microbiology" }));
    await user.click(within(dialog).getByRole("combobox", { name: /Grade/i }));
    await user.click(await screen.findByRole("option", { name: "Grade A" }));
    await user.type(within(dialog).getByLabelText(/Effective from/i), "2026-12-13");
    await user.click(within(dialog).getByRole("checkbox", { name: /Rule 1:/i }));
    await user.click(within(dialog).getByRole("button", { name: /Optional control-chart setting overrides/i }));
    await user.click(within(dialog).getByRole("combobox", { name: /Exclude out-of-specification points/i }));
    await user.click(await screen.findByRole("option", { name: "No" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(emAnalyticsService.createRule).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: "ControlChart",
          initialVersion: {
            effectiveFrom: "2026-12-13",
            parameters: { rules: [1], settings: { excludeOutOfSpec: false } }
          }
        })
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // 4b. ControlChart with excludeOutOfSpec = "" ("Use default") omits excludeOutOfSpec
    await user.click(screen.getByRole("button", { name: "Add rule" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: /Rule type/i }));
    await user.click(await screen.findByRole("option", { name: "Control-chart run rules" }));
    await user.click(within(dialog).getByRole("combobox", { name: /Section/i }));
    await user.click(await screen.findByRole("option", { name: "Microbiology" }));
    await user.click(within(dialog).getByRole("combobox", { name: /Grade/i }));
    await user.click(await screen.findByRole("option", { name: "Grade A" }));
    await user.type(within(dialog).getByLabelText(/Effective from/i), "2026-12-14");
    await user.click(within(dialog).getByRole("checkbox", { name: /Rule 2:/i }));
    await user.click(within(dialog).getByRole("button", { name: /Optional control-chart setting overrides/i }));
    expect(
      within(dialog).getByRole("combobox", { name: /Exclude out-of-specification points/i }).textContent
    ).toContain("Use default");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(emAnalyticsService.createRule).toHaveBeenLastCalledWith(
        expect.objectContaining({
          type: "ControlChart",
          initialVersion: {
            effectiveFrom: "2026-12-14",
            parameters: { rules: [2] }
          }
        })
      );
    });
  });

  it("surfaces non-mapping mutation errors for rules, seasons, and grades", async () => {
    const user = userEvent.setup();
    const { unmount } = renderUi(<RulesPage showSeasons />);
    await screen.findByText("Adverse-Trend Rules");

    // Rule retire error
    vi.mocked(emAnalyticsService.retireRule).mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { message: "Cannot retire rule with pending evaluations." } }
    });
    await user.click(screen.getByRole("button", { name: "Retire" }));
    const retireDialog = await screen.findByRole("dialog");
    await user.click(within(retireDialog).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Cannot retire rule with pending evaluations.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Season delete error
    vi.mocked(emAnalyticsService.deleteSeason).mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { message: "Season is referenced by historical buckets." } }
    });
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const seasonDeleteDialog = await screen.findByRole("dialog");
    await user.click(within(seasonDeleteDialog).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Season is referenced by historical buckets.")).toBeTruthy();
    unmount();

    // Grade save error inline inside dialog
    renderUi(<GradesTab />);
    await screen.findByText("Controlled Cleanroom Grades");
    vi.mocked(emAnalyticsService.createGrade).mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { message: "A grade already uses this name." } }
    });
    await user.click(screen.getByRole("button", { name: "Add grade" }));
    const gradeDialog = await screen.findByRole("dialog");
    await user.type(within(gradeDialog).getByLabelText(/Grade/i), "Grade A");
    await user.click(within(gradeDialog).getByRole("button", { name: "Save" }));
    expect(await within(gradeDialog).findByText("A grade already uses this name.")).toBeTruthy();
  });

  it("reopens GradeMappingDialog when clicking top banner while already on Grades tab and shows completed-empty message", async () => {
    const user = userEvent.setup();
    const { unmount } = renderUi(<EmAnalyticsPage />);

    const bannerBtn = await screen.findByRole("button", { name: "Map existing grades" });
    await user.click(bannerBtn);
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Map Existing Room Grades")).toBeTruthy();

    // Close dialog while remaining on Grades tab, then click the top banner button again
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const bannerAlert = screen.getByRole("alert");
    await user.click(within(bannerAlert).getByRole("button", { name: "Map existing grades" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Map Existing Room Grades")).toBeTruthy();
    unmount();

    // Completed mapping with zero legacy mappings shows completed-empty message
    vi.mocked(emAnalyticsService.getGradeMapping).mockResolvedValueOnce({
      isComplete: true,
      unmappedTexts: [],
      mappings: []
    });
    renderUi(<GradesTab />);
    expect(
      await screen.findByText("Grade mapping is complete. No legacy grade texts required remapping.")
    ).toBeTruthy();
    expect(screen.queryByText(/waiting to be mapped/i)).toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme } from "../../../theme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { tableViewService } from "../../../components/lab/table/services/tableViewService";
import { UserService } from "../../users/services/UserService";
import type { MediaLot } from "../../laboratoryConfiguration/mediaEvaluation/types/mediaEvaluationTypes";
import { ApprovedMediaListPage } from "./ApprovedMediaListPage";

vi.mock("../../../services/masterDataOptions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/masterDataOptions")>();
  return { ...actual, masterDataOptions: { getReleasedMedia: vi.fn() } };
});
vi.mock("../../users/services/UserService", () => ({ UserService: { getAll: vi.fn() } }));
vi.mock("../../../components/lab/table/services/tableViewService", () => ({
  tableViewService: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }
}));

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();

const lot = (over: Partial<MediaLot>): MediaLot => ({
  id: 1,
  materialId: 10,
  material: { materialName: "TSA", batchNumber: "B-1", manufacturerName: "Oxoid" } as MediaLot["material"],
  lotNumber: "ML-001",
  manufacturerLot: "M-1",
  manufacturerName: "Oxoid",
  totalWeight: 10,
  totalVolume: "500 mL",
  autoclaveEquipmentId: null,
  autoclaveProgram: "",
  loadType: "",
  temperature: 121,
  cycleTime: 20,
  cycleNumber: 1,
  ph: 7.2,
  expiryDate: day(120),
  preparedAt: "2026-10-01T08:00:00Z",
  preparedByUserId: 1,
  status: "Active",
  approvalStatus: "Approved",
  approvedByUserId: 2,
  approvedAt: "2026-10-02T08:00:00Z",
  isReleasedForUse: true,
  ...over
});

describe("ApprovedMediaListPage KPI tiles characterization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(UserService.getAll).mockResolvedValue([]);
    vi.mocked(tableViewService.list).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("renders all 4 KPI tiles in order with scoped counts and descriptions", async () => {
    vi.mocked(masterDataOptions.getReleasedMedia).mockResolvedValue([
      lot({ id: 1, materialId: 10, expiryDate: day(120), status: "Active", isReleasedForUse: true }),
      lot({ id: 2, materialId: 10, expiryDate: day(10), status: "OutOfStock", isReleasedForUse: false }),
      lot({ id: 3, materialId: 20, expiryDate: day(45), status: "Active", isReleasedForUse: true }),
      lot({ id: 4, materialId: 30, expiryDate: day(90), status: "Active", isReleasedForUse: true })
    ]);

    render(
      <ThemeProvider theme={getTheme("light")}>
        <AuthProvider>
          <MemoryRouter>
            <ApprovedMediaListPage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    const root = within(document.querySelector(".no-print") as HTMLElement);
    expect(await root.findByText("4 released media lots found")).toBeTruthy();

    const expected = [
      { label: "Total Media Lots", value: "4", desc: "All released lots" },
      { label: "In Stock", value: "3", desc: "Active released lots" },
      { label: "Expiring Soon", value: "1", desc: "Within 30 days" },
      { label: "Media Formulations", value: "3", desc: "Distinct types in use" }
    ];

    const tiles = expected.map((e) => {
      const tile = root.getByText(e.label).closest(".MuiPaper-root");
      if (!tile) throw new Error(`Tile not found for label: ${e.label}`);
      return tile as HTMLElement;
    });

    for (let i = 1; i < tiles.length; i += 1) {
      expect(tiles[i - 1].compareDocumentPosition(tiles[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    expected.forEach((e, idx) => {
      expect(within(tiles[idx]).getByText(e.value)).toBeTruthy();
      expect(within(tiles[idx]).getByText(e.desc)).toBeTruthy();
    });
  });
});

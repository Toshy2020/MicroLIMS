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

  it("renders all 4 KPI tiles in order with exact labels, descriptions, and counts", async () => {
    vi.mocked(masterDataOptions.getReleasedMedia).mockResolvedValue([
      lot({ id: 1, materialId: 10, expiryDate: day(120), status: "Active", isReleasedForUse: true }),
      lot({ id: 2, materialId: 10, expiryDate: day(10), status: "OutOfStock", isReleasedForUse: false }),
      lot({ id: 3, materialId: 20, expiryDate: day(45), status: "Active", isReleasedForUse: true })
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
    expect(await root.findByText("Total Media Lots")).toBeTruthy();

    const labels = [
      "Total Media Lots",
      "In Stock",
      "Expiring Soon",
      "Media Formulations"
    ];
    const elements = labels.map((label) => root.getByText(label));
    for (let i = 1; i < elements.length; i += 1) {
      expect(elements[i - 1].compareDocumentPosition(elements[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    const card = (label: string) => (root.getByText(label).closest("div")?.parentElement?.textContent ?? "");
    expect(await root.findByText("3 released media lots found")).toBeTruthy();
    expect(card("Total Media Lots")).toContain("3");
    expect(card("In Stock")).toContain("2");
    expect(card("Expiring Soon")).toContain("1");
    expect(card("Media Formulations")).toContain("2");

    expect(root.getByText("All released lots")).toBeTruthy();
    expect(root.getByText("Active released lots")).toBeTruthy();
    expect(root.getByText("Within 30 days")).toBeTruthy();
    expect(root.getByText("Distinct types in use")).toBeTruthy();
  });
});

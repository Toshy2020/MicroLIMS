import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

  const renderPage = async (found: string, url = "/") => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <AuthProvider>
          <MemoryRouter initialEntries={[url]}>
            <ApprovedMediaListPage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );
    const root = within(document.querySelector(".no-print") as HTMLElement);
    expect(await root.findByText(found)).toBeTruthy();
    return root;
  };

  // One usable lot among expired (by either server field), out of stock and unreleased ones. The expiry
  // dates are in the future on purpose: only the server says what is expired.
  const mixed = [
    lot({ id: 1, lotNumber: "ML-USABLE" }),
    lot({ id: 2, lotNumber: "ML-EXPIRED-FLAG", isExpired: true, expiryDate: day(10) }),
    lot({ id: 3, lotNumber: "ML-EXPIRED-STATUS", status: "Expired" }),
    lot({ id: 4, lotNumber: "ML-OUT", status: "OutOfStock" }),
    lot({ id: 5, lotNumber: "ML-NOT-RELEASED", isReleasedForUse: false })
  ];

  const rowOf = (root: ReturnType<typeof within>, lotNumber: string) => root.getByText(lotNumber).closest("tr")!;

  it("counts only released, unexpired lots with stock as In Stock, and marks expired lots", async () => {
    vi.mocked(masterDataOptions.getReleasedMedia).mockResolvedValue(mixed);
    const root = await renderPage("5 released media lots found");

    const tile = root.getByText("In Stock").closest(".MuiPaper-root") as HTMLElement;
    expect(within(tile).getByText("1")).toBeTruthy();

    for (const expired of ["ML-EXPIRED-FLAG", "ML-EXPIRED-STATUS"]) {
      const row = rowOf(root, expired);
      expect(within(row).getByText("Expired")).toBeTruthy();
      expect(within(row).queryByText("Released")).toBeNull();
      expect(within(row).queryByText("Expiring soon")).toBeNull();
    }
    expect(within(rowOf(root, "ML-USABLE")).getByText("Released")).toBeTruthy();
    expect(within(rowOf(root, "ML-OUT")).getByText("Out of Stock")).toBeTruthy();

    // The printed register is unchanged: an expired lot still reads as before.
    const printed = Array.from(document.querySelectorAll("tr")).filter((tr) => !tr.closest(".no-print"));
    const printedExpired = printed.find((tr) => tr.textContent?.includes("ML-EXPIRED-FLAG"))!;
    expect(printedExpired.textContent).toContain("Released");
    expect(printedExpired.textContent).not.toContain("Expired");
  });

  it("the Released / Active filter lists exactly the lots the tile counts", async () => {
    vi.mocked(masterDataOptions.getReleasedMedia).mockResolvedValue(mixed);
    const root = await renderPage("5 released media lots found");
    const user = userEvent.setup();

    await user.click(root.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Released / Active" }));

    expect(await root.findByText("1 released media lot found")).toBeTruthy();
    expect(root.getByText("ML-USABLE")).toBeTruthy();
    expect(root.queryByText("ML-EXPIRED-FLAG")).toBeNull();
  });

  it("does not offer Out of Stock, and a saved view that still holds it hides no rows", async () => {
    vi.mocked(masterDataOptions.getReleasedMedia).mockResolvedValue([lot({ id: 1, lotNumber: "ML-USABLE" }), lot({ id: 2, lotNumber: "ML-OTHER", status: "Expired" })]);
    vi.mocked(tableViewService.list).mockResolvedValue([{
      id: 7, tableKey: "inventory.approvedMedia", name: "Old view", scope: "Personal", sectionId: null, sectionName: null,
      isMine: true, canEdit: true, isDefault: false, ownerName: "Analyst",
      stateJson: JSON.stringify({
        v: 1, filters: { status: "OutOfStock" }, search: "ML-", sort: null, pageSize: 25,
        columns: ["lotNumber", "status"], density: "compact"
      })
    }]);
    const user = userEvent.setup();

    const root = await renderPage("2 released media lots found", "/?view=7");

    // The view was applied (its search text and two columns), and both rows are listed.
    await waitFor(() => expect((root.getByRole("textbox", { name: /Search by lot number/ }) as HTMLInputElement).value).toBe("ML-"));
    await waitFor(() => expect(root.getAllByRole("columnheader")).toHaveLength(3));
    expect(root.getByText("2 released media lots found")).toBeTruthy();
    expect(root.getByText("ML-USABLE")).toBeTruthy();
    await user.click(root.getByRole("combobox", { name: "Status" }));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["All Statuses", "Released / Active"]);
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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { EquipmentInventoryService } from "./services/EquipmentInventoryService";
import { FindItemPanel } from "./components/FindItemPanel";
import type { EquipmentActivity, WhereIsItResult } from "./types/equipmentTypes";

vi.mock("./services/EquipmentInventoryService", () => ({ EquipmentInventoryService: { whereIsIt: vi.fn() } }));

const vials: EquipmentActivity = {
  kind: "VialBatch", activityId: 3, itemName: "E. coli vials", itemCode: "CV-7",
  entityType: null, entityId: null, mediaName: null, mediaLot: null, quantity: 10, quantityForm: null,
  startedOn: null, startedBy: null, plannedEnd: null, endedOn: null, endedBy: null, removalNotRecorded: false
};

const result: WhereIsItResult = {
  searchTerm: "CV-7",
  now: [{ equipmentId: 9, equipmentCode: "FR-01", equipmentName: "Freezer", location: "Store", useStatus: "ReadyToUse", activity: vials }],
  earlier: [],
  truncated: false
};

function renderPanel(url = "/?tab=find") {
  const router = createMemoryRouter([{ path: "/", element: <PinnedLightTheme><FindItemPanel /></PinnedLightTheme> }], { initialEntries: [url] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(EquipmentInventoryService.whereIsIt).mockResolvedValue(result);
});
afterEach(cleanup);

describe("Find an item", () => {
  it("puts the code in the address and shows where it is, with a date that was never recorded said so", async () => {
    const user = userEvent.setup();
    const router = renderPanel();
    await user.type(screen.getByRole("textbox", { name: "Sample, media lot or vial code" }), "CV-7");
    await user.click(screen.getByRole("button", { name: "Find" }));
    const table = await screen.findByRole("table", { name: "Where it is now · 1 place" });
    expect(router.state.location.search).toBe("?tab=find&q=CV-7");
    expect(EquipmentInventoryService.whereIsIt).toHaveBeenCalledWith("CV-7", expect.any(AbortSignal));
    expect(within(table).getByRole("link", { name: "FR-01" }).getAttribute("href")).toBe("/inventory/equipment/9");
    expect(within(table).getAllByText("Not recorded").length).toBeGreaterThan(0);
  });

  it("says nothing holds the code, and says a failed search failed", async () => {
    vi.mocked(EquipmentInventoryService.whereIsIt).mockResolvedValue({ searchTerm: "ZZ", now: [], earlier: [], truncated: false });
    renderPanel("/?tab=find&q=ZZ");
    expect(await screen.findByText("No instrument holds or has held ZZ.")).toBeTruthy();
    cleanup();
    vi.mocked(EquipmentInventoryService.whereIsIt).mockRejectedValue(new Error("500"));
    renderPanel("/?tab=find&q=ZZ");
    expect(await screen.findByText("The search could not be completed.")).toBeTruthy();
    expect(screen.queryByText(/No instrument holds/)).toBeNull();
  });
});

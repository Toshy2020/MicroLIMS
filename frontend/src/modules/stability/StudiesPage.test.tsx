import { afterEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stabilityService } from "../../services/stabilityService";
import { StudiesPage } from "./StudiesPage";
import { StabilityDashboardPage } from "./StabilityDashboardPage";
import { renderStability } from "./testFixtures";

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); vi.unstubAllEnvs(); });

it("filters the studies register and keeps the protocol link navigable", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles");
  const user = userEvent.setup();
  const list = vi.spyOn(stabilityService, "list").mockResolvedValue({
    items: [{ id: 42, number: "STB-2036-042", title: "Ongoing study", itemId: 4, itemName: "Product A",
      sectionId: 3, sectionName: "Stability laboratory", status: "Approved", batchesCount: 2,
      conditions: ["25/60", "40/75"], nextDuePullDate: "2036-09-08", openPulls: 4, missedPulls: 1 }],
    page: 1, pageNumber: 1, pageSize: 25, totalPages: 1, totalCount: 1
  });
  renderStability(<StudiesPage />, ["Stability.View"]);
  expect((await screen.findByRole("link", { name: "STB-2036-042" })).getAttribute("href")).toBe("/stability/studies/42");
  expect(screen.getByText("Product A")).toBeTruthy();
  expect(screen.getByText("08 Sept 2036")).toBeTruthy();
  expect(screen.queryByText("2036-09-08")).toBeNull();
  await user.type(screen.getByRole("textbox", { name: "Search protocols" }), "Product");
  await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "Approved");
  expect(list).toHaveBeenLastCalledWith({ page: 1, pageSize: 25, search: "Product", status: "Approved" }, expect.any(AbortSignal));
  expect(screen.queryByRole("link", { name: "New protocol" })).toBeNull();
});

it("defaults the R&D dashboard to protocols awaiting independent approval", async () => {
  const list = vi.spyOn(stabilityService, "list").mockResolvedValue({
    items: [], page: 1, pageNumber: 1, pageSize: 25, totalPages: 0, totalCount: 0
  });
  renderStability(<StabilityDashboardPage />, ["Stability.View", "Stability.Approve"]);
  expect(await screen.findByText("No studies match these filters.")).toBeTruthy();
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ status: "Authored" }), expect.any(AbortSignal));
});

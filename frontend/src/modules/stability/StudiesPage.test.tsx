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

it("shows a dash when a study has no storage conditions", async () => {
  vi.spyOn(stabilityService, "list").mockResolvedValue({
    items: [{ id: 43, number: "STB-2036-043", title: "Empty conds", itemId: 4, itemName: "Product B",
      sectionId: 3, sectionName: "Stability laboratory", status: "Draft", batchesCount: 1,
      conditions: [], nextDuePullDate: null, openPulls: 0, missedPulls: 0 }],
    page: 1, pageNumber: 1, pageSize: 25, totalPages: 1, totalCount: 1
  });
  renderStability(<StudiesPage />, ["Stability.View"]);
  expect(await screen.findByRole("link", { name: "STB-2036-043" })).toBeTruthy();
  expect(screen.getAllByText("—")).toHaveLength(2);
});

it("keeps study register filters in the URL and passes back state to protocol links", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "list").mockResolvedValue({
    items: [{ id: 42, number: "STB-2036-042", title: "Ongoing study", itemId: 4, itemName: "Product A",
      sectionId: 3, sectionName: "Stability laboratory", status: "Approved", batchesCount: 2,
      conditions: ["25/60"], nextDuePullDate: "2036-09-08", openPulls: 4, missedPulls: 0 }],
    page: 1, pageNumber: 1, pageSize: 25, totalPages: 1, totalCount: 1
  });
  const { createMemoryRouter, RouterProvider } = await import("react-router-dom");
  const { render } = await import("@testing-library/react");
  const { PinnedLightTheme } = await import("../../theme/PinnedLightTheme");
  const { AuthProvider } = await import("../../contexts/AuthContext");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Stability.View"]));
  localStorage.setItem("microlims_user_id", "12");
  const router = createMemoryRouter([
    { path: "/stability/studies", element: <StudiesPage /> },
    { path: "/stability/studies/:id", element: <div>Protocol target</div> }
  ], { initialEntries: ["/stability/studies"] });
  render(<PinnedLightTheme><AuthProvider><RouterProvider router={router} /></AuthProvider></PinnedLightTheme>);
  await user.type(await screen.findByRole("textbox", { name: "Search protocols" }), "Ongoing");
  await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "Approved");
  expect(router.state.location.search).toContain("search=Ongoing");
  expect(router.state.location.search).toContain("status=Approved");
  await user.click(await screen.findByRole("link", { name: "STB-2036-042" }));
  expect(await screen.findByText("Protocol target")).toBeTruthy();
  expect(router.state.location.state).toEqual({ from: "/stability/studies?search=Ongoing&status=Approved" });
});

it("keeps every register column from 77f09ddc as its own field", async () => {
  vi.spyOn(stabilityService, "list").mockResolvedValue({
    items: [{ id: 42, number: "STB-2036-042", title: "Ongoing study", itemId: 4, itemName: "Product A",
      sectionId: 3, sectionName: "Stability laboratory", status: "Approved", batchesCount: 2,
      conditions: ["25/60"], nextDuePullDate: "2036-09-08", openPulls: 4, missedPulls: 0 }],
    page: 1, pageNumber: 1, pageSize: 25, totalPages: 1, totalCount: 1
  });
  renderStability(<StudiesPage />, ["Stability.View"]);
  const table = await screen.findByRole("table", { name: "Stability studies" });
  const headers = Array.from(table.querySelectorAll("thead th")).map((th) => th.textContent);
  expect(headers).toEqual([
    "Protocol",
    "Title",
    "Item",
    "Laboratory section",
    "Status",
    "Batches",
    "Conditions",
    "Next due pull",
    "Open pulls",
    "Missed pulls"
  ]);
});

it("ignores page filter params as table params and does not let a default saved view override a filtered address", async () => {
  const { tableViewService } = await import("../../components/lab/table/services/tableViewService");
  const { createMemoryRouter, RouterProvider } = await import("react-router-dom");
  const { render, waitFor } = await import("@testing-library/react");
  const { PinnedLightTheme } = await import("../../theme/PinnedLightTheme");
  const { AuthProvider } = await import("../../contexts/AuthContext");
  vi.spyOn(tableViewService, "list").mockResolvedValue([
    {
      id: 9,
      tableKey: "stability.register",
      name: "My default",
      scope: "Personal",
      sectionId: null,
      sectionName: null,
      isMine: true,
      isDefault: true,
      ownerName: "Sam Section",
      canEdit: true,
      stateJson: JSON.stringify({
        v: 1,
        filters: { status: "Draft" },
        search: "DefaultSearch",
        sort: null,
        pageSize: 50,
        columns: ["number", "title", "itemName"],
        density: "compact"
      })
    }
  ]);
  const list = vi.spyOn(stabilityService, "list").mockResolvedValue({
    items: [], page: 1, pageNumber: 1, pageSize: 25, totalPages: 0, totalCount: 0
  });
  localStorage.setItem("microlims_permissions", JSON.stringify(["Stability.View"]));
  localStorage.setItem("microlims_user_id", "12");
  const router = createMemoryRouter([
    { path: "/stability/studies", element: <StudiesPage /> }
  ], { initialEntries: ["/stability/studies?search=Ongoing&status=Approved"] });
  render(<PinnedLightTheme><AuthProvider><RouterProvider router={router} /></AuthProvider></PinnedLightTheme>);
  await waitFor(() => expect(tableViewService.list).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 50));
  expect(router.state.location.search).toBe("?search=Ongoing&status=Approved");
  expect(list).toHaveBeenLastCalledWith({ status: "Approved", search: "Ongoing", page: 1, pageSize: 25 }, expect.any(AbortSignal));
  expect(screen.queryByText(/Not applied/u)).toBeNull();
});

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { i18n } from "../../i18n";
import { erpService, type CorrectionTask } from "../../services/erpService";
import { laboratorySectionService, type LaboratorySection } from "../../services/laboratorySectionService";
import { resetSharedMyLabsRequests } from "../../hooks/useMyLabs";
import { myWorkService } from "./services/myWorkService";
import type { MyWorkGroup, MyWorkItem, MyWorkResponse } from "./myWorkTypes";
import { MyWorkPage } from "./MyWorkPage";
import { ManualCorrectionTasks } from "../erp/ManualCorrectionTasks";

beforeAll(async () => {
  await i18n.loadNamespaces(["myWork", "admin"]);
});

vi.mock("./services/myWorkService", () => ({
  myWorkService: { get: vi.fn(), summary: vi.fn(), take: vi.fn(), release: vi.fn() }
}));
vi.mock("../../services/actionAvailabilityService", () => ({
  actionAvailabilityService: { get: vi.fn().mockResolvedValue([]) }
}));
vi.mock("../../services/erpService", () => ({
  erpService: { tasks: vi.fn(), closeTask: vi.fn() }
}));
vi.mock("../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getMySections: vi.fn(), getSections: vi.fn() }
}));

const item = (n: number, lab: "MICRO" | "FP", over: Partial<MyWorkItem> = {}): MyWorkItem => ({
  key: `k-${n}`,
  groupKey: "toPerform",
  identifier: `SMP-${n}`,
  title: `Test ${n}`,
  urgency: "Today",
  locked: false,
  target: { type: "test-step", sampleId: n, testOrderId: n },
  actions: [],
  lab,
  ...over
});

const group = (items: MyWorkItem[], over: Partial<MyWorkGroup> = {}): MyWorkGroup => ({
  key: "toPerform",
  title: "Tests to perform",
  count: items.length,
  lockedCount: 0,
  hasMore: false,
  items,
  ...over
});

const response = (groups: MyWorkGroup[], over: Partial<MyWorkResponse> = {}): MyWorkResponse => ({
  serverTimeUtc: "2026-11-14T09:00:00Z",
  timeZoneId: "UTC",
  unavailableSources: [],
  groups,
  ...over
});

const task = (id: number, lot: string): CorrectionTask =>
  ({ id, inspectionLotNumber: lot, sampleId: id + 100, createdAtUtc: "2026-11-13T08:00:00Z", reason: `Reason ${id}`, version: 1 }) as CorrectionTask;

const section = (code: string, name: string) => ({ sectionCode: code, sectionName: name }) as LaboratorySection;

function LocationEcho() {
  const loc = useLocation();
  return <div data-testid="location-echo">{`${loc.pathname}${loc.search}`}</div>;
}

function renderPage(entry = "/my-work", permissions: string[] = []) {
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  localStorage.setItem("microlims_username", "qa");
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/my-work" element={<><MyWorkPage /><LocationEcho /></>} />
            <Route path="/dashboard" element={<div>Dashboard page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

const refresh = () => act(async () => { window.dispatchEvent(new Event("focus")); });
const erp = [PERMISSIONS.ERP_APPROVE_CORRECTION, PERMISSIONS.ERP_MONITOR];
const dashboard = PERMISSIONS.DASHBOARDS_LAB_OVERVIEW;

beforeEach(() => {
  vi.clearAllMocks();
  resetSharedMyLabsRequests();
  vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([section("MICRO", "Microbiology")]);
  vi.mocked(erpService.tasks).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

describe("MyWorkPage refresh", () => {
  it("leaves focus in the search box", async () => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.get)
      .mockResolvedValueOnce(response([group([item(1, "MICRO"), item(2, "MICRO")])]))
      .mockResolvedValue(response([group([item(1, "MICRO"), item(2, "MICRO"), item(3, "MICRO")])]));
    renderPage();
    (await screen.findByRole("link", { name: /SMP-2/ })).focus();
    const search = screen.getByLabelText(/Search by identifier/i);
    await user.click(search);
    await refresh();
    await screen.findByText("SMP-3");
    expect(document.activeElement).toBe(search);
  });

  it("puts focus back when the focused row moved group, but not after the user clicked elsewhere", async () => {
    const user = userEvent.setup();
    const first = response([group([item(1, "MICRO")])]);
    const moved = response([group([item(1, "MICRO", { key: "k-1" })], { key: "returned", title: "Returned to me" })]);
    vi.mocked(myWorkService.get).mockResolvedValueOnce(first).mockResolvedValueOnce(moved)
      .mockResolvedValueOnce(first);
    renderPage();
    (await screen.findByRole("link", { name: /SMP-1/ })).focus();
    await refresh();
    await screen.findByRole("heading", { name: /Returned to me/ });
    expect(document.activeElement).toBe(screen.getByRole("link", { name: /SMP-1/ }));
    await user.click(document.body);
    (document.activeElement as HTMLElement).blur();
    await refresh();
    await screen.findByRole("heading", { name: /Tests to perform/ });
    expect(document.activeElement).toBe(document.body);
  });

  it("warns while a refresh has failed, keeps the rows, and clears the warning on success", async () => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.get)
      .mockResolvedValueOnce(response([group([item(1, "MICRO")])]))
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue(response([group([item(2, "MICRO")])], { serverTimeUtc: "2026-11-14T10:30:00Z" }));
    renderPage();
    await screen.findByText("SMP-1");
    await refresh();
    const warning = await screen.findByRole("alert");
    expect(warning.textContent).toMatch(/may be out of date/i);
    expect(warning.textContent).toContain("14 Nov 2026, 09:00 UTC");
    expect(screen.getByText("SMP-1")).toBeTruthy();
    await user.click(within(warning).getByRole("button", { name: "Retry" }));
    await screen.findByText("SMP-2");
    expect(screen.queryByText(/may be out of date/i)).toBeNull();
    expect(screen.getByText("Last updated 14 Nov 2026, 10:30 UTC")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Refresh" }));
  });

  it("shows busy on Refresh without disabling it and announces only a manual refresh", async () => {
    const user = userEvent.setup();
    let finish: (value: MyWorkResponse) => void = () => {};
    vi.mocked(myWorkService.get)
      .mockResolvedValueOnce(response([group([item(1, "MICRO")])]))
      .mockResolvedValueOnce(response([group([item(1, "MICRO")])]))
      .mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    renderPage();
    await screen.findByText("SMP-1");
    await refresh();
    expect(screen.queryByText("List updated.")).toBeNull();
    const button = screen.getByRole("button", { name: "Refresh" });
    await user.click(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect((button as HTMLButtonElement).disabled).toBe(false);
    await act(async () => finish(response([group([item(1, "MICRO")])])));
    expect(await screen.findByText("List updated.")).toBeTruthy();
    expect(button.getAttribute("aria-busy")).toBeNull();
  });
});

describe("MyWorkPage SAP correction tasks", () => {
  it("shows nothing when there are no open tasks and then redirects an empty queue", async () => {
    vi.mocked(myWorkService.get).mockResolvedValue(response([]));
    renderPage("/my-work", [...erp, dashboard]);
    expect(await screen.findByText("Dashboard page")).toBeTruthy();
    expect(erpService.tasks).toHaveBeenCalled();
  });

  it("does not redirect while the tasks are unknown", async () => {
    vi.mocked(myWorkService.get).mockResolvedValue(response([]));
    vi.mocked(erpService.tasks).mockImplementation(() => new Promise(() => {}));
    renderPage("/my-work", [...erp, dashboard]);
    await waitFor(() => expect(myWorkService.get).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText("Dashboard page")).toBeNull();
    expect(screen.queryByText("Nothing waiting for you")).toBeNull();
    expect(screen.queryByRole("heading", { name: /correction tasks/i })).toBeNull();
  });

  it("shows the load error with Retry and does not redirect", async () => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.get).mockResolvedValue(response([]));
    vi.mocked(erpService.tasks).mockRejectedValueOnce(new Error("down")).mockResolvedValue([task(1, "LOT-1")]);
    renderPage("/my-work", [...erp, dashboard]);
    const heading = await screen.findByRole("heading", { name: /correction tasks/i });
    const region = heading.closest("section") as HTMLElement;
    expect(within(region).getByRole("alert")).toBeTruthy();
    expect(screen.queryByText("Dashboard page")).toBeNull();
    await user.click(within(region).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("LOT-1")).toBeTruthy();
  });

  it("puts open tasks below the work groups, reloads them with Refresh and does not claim the queue is empty", async () => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.get).mockResolvedValue(response([group([item(1, "MICRO")])]));
    vi.mocked(erpService.tasks).mockResolvedValue([task(1, "LOT-1"), task(2, "LOT-2")]);
    renderPage("/my-work", erp);
    await screen.findByText("LOT-2");
    const work = await screen.findByRole("heading", { name: /Tests to perform/ });
    const sap = screen.getByRole("heading", { name: /correction tasks/i });
    expect(work.compareDocumentPosition(sap) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const before = vi.mocked(erpService.tasks).mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(vi.mocked(erpService.tasks).mock.calls.length).toBe(before + 1));
    cleanup();
    vi.mocked(myWorkService.get).mockResolvedValue(response([]));
    renderPage("/my-work", [...erp, dashboard]);
    await screen.findByText("LOT-1");
    expect(screen.queryByText("Nothing waiting for you")).toBeNull();
    expect(screen.queryByText("Dashboard page")).toBeNull();
  });

  it("keeps focus on the page when closing the last task removes the section", async () => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.get).mockResolvedValue(response([group([item(1, "MICRO")])]));
    vi.mocked(erpService.tasks).mockResolvedValueOnce([task(1, "LOT-1")]).mockResolvedValue([]);
    vi.mocked(erpService.closeTask).mockResolvedValue(undefined as never);
    renderPage("/my-work", erp);
    await screen.findByText("LOT-1");
    await user.click(screen.getByRole("button", { name: /actions/i }));
    const closeItem = await screen.findByRole("menuitem", { name: /Close/i });
    const closeLabel = closeItem.textContent ?? "";
    await user.click(closeItem);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "Done in SAP");
    await user.click(within(dialog).getByRole("button", { name: closeLabel }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /correction tasks/i })).toBeNull());
    expect(erpService.closeTask).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), "Done in SAP");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("region", { name: "Work items" })));
  });
});

describe("MyWorkPage laboratory tabs", () => {
  beforeEach(() => {
    vi.mocked(laboratorySectionService.getMySections)
      .mockResolvedValue([section("MICRO", "Microbiology"), section("FP", "Physicochemical")]);
  });

  it("reads the tab from the URL, sends it, and never shows the other laboratory's rows under it", async () => {
    const user = userEvent.setup();
    let finishMicro: (value: MyWorkResponse) => void = () => {};
    let finishFp: (value: MyWorkResponse) => void = () => {};
    vi.mocked(myWorkService.get).mockImplementation((lab) => new Promise((resolve) => {
      if (lab === "FP") finishFp = resolve;
      else if (lab === "MICRO") finishMicro = resolve;
      else resolve(response([group([item(1, "MICRO"), item(2, "FP")])]));
    }));
    renderPage("/my-work?lab=FP");
    const fp = await screen.findByRole("tab", { name: "Physicochemical" });
    expect(fp.getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(myWorkService.get).toHaveBeenCalledWith("FP", expect.any(AbortSignal)));
    expect(myWorkService.get).not.toHaveBeenCalledWith(undefined, expect.any(AbortSignal));
    await user.click(screen.getByRole("tab", { name: "Microbiology" }));
    expect(screen.getByTestId("location-echo").textContent).toContain("lab=MICRO");
    await waitFor(() => expect(myWorkService.get).toHaveBeenCalledWith("MICRO", expect.any(AbortSignal)));
    await act(async () => finishFp(response([group([item(2, "FP")])])));
    expect(screen.queryByText("SMP-2")).toBeNull();
    await act(async () => finishMicro(response([group([item(1, "MICRO")])])));
    expect(await screen.findByText("SMP-1")).toBeTruthy();
    // Rows already on screen for one tab leave as soon as the other is chosen.
    await user.click(screen.getByRole("tab", { name: "Physicochemical" }));
    expect(screen.queryByText("SMP-1")).toBeNull();
    await act(async () => finishFp(response([group([item(2, "FP")])])));
    await screen.findByText("SMP-2");
    await user.click(screen.getByRole("tab", { name: "Microbiology" }));
    expect(screen.queryByText("SMP-2")).toBeNull();
    await user.click(screen.getByRole("tab", { name: "All" }));
    expect(screen.getByTestId("location-echo").textContent).not.toContain("lab=");
    expect(await screen.findByText("SMP-2")).toBeTruthy();
  });

  it("treats an unknown value as All", async () => {
    vi.mocked(myWorkService.get).mockResolvedValue(response([group([item(1, "MICRO")])]));
    renderPage("/my-work?lab=XYZ");
    expect((await screen.findByRole("tab", { name: "All" })).getAttribute("aria-selected")).toBe("true");
    await screen.findByText("SMP-1");
    expect(myWorkService.get).toHaveBeenCalledWith(undefined, expect.any(AbortSignal));
    expect(myWorkService.get).not.toHaveBeenCalledWith("XYZ", expect.any(AbortSignal));
  });

  it("shows no tabs to a user of one laboratory", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([section("MICRO", "Microbiology")]);
    vi.mocked(myWorkService.get).mockResolvedValue(response([group([item(1, "MICRO")])]));
    renderPage("/my-work?lab=FP");
    await screen.findByText("SMP-1");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(myWorkService.get).not.toHaveBeenCalledWith("FP", expect.any(AbortSignal));
  });

  it("offers one Show all link per laboratory on All and one for the chosen tab", async () => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.get).mockResolvedValue(
      response([group([item(1, "MICRO")], { key: "review", count: 73, hasMore: true })])
    );
    renderPage();
    await screen.findByRole("tab", { name: "All" });
    expect((await screen.findByRole("link", { name: "Open Microbiology workspace" })).getAttribute("href"))
      .toBe("/microbiology/workspace?status=UnderReview");
    expect(screen.getByRole("link", { name: "Open Physicochemical workspace" }).getAttribute("href"))
      .toBe("/physicochemical/workspace?status=UnderReview");
    await user.click(screen.getByRole("tab", { name: "Physicochemical" }));
    expect((await screen.findByRole("link", { name: /Show all 73/ })).getAttribute("href"))
      .toBe("/physicochemical/workspace?status=UnderReview");
  });
});

describe("MyWorkPage counts and rows", () => {
  it("says what the tiles cover only when a group has more rows", async () => {
    vi.mocked(myWorkService.get)
      .mockResolvedValueOnce(response([group([item(1, "MICRO"), item(2, "MICRO")])]))
      .mockResolvedValue(response([group([item(1, "MICRO"), item(2, "MICRO")], { count: 73, hasMore: true })]));
    renderPage();
    await screen.findByText("SMP-1");
    expect(screen.queryByText(/loaded rows only/i)).toBeNull();
    expect(screen.queryByText(/of 73 shown/)).toBeNull();
    await refresh();
    expect(await screen.findByText(/loaded rows only \(first 50 per group\)/i)).toBeTruthy();
    expect(screen.getByText("2 of 73 shown")).toBeTruthy();
    // The number stays true when the search hides rows.
    await userEvent.setup().type(screen.getByLabelText(/Search by identifier/i), "SMP-2");
    expect(screen.getByText("1 of 73 shown")).toBeTruthy();
  });

  it("names unavailable sources, keeping unknown keys, and says Locked in text", async () => {
    vi.mocked(myWorkService.get).mockResolvedValue(
      response(
        [group([item(1, "MICRO", { locked: true, lockReason: "You performed a test on this sample" })])],
        { unavailableSources: ["incubations", "somethingNew"] }
      )
    );
    renderPage();
    expect(await screen.findByText(/Incubations, somethingNew/)).toBeTruthy();
    const row = screen.getByTestId("my-work-row-k-1");
    expect(within(row).getByText("Locked")).toBeTruthy();
    expect(row.getAttribute("aria-disabled")).toBeNull();
  });
});

describe("MyWorkPage fix round 1", () => {
  it("never redirects or claims an empty queue while a source is unavailable", async () => {
    vi.mocked(myWorkService.get).mockResolvedValue(response([], { unavailableSources: ["incubations"] }));
    renderPage("/my-work", [dashboard]);
    expect(await screen.findByText("Some work could not be loaded")).toBeTruthy();
    await act(async () => {});
    expect(screen.queryByText("Dashboard page")).toBeNull();
    expect(screen.queryByText("Nothing waiting for you")).toBeNull();
    expect(screen.queryByText(/up to date/)).toBeNull();
  });

  it("does not treat the SAP tasks as empty while they are read again", async () => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.get).mockResolvedValue(response([]));
    vi.mocked(erpService.tasks).mockResolvedValueOnce([]).mockImplementation(() => new Promise(() => {}));
    renderPage("/my-work", erp);
    await screen.findByText("Nothing waiting for you");
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("Checking SAP correction tasks...")).toBeTruthy();
    expect(screen.queryByText("Nothing waiting for you")).toBeNull();
  });

  it("keeps the section and focus while Retry runs", async () => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.get).mockResolvedValue(response([group([item(1, "MICRO")])]));
    let finish: (rows: CorrectionTask[]) => void = () => {};
    vi.mocked(erpService.tasks).mockRejectedValueOnce(new Error("down"))
      .mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    renderPage("/my-work", erp);
    const retry = await screen.findByRole("button", { name: "Retry" });
    await user.click(retry);
    expect(screen.getByRole("heading", { name: /correction tasks/i })).toBeTruthy();
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(retry);
    await act(async () => finish([task(1, "LOT-1")]));
    expect(await screen.findByText("LOT-1")).toBeTruthy();
    await waitFor(() => expect(document.activeElement)
      .toBe(screen.getByRole("heading", { name: /correction tasks/i })));
  });

  it("keeps a typed closing comment when a re-read empties the list, and asks before discarding it", async () => {
    const user = userEvent.setup();
    vi.mocked(erpService.tasks).mockResolvedValueOnce([task(1, "LOT-1")]).mockResolvedValue([]);
    const view = (token: number) => <PinnedLightTheme><ManualCorrectionTasks refreshToken={token} /></PinnedLightTheme>;
    const { rerender } = render(view(0));
    await user.click(await screen.findByRole("button", { name: /actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: /Close/i }));
    await user.type(within(await screen.findByRole("dialog")).getByRole("textbox"), "typed");
    await act(async () => rerender(view(1)));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /correction tasks/i, hidden: true })).toBeNull());
    expect((within(screen.getByRole("dialog")).getByRole("textbox") as HTMLTextAreaElement).value).toBe("typed");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
  });

  it("does not take focus back after Take when the user has moved on", async () => {
    const user = userEvent.setup();
    let finishTake: () => void = () => {};
    vi.mocked(myWorkService.take).mockImplementation(() => new Promise((resolve) => { finishTake = () => resolve(undefined as never); }));
    vi.mocked(myWorkService.get)
      .mockResolvedValueOnce(response([group([item(1, "MICRO", { actions: ["take"] })])]))
      .mockResolvedValue(response([group([item(1, "MICRO", { actions: [] })])]));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Take" }));
    const search = screen.getByLabelText(/Search by identifier/i);
    await user.click(search);
    await act(async () => finishTake());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Take" })).toBeNull());
    expect(document.activeElement).toBe(search);
  });

  it("forgets the pending focus when the reload after Take fails", async () => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.take).mockResolvedValue(undefined as never);
    vi.mocked(myWorkService.get)
      .mockResolvedValueOnce(response([group([item(1, "MICRO", { actions: ["take"] })])]))
      .mockRejectedValueOnce(new Error("x"))
      .mockResolvedValue(response([group([item(1, "MICRO", { actions: ["release"] })])]));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Take" }));
    await screen.findByText(/may be out of date/);
    (document.activeElement as HTMLElement).blur();
    await refresh();
    // A later list is an ordinary refresh: focus is not sent to the taken row's next action.
    const release = await screen.findByRole("button", { name: "Release" });
    await act(async () => {});
    expect(document.activeElement).not.toBe(release);
  });

  it("shows no zeros when the first load of a tab fails", async () => {
    vi.mocked(myWorkService.get).mockRejectedValue(new Error("x"));
    renderPage();
    await screen.findByRole("alert");
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.queryByText(/items? shown/)).toBeNull();
    expect(screen.getAllByText("—").length).toBe(4);
  });

  it("speaks only for the chosen laboratory in its empty state", async () => {
    vi.mocked(laboratorySectionService.getMySections)
      .mockResolvedValue([section("MICRO", "Microbiology"), section("FP", "Physicochemical")]);
    vi.mocked(myWorkService.get).mockResolvedValue(response([]));
    renderPage("/my-work?lab=FP");
    expect(await screen.findByText("There is no work for you in Physicochemical.")).toBeTruthy();
    expect(screen.queryByText(/All assigned tests/)).toBeNull();
  });

  it("keeps the refresh announcement out of the item count and clears it at the next poll", async () => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.get).mockResolvedValue(response([group([item(1, "MICRO")])]));
    renderPage();
    await screen.findByText("SMP-1");
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    const spoken = await screen.findByText("List updated.");
    expect(spoken.closest("[aria-live]")?.textContent).toBe("List updated.");
    await refresh();
    await waitFor(() => expect(screen.queryByText("List updated.")).toBeNull());
  });
});

describe("MyWorkPage fix round 2", () => {
  it.each(["Take", "Release"])("moves focus to the queue when %s removes the last row", async (name) => {
    const user = userEvent.setup();
    vi.mocked(myWorkService.take).mockResolvedValue(undefined as never);
    vi.mocked(myWorkService.release).mockResolvedValue(undefined as never);
    vi.mocked(myWorkService.get)
      .mockResolvedValueOnce(response([group([item(1, "MICRO", { actions: [name === "Take" ? "take" : "release"] })])]))
      .mockResolvedValue(response([]));
    renderPage();
    await user.click(await screen.findByRole("button", { name }));
    if (name === "Release") {
      await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Release" }));
    }
    await screen.findByText("Nothing waiting for you");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("region", { name: "Work items" })));
  });

  it("does not show All work as a filter", async () => {
    vi.mocked(myWorkService.get).mockResolvedValue(response([group([item(1, "MICRO")])]));
    renderPage();
    await screen.findByText("SMP-1");
    expect(screen.queryByText(/Filtering/)).toBeNull();
    expect(screen.queryByRole("button", { name: /All work.*Filtering/ })).toBeNull();
  });
});

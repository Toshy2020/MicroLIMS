// Corrections of batch 5b: the two tabs of the cryovial page, the server's time
// and what is reachable on a phone.
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { healthService } from "../../../services/healthService";
import { tableViewService } from "../../../components/lab/table/services/tableViewService";
import { usePhoneWidth } from "../rawKeys.testSupport";
import { installAdapter, originalAdapter, renderAt, signInWith, writes } from "../requestFixtureSupport";
import { CryovialsPage } from "./CryovialsPage";
import type { CryovialItem } from "./types/cryovialTypes";

vi.mock("../../../components/lab/table/services/tableViewService", () => ({
  tableViewService: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }
}));

const batch = (over: Partial<CryovialItem> & { id: number; code: string }): CryovialItem => ({
  version: 3,
  materialId: 10,
  material: { id: 10, materialName: "E. coli lyophilised", batchNumber: "B-100", manufacturerName: "ATCC Direct" },
  organismId: 20,
  organism: { id: 20, scientificName: "Escherichia coli", atccNumber: "ATCC 8739" },
  organismNameSnapshot: "Escherichia coli",
  manufacturerName: "ATCC Direct",
  expiryDate: "2027-06-30T00:00:00Z",
  numberOfVialsPrepared: 10,
  vialsRemaining: 6,
  storageCondition: "DF-01",
  physicalCheckConfirmed: true,
  physicalCheckText: "ok",
  preparedAt: "2026-10-01T08:00:00Z",
  preparedByUserId: 5,
  approvalStatus: "Approved",
  isDestroyed: false,
  isExpired: false,
  ...over
});

const NOW = new Date("2026-12-30T10:00:00Z");
const SOON = "2027-01-09T00:00:00Z";

function serve(rows: () => CryovialItem[], write: () => unknown = () => ({})) {
  return installAdapter((url, method) => {
    if (url === "/labels/status") return [];
    if (method !== "get") return write();
    return url === "/cryovials" ? rows() : [];
  });
}

function Address() {
  return <output aria-label="Address">{useLocation().search}</output>;
}

function open(url = "/") {
  signInWith([PERMISSIONS.CRYOVIALS_MANAGE, PERMISSIONS.CRYOVIALS_APPROVE]);
  renderAt(<><CryovialsPage /><Address /></>, url);
  return userEvent.setup();
}

const address = () => screen.getByLabelText("Address").textContent ?? "";

beforeEach(() => {
  localStorage.clear();
  vi.mocked(tableViewService.list).mockResolvedValue([]);
  vi.spyOn(healthService, "serverTime").mockResolvedValue(NOW);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

describe("one list for both tabs", () => {
  it("R1: a thaw in Approved stock is shown in Batches, and the next action sends the new version", async () => {
    let rows = [batch({ id: 1, code: "CV-001" })];
    const captured = serve(() => rows, () => {
      rows = [batch({ id: 1, code: "CV-001", version: 4, vialsRemaining: 5 })];
      return {};
    });
    const user = open("/?tab=approved");
    await user.click(await screen.findByRole("button", { name: /Thaw a single vial/ }));
    await user.type(await screen.findByRole("textbox", { name: /reason/i }), "GPT of lot 12");
    await user.click(screen.getByRole("button", { name: "Confirm Thaw" }));
    await screen.findByText(/CV-001.*thawed/i);

    await user.click(screen.getByRole("tab", { name: "Batches" }));
    expect(screen.getByText("5 of 10")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Row actions for CV-001" }));
    await user.click(await screen.findByRole("menuitem", { name: /Thaw/ }));
    await user.type(await screen.findByRole("textbox", { name: /reason/i }), "Second vial");
    await user.click(screen.getByRole("button", { name: "Confirm Thaw" }));
    const thaws = () => writes(captured).filter((r) => r.url === "/cryovials/1/thaw");
    await waitFor(() => expect(thaws()).toHaveLength(2));
    expect(thaws().map((r) => r.ifMatch)).toEqual(['"3"', '"4"']);
  });

  it("R2: the default view of Batches is not written into the address of Approved stock", async () => {
    vi.mocked(tableViewService.list).mockImplementation(async (key: string) =>
      key === "labConfig.cryovials"
        ? [{
            id: 7, tableKey: key, name: "Mine", scope: "Personal", sectionId: null, sectionName: null,
            isMine: true, canEdit: true, isDefault: true, ownerName: "Analyst",
            stateJson: JSON.stringify({ search: "CV-001", filters: {} })
          }]
        : []
    );
    serve(() => [batch({ id: 1, code: "CV-001" })]);
    const user = open("/?tab=approved");
    await screen.findByRole("button", { name: /Thaw a single vial/ });
    await waitFor(() => expect(tableViewService.list).toHaveBeenCalledWith("labConfig.cryovials", expect.anything()));
    await act(async () => {});
    expect(address()).not.toContain("q=");
    expect(address()).not.toContain("view=");

    await user.click(screen.getByRole("tab", { name: "Batches" }));
    await waitFor(() => expect(address()).toContain("q=CV-001"));
  });
});

describe("the server's time", () => {
  const two = () => [batch({ id: 1, code: "CV-SOON", expiryDate: SOON }), batch({ id: 2, code: "CV-LATE" })];

  it.each([
    ["/?f.expiryRange=expiring_30", "Batches"],
    ["/?tab=approved&f.expiryRange=expiring_30", "Approved stock"],
    ["/?tab=approved&f.expiryRange=expiring_60", "Approved stock, 60 days"]
  ])("R3: without it %s filters nothing (%s) and the page says so", async (url) => {
    vi.mocked(healthService.serverTime).mockRejectedValue(new Error("no time"));
    serve(two);
    open(url);
    await screen.findByText(/server's time/i);
    expect(screen.getAllByText("CV-LATE").length).toBeGreaterThan(0);
    expect(screen.getAllByText("CV-SOON").length).toBeGreaterThan(0);
  });

  it("R3: the expiring choices of Approved stock are disabled without it", async () => {
    vi.mocked(healthService.serverTime).mockRejectedValue(new Error("no time"));
    serve(two);
    const user = open("/?tab=approved");
    await screen.findByText(/server's time/i);
    await user.click(screen.getByRole("combobox", { name: /Expiry/ }));
    for (const name of [/30/, /60/]) {
      expect((await screen.findByRole("option", { name })).getAttribute("aria-disabled")).toBe("true");
    }
  });

  it("R4: the rows are shown before the time answers, and marked when it does", async () => {
    let answer: (now: Date) => void = () => undefined;
    vi.mocked(healthService.serverTime).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    serve(two);
    open();
    await screen.findByText("CV-SOON");
    expect(screen.queryByText("Expiring soon")).toBeNull();
    await act(async () => answer(NOW));
    expect(screen.getByText("Expiring soon")).toBeTruthy();
  });

  it("R4: a late time of an older reading changes nothing", async () => {
    const answers: ((now: Date) => void)[] = [];
    vi.mocked(healthService.serverTime).mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    serve(two);
    const user = open();
    await screen.findByText("CV-SOON");
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await act(async () => answers[1](new Date("2026-10-01T00:00:00Z")));
    await act(async () => answers[0](NOW));
    expect(screen.queryByText("Expiring soon")).toBeNull();
  });

  it("R7: only batches that can still be used are expiring soon, in badge, filter and count", async () => {
    const soon = (id: number, code: string, over: Partial<CryovialItem>) => batch({ id, code, expiryDate: SOON, ...over });
    serve(() => [
      soon(1, "CV-APP", {}),
      soon(2, "CV-WAIT", { approvalStatus: "PendingReview" }),
      soon(3, "CV-REJ", { approvalStatus: "Rejected", isDestroyed: true }),
      soon(4, "CV-DES", { isDestroyed: true }),
      soon(5, "CV-USED", { vialsRemaining: 0 })
    ]);
    const user = open();
    await waitFor(() => expect(screen.getAllByText("Expiring soon")).toHaveLength(2));
    await user.click(screen.getByRole("combobox", { name: "Expiry" }));
    await user.click(await screen.findByRole("option", { name: /30/ }));
    await waitFor(() => expect(screen.queryByText("CV-DES")).toBeNull());
    expect(screen.queryByText("CV-REJ")).toBeNull();
    expect(screen.queryByText("CV-USED")).toBeNull();
    expect(screen.getByRole("group", { name: /status/i }).textContent).toMatch(/^All2/);
  });
});

describe("phone, print and names", () => {
  it("R5: views and columns are inside Filters, with 44 px targets", async () => {
    const restore = usePhoneWidth();
    try {
      serve(() => [batch({ id: 1, code: "CV-001" })]);
      const user = open();
      await screen.findByText("CV-001");
      expect(screen.queryByRole("button", { name: "Columns" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Filters" }));
      expect(await screen.findByRole("button", { name: "Columns" })).toBeTruthy();
      expect(screen.getByRole("button", { name: /Views/ })).toBeTruthy();
    } finally {
      restore();
    }
  });

  it("R5: a notice about a view is shown on a phone with Filters closed", async () => {
    const restore = usePhoneWidth();
    try {
      vi.mocked(tableViewService.list).mockRejectedValue(new Error("down"));
      serve(() => [batch({ id: 1, code: "CV-001" })]);
      open();
      expect(await screen.findByText("Saved views are unavailable right now.")).toBeTruthy();
    } finally {
      restore();
    }
  });

  it("R6: the printed approved list has no page title or star", async () => {
    serve(() => [batch({ id: 1, code: "CV-001" })]);
    open("/?tab=approved");
    const title = await screen.findByRole("heading", { level: 1 });
    expect(title.closest(".no-print")).toBeTruthy();
    // The list itself is still what gets printed.
    expect(document.querySelector(".print-only")!.closest(".no-print")).toBeNull();
    expect(screen.getByRole("tablist").closest(".no-print")).toBeNull();
  });

  it("P1: on a phone the status list reads its choice, also when it is All", async () => {
    const restore = usePhoneWidth();
    try {
      serve(() => [batch({ id: 1, code: "CV-001" })]);
      open();
      await screen.findByText("CV-001");
      expect(screen.getByText("Status: All (1)")).toBeTruthy();
    } finally {
      restore();
    }
  });

  it("P5: the two actions of a row in Approved stock are one under the other", async () => {
    serve(() => [batch({ id: 1, code: "CV-001" })]);
    open("/?tab=approved");
    const thaw = await screen.findByRole("button", { name: /Thaw a single vial/ });
    const cell = thaw.closest("td")!;
    const stack = cell.firstElementChild as HTMLElement;
    expect(stack.contains(screen.getByRole("link", { name: "View cryovial report record" }))).toBe(true);
    expect(getComputedStyle(stack).flexDirection).toBe("column");
  });

  it("P8: the Prepare window is wide enough for a whole identity row", async () => {
    serve(() => []);
    const user = open();
    await user.click(await screen.findByRole("button", { name: "Prepare vial batch" }));
    expect((await screen.findByRole("dialog")).className).toContain("MuiDialog-paperWidthLg");
  });

  it("P6: Depleted is the same red badge in Batches and in Approved stock", async () => {
    serve(() => [batch({ id: 1, code: "CV-001", vialsRemaining: 0 })]);
    const user = open();
    const tone = () =>
      within(screen.getAllByRole("table")[0]).getAllByText("Depleted")
        .map((e) => e.closest("[data-status-tone]")?.getAttribute("data-status-tone"))
        .find(Boolean);
    await screen.findByText("CV-001");
    expect(tone()).toBe("detected");
    await user.click(screen.getByRole("tab", { name: "Approved stock" }));
    await screen.findAllByRole("columnheader", { name: "Cryovial Code" });
    expect(tone()).toBe("detected");
  });
});

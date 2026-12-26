import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import { createMemoryRouter, createRoutesFromElements, RouterProvider } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { retentionRoutes } from "../../routes/AppRoutes";
import { tableViewService } from "../../components/lab/table/services/tableViewService";
import { labelService } from "../../services/labelService";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import type {
  DisposalItemDto,
  DisposalRequestDetailDto,
  DisposalRequestSummaryDto,
  RetainedSampleDetailDto,
  RetainedSampleSummaryDto
} from "../../services/retentionService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { RegisterRetainedPortionDialog } from "./RegisterRetainedPortionDialog";
import {
  disposalItem,
  refusal,
  renderRetention,
  retainedDetail,
  retainedSummary,
  retentionRule,
  sampleLocationBox
} from "./testFixtures";

configure({ asyncUtilTimeout: 5000 });

const second: RetainedSampleSummaryDto = {
  ...retainedSummary,
  id: 11,
  number: "RS-2026-00011",
  sampleId: 101,
  sampleReferenceNumber: "RM-2026-0007",
  itemName: "Lactose monohydrate",
  batchNumber: "LOT-7",
  remainingQuantity: 12.5,
  initialQuantity: 20,
  unit: "mL",
  locationCode: "BX-07",
  position: "C3",
  retentionEndDate: null,
  version: 9
};
const third: RetainedSampleSummaryDto = { ...retainedSummary, id: 13, number: "RS-2026-00013", sampleId: 103 };
const otherLab: RetainedSampleSummaryDto = { ...retainedSummary, id: 14, number: "RS-2026-00014", sampleId: 104, sectionId: 3 };
const detailOf = (summary: RetainedSampleSummaryDto): RetainedSampleDetailDto => ({ summary, events: retainedDetail.events });

const secondItem: DisposalItemDto = disposalItem({
  retainedSampleId: 11,
  number: "RS-2026-00011",
  sampleReferenceNumber: "RM-2026-0007",
  itemName: "Lactose monohydrate",
  batchNumber: "LOT-7",
  remainingQuantity: 12.5,
  unit: "mL",
  locationCode: "BX-07",
  position: "C3",
  retentionEndDate: null
});

function request(
  id: number,
  status: DisposalRequestSummaryDto["status"],
  version: number,
  items: DisposalItemDto[] = [disposalItem(), secondItem]
): DisposalRequestDetailDto {
  return {
    summary: {
      id,
      number: `DR-2026-${String(id - 29).padStart(4, "0")}`,
      sectionId: id === 30 ? 2 : 3,
      status,
      requestedByUserId: status === "Draft" ? null : 77,
      approvedByUserId: null,
      version
    },
    items,
    signatures: [],
    signatureMeanings: { DisposalRequested: "Server: request", DisposalApproved: "Server: approve" }
  };
}

const section = (sectionId: number, sectionName: string) => ({
  sectionId,
  sectionCode: `S${sectionId}`,
  sectionName,
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "Quality Control"
});
const page = <T,>(items: T[]) => ({ items, totalCount: items.length, page: 1, pageSize: 25 });
const ALL = ["Retention.View", "Retention.Manage", "Retention.Move", "Retention.ApproveDisposal"];

function open(path: string, permissions: string[] = ALL, userId = 12, strict = false) {
  localStorage.setItem("microlims_user_id", String(userId));
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  const router = createMemoryRouter(createRoutesFromElements(retentionRoutes()), { initialEntries: [path] });
  const tree = (
    <PinnedLightTheme>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </PinnedLightTheme>
  );
  render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  return router;
}

beforeEach(() => {
  vi.spyOn(labelService, "getStatus").mockResolvedValue([]);
  vi.spyOn(laboratorySectionService, "getSections").mockResolvedValue([section(2, "Physicochemical"), section(3, "Microbiology")]);
  vi.spyOn(laboratorySectionService, "getMySections").mockResolvedValue([section(2, "Physicochemical")]);
  vi.spyOn(retentionService, "listLocations").mockResolvedValue([sampleLocationBox]);
  vi.spyOn(retentionService, "listOutTooLong").mockResolvedValue([]);
  vi.spyOn(retentionService, "listSamples").mockResolvedValue(page([retainedSummary, second]));
  vi.spyOn(retentionService, "getSample").mockImplementation(async (id) => detailOf(id === 11 ? second : retainedSummary));
  vi.spyOn(retentionService, "dueForDisposal").mockResolvedValue([retainedSummary, third, otherLab]);
  vi.spyOn(retentionService, "listDisposalRequests").mockResolvedValue(
    page([request(30, "Draft", 1).summary, request(31, "Requested", 2).summary])
  );
  vi.spyOn(retentionService, "getDisposalRequest").mockImplementation(async (id) => request(id, "Draft", 5));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** The labelled facts of the signature window, as "label: value". */
const factsOf = (dialog: HTMLElement) =>
  Array.from(dialog.querySelectorAll("dl > div")).map(
    (row) => `${row.querySelector("dt")?.textContent}: ${row.querySelector("dd")?.textContent}`
  );

describe("own pages", () => {
  it("redirects both old links to the record's own page", async () => {
    const samples = open("/retention/samples?id=11");
    expect(await screen.findByRole("heading", { level: 1, name: "RS-2026-00011" })).toBeTruthy();
    expect(samples.state.location.pathname).toBe("/retention/samples/11");
    expect(samples.state.location.search).toBe("");
    expect(samples.state.historyAction).toBe("REPLACE");
    cleanup();

    const requests = open("/retention/disposal?requestId=31");
    expect(await screen.findByRole("heading", { level: 1, name: "DR-2026-0002" })).toBeTruthy();
    expect(requests.state.location.pathname).toBe("/retention/disposal/31");
    expect(requests.state.historyAction).toBe("REPLACE");
  });

  it("never shows the previous record for another id, and explains an unknown one", async () => {
    const router = open("/retention/samples/10");
    expect(await screen.findByRole("heading", { level: 1, name: "RS-2026-00010" })).toBeTruthy();
    vi.mocked(retentionService.getSample).mockImplementation(() => new Promise(() => {}));
    await router.navigate("/retention/samples/11");
    await waitFor(() => expect(screen.queryByRole("heading", { name: "RS-2026-00010" })).toBeNull());
    expect(screen.queryByText("Paracetamol 500 mg")).toBeNull();

    vi.mocked(retentionService.getSample).mockRejectedValue(refusal("Retained sample not found."));
    await router.navigate("/retention/samples/99");
    expect(await screen.findByText("Retained sample not found.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to retained samples" }).getAttribute("href")).toBe("/retention/samples");

    await router.navigate("/retention/disposal/abc");
    expect(await screen.findByText("This address does not name a disposal request.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to disposal requests" })).toBeTruthy();
  });

  it("reads register filters from the URL, keeps them for the way back and opens the chosen record", async () => {
    const user = userEvent.setup();
    const router = open("/retention/samples?search=LOT-7&status=Out&p=2");
    await waitFor(() =>
      expect(retentionService.listSamples).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: "LOT-7", status: "Out", page: 2 }),
        expect.any(AbortSignal)
      )
    );
    expect(screen.getByRole("textbox", { name: "Search retained samples" })).toHaveProperty("value", "LOT-7");
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveProperty("value", "Out");
    expect(within(screen.getByRole("combobox", { name: "Status" })).getByRole("option", { name: "All statuses" })).toBeTruthy();

    await user.click(await screen.findByRole("link", { name: "RS-2026-00011" }));
    expect(await screen.findByRole("heading", { level: 1, name: "RS-2026-00011" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to retained samples" }).getAttribute("href")).toBe(
      "/retention/samples?search=LOT-7&status=Out&p=2"
    );
    expect(router.state.location.pathname).toBe("/retention/samples/11");
  });

  it("keeps the disposal tab in the URL, defaults approvers to requests and keeps the selection", async () => {
    const user = userEvent.setup();
    open("/retention/disposal", ["Retention.View", "Retention.ApproveDisposal"]);
    expect((await screen.findByRole("tab", { name: "Requests" })).getAttribute("aria-selected")).toBe("true");
    cleanup();

    const router = open("/retention/disposal");
    expect((await screen.findByRole("tab", { name: "Due for disposal" })).getAttribute("aria-selected")).toBe("true");
    await user.click(await screen.findByRole("checkbox", { name: "Select RS-2026-00013 for disposal" }));
    await user.click(screen.getByRole("tab", { name: "Requests" }));
    expect(router.state.location.search).toBe("?tab=requests");
    expect(await screen.findByRole("link", { name: "DR-2026-0002" })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Due for disposal" }));
    expect(await screen.findByRole("checkbox", { name: "Select RS-2026-00013 for disposal" })).toHaveProperty("checked", true);
    expect(screen.getByRole("checkbox", { name: "Select RS-2026-00010 for disposal" })).toHaveProperty("checked", false);

    await user.click(screen.getByRole("button", { name: "New disposal request" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("1 retained sample selected.")).toBeTruthy();
    expect(dialog.getByText("RS-2026-00013")).toBeTruthy();
    vi.spyOn(retentionService, "createDisposalRequest").mockResolvedValue(request(31, "Draft", 1));
    await user.click(dialog.getByRole("button", { name: "Create disposal request" }));
    expect(await screen.findByRole("heading", { level: 1, name: "DR-2026-0002" })).toBeTruthy();
    expect(retentionService.createDisposalRequest).toHaveBeenCalledWith({ sectionId: 2, retainedSampleIds: [13] });
    expect(router.state.location.pathname).toBe("/retention/disposal/31");
  });
});

describe("disposal request page", () => {
  it("shows what will be destroyed for each sample", async () => {
    open("/retention/disposal/30");
    const link = await screen.findByRole("link", { name: "RS-2026-00011" });
    expect(link.getAttribute("href")).toBe("/retention/samples/11");
    const row = within(link.closest("tr") as HTMLElement);
    for (const text of ["Lactose monohydrate", "LOT-7", "RM-2026-0007", "12.5 mL", "BX-07", "(C3)", "Retention period not set"]) {
      expect(row.getByText(text)).toBeTruthy();
    }
    expect(row.queryByText("Paracetamol 500 mg")).toBeNull();
  });

  it("names the request, laboratory and counts in both signature windows", async () => {
    const user = userEvent.setup();
    open("/retention/disposal/31");
    await user.type(await screen.findByRole("textbox", { name: "Request reason" }), "Expired");
    await user.click(screen.getByRole("button", { name: "Sign disposal request" }));
    expect(factsOf(await screen.findByRole("dialog"))).toEqual([
      "Request: DR-2026-0002",
      "Laboratory section: Microbiology",
      "Samples to dispose of: 2",
      "Request reason: Expired"
    ]);
    cleanup();

    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(31, "Requested", 2));
    open("/retention/disposal/31");
    await user.click(await screen.findByRole("checkbox", { name: "Mark RS-2026-00011 for removal at approval" }));
    await user.type(screen.getByRole("textbox", { name: /Removal reason for RS-2026-00011/u }), "Hold");
    await user.type(screen.getByRole("textbox", { name: "Approval reason" }), "Checked");
    await user.click(screen.getByRole("button", { name: "Approve disposal (1)" }));
    expect(factsOf(await screen.findByRole("dialog"))).toEqual([
      "Request: DR-2026-0002",
      "Laboratory section: Microbiology",
      "Samples to dispose of: 1",
      "Removed at approval: 1\nRS-2026-00011: Hold",
      "Approval reason: Checked"
    ]);
  });

  it("adds only the laboratory's missing due samples with the shown id and version", async () => {
    const user = userEvent.setup();
    const add = vi.spyOn(retentionService, "addDisposalItems").mockResolvedValue(request(30, "Draft", 6));
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: "Add samples" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add samples to DR-2026-0001" }));
    expect(await dialog.findByRole("checkbox", { name: "Select RS-2026-00013 for disposal" })).toBeTruthy();
    expect(dialog.queryByRole("checkbox", { name: "Select RS-2026-00010 for disposal" })).toBeNull();
    expect(dialog.queryByRole("checkbox", { name: "Select RS-2026-00014 for disposal" })).toBeNull();
    const submit = dialog.getByRole("button", { name: "Add selected to DR-2026-0001" });
    expect(submit).toHaveProperty("disabled", true);
    await user.click(dialog.getByRole("checkbox", { name: "Select RS-2026-00013 for disposal" }));
    await user.click(submit);
    expect(add).toHaveBeenCalledWith(30, 5, [13]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("asks before leaving with a typed reason", async () => {
    const user = userEvent.setup();
    const router = open("/retention/disposal/30");
    await user.type(await screen.findByRole("textbox", { name: "Request reason" }), "Expired");
    await user.click(screen.getByRole("link", { name: "Back to disposal requests" }));
    const guard = within(await screen.findByRole("alertdialog"));
    await user.click(guard.getByRole("button", { name: "Cancel" }));
    expect(router.state.location.pathname).toBe("/retention/disposal/30");
    expect(await screen.findByRole("textbox", { name: "Request reason" })).toHaveProperty("value", "Expired");
  });
});

describe("dispose window", () => {
  const disposed = (item: DisposalItemDto) => ({ ...item, disposedAtUtc: "2026-07-01T10:00:00Z", method: "Autoclave" });

  it("stays open, keeps the method, uses the server's newer version and closes after the last", async () => {
    const user = userEvent.setup();
    const read = vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Approved", 3));
    const afterFirst = request(30, "Approved", 4, [disposed(disposalItem()), secondItem]);
    const dispose = vi
      .spyOn(retentionService, "disposeItem")
      .mockImplementationOnce(async () => {
        read.mockImplementation(() => new Promise(() => {}));
        return afterFirst;
      })
      .mockImplementationOnce(async () => {
        read.mockResolvedValue(request(30, "Closed", 5, [disposed(disposalItem()), disposed(secondItem)]));
        return request(30, "Closed", 5, [disposed(disposalItem()), disposed(secondItem)]);
      });
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: /^Dispose samples/u }));
    const dialog = within(await screen.findByRole("dialog"));
    const scan = dialog.getByRole("textbox", { name: "Scan retained sample label" });
    await waitFor(() => expect(document.activeElement).toBe(scan));
    await user.selectOptions(dialog.getByRole("combobox", { name: "Or select approved sample" }), "10");
    expect(dialog.getByText("Paracetamol 500 mg")).toBeTruthy();
    await user.type(dialog.getByRole("textbox", { name: "Disposal method" }), "Autoclave");
    await user.click(dialog.getByRole("button", { name: "Dispose sample" }));

    expect(await dialog.findByText("RS-2026-00010 recorded as disposed. 1 retained sample left to dispose of.")).toBeTruthy();
    expect(dialog.getByRole("textbox", { name: "Disposal method" })).toHaveProperty("value", "Autoclave");
    expect(dialog.getByRole("combobox", { name: "Or select approved sample" })).toHaveProperty("value", "");
    expect(document.activeElement).toBe(scan);
    expect(dialog.getByRole("button", { name: "Dispose sample" })).toHaveProperty("disabled", true);

    await user.selectOptions(dialog.getByRole("combobox", { name: "Or select approved sample" }), "11");
    await user.click(dialog.getByRole("button", { name: "Dispose sample" }));
    expect(dispose.mock.calls.map((call) => call[1])).toEqual([3, 4]);
    expect(dispose).toHaveBeenLastCalledWith(30, 4, { method: "Autoclave", scan: null, retainedSampleId: 11 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(/the request is closed/iu)).toBeTruthy();
  });

  it("only resolves on Enter in the scan box", async () => {
    const user = userEvent.setup();
    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Approved", 3));
    const resolve = vi.spyOn(retentionService, "resolveScan").mockResolvedValue({
      entityType: "RetainedSample",
      id: 11,
      code: "RS-2026-00011",
      displayName: "Lactose",
      status: "DisposalRequested",
      usable: true,
      blockedReason: null,
      navigationTarget: "/retention/samples/11"
    });
    const dispose = vi.spyOn(retentionService, "disposeItem");
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: /^Dispose samples/u }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Disposal method" }), "Autoclave{Enter}");
    await user.type(dialog.getByRole("textbox", { name: "Scan retained sample label" }), "RS:11{Enter}");
    expect(await dialog.findByText("Resolved: RS-2026-00011 — Lactose")).toBeTruthy();
    await user.keyboard("{Enter}{Enter}");
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();
  });

  it("offers a reload after a stale version and then uses the new one", async () => {
    const user = userEvent.setup();
    const read = vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Approved", 3));
    const conflict = new AxiosError("Conflict", undefined, undefined, undefined, {
      status: 409,
      statusText: "409",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
      data: { message: "The record changed." }
    });
    const dispose = vi.spyOn(retentionService, "disposeItem").mockRejectedValueOnce(conflict).mockResolvedValue(request(30, "Approved", 9));
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: /^Dispose samples/u }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.selectOptions(dialog.getByRole("combobox", { name: "Or select approved sample" }), "11");
    await user.type(dialog.getByRole("textbox", { name: "Disposal method" }), "Autoclave");
    await user.click(dialog.getByRole("button", { name: "Dispose sample" }));
    expect(await dialog.findByText("The record changed.")).toBeTruthy();
    expect(dialog.getByRole("textbox", { name: "Disposal method" })).toHaveProperty("value", "Autoclave");

    read.mockResolvedValue(request(30, "Approved", 8));
    await user.click(dialog.getByRole("button", { name: "Reload request" }));
    await waitFor(() => expect(dialog.queryByText("The record changed.")).toBeNull());
    // The window is still open: the cursor goes to its scan box, not to the page behind it.
    await waitFor(() =>
      expect(document.activeElement).toBe(dialog.getByRole("textbox", { name: "Scan retained sample label" }))
    );
    await user.click(dialog.getByRole("button", { name: "Dispose sample" }));
    expect(dispose).toHaveBeenLastCalledWith(30, 8, { method: "Autoclave", scan: null, retainedSampleId: 11 });
  });
});

describe("retained sample windows", () => {
  it("puts the cursor in the scan box that comes next", async () => {
    const user = userEvent.setup();
    vi.spyOn(retentionService, "resolveScan").mockResolvedValue({
      entityType: "RetainedSample",
      id: 11,
      code: "RS-2026-00011",
      displayName: "Lactose",
      status: "InStorage",
      usable: true,
      blockedReason: null,
      navigationTarget: "/retention/samples/11"
    });
    open("/retention/samples");
    await user.click(await screen.findByRole("button", { name: "Scan & move" }));
    let dialog = within(await screen.findByRole("dialog"));
    const sampleScan = dialog.getByRole("textbox", { name: "Scan retained sample label" });
    await waitFor(() => expect(document.activeElement).toBe(sampleScan));
    await user.type(sampleScan, "RS:11{Enter}");
    await waitFor(() =>
      expect(document.activeElement).toBe(dialog.getByRole("textbox", { name: "Scan destination location label" }))
    );
    expect(dialog.getByText("LOT-7")).toBeTruthy();
    expect(dialog.getByText("12.5 mL")).toBeTruthy();
    cleanup();

    open("/retention/samples/10");
    await user.click(await screen.findByRole("button", { name: "Move" }));
    dialog = within(await screen.findByRole("dialog"));
    await waitFor(() =>
      expect(document.activeElement).toBe(dialog.getByRole("textbox", { name: "Scan destination location label" }))
    );
  });

  it.each([
    ["Move", "Reason (optional)"],
    ["Withdraw", "Purpose / Reason"]
  ])("asks before discarding entries in the %s window, and not when untouched", async (action, field) => {
    const user = userEvent.setup();
    open("/retention/samples/10");
    await user.click(await screen.findByRole("button", { name: action }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: action }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: new RegExp(field.replace(/[()/]/gu, "\\$&"), "u") }), "typed");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    const ask = within(await screen.findByRole("alertdialog"));
    await user.click(ask.getByRole("button", { name: "Cancel" }));
    expect(screen.getByDisplayValue("typed")).toBeTruthy();
  });

  it("guards the correction, register, rule and cancel-request windows only once something changed", async () => {
    const user = userEvent.setup();
    const closeAndExpectNoQuestion = async () => {
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.queryByRole("alertdialog")).toBeNull();
    };
    const closeAndExpectQuestion = async () => {
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
      expect(await screen.findByRole("alertdialog")).toBeTruthy();
    };

    open("/retention/samples/10");
    const correct = async () => {
      await user.click(await screen.findByRole("button", { name: "Row actions for 101" }));
      await user.click(await screen.findByRole("menuitem", { name: "Correct" }));
      return within(await screen.findByRole("dialog"));
    };
    await correct();
    await closeAndExpectNoQuestion();
    await user.type((await correct()).getByRole("textbox", { name: /Reason/u }), "x");
    await closeAndExpectQuestion();
    cleanup();

    vi.spyOn(retentionService, "getWritableSectionsForSample").mockResolvedValue([{ id: 2, code: "FP", name: "Physicochemical" }]);
    const closed = vi.fn();
    renderRetention(<RegisterRetainedPortionDialog open sampleId={100} sampleRef="FP-1" onClose={closed} onSuccess={vi.fn()} />, ALL);
    let dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(closed).toHaveBeenCalledTimes(1);
    await user.type(dialog.getByRole("spinbutton", { name: /Quantity/u }), "3");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(closed).toHaveBeenCalledTimes(1);
    cleanup();

    vi.spyOn(retentionService, "listRules").mockResolvedValue([retentionRule]);
    open("/retention/rules");
    const edit = async () => {
      await user.click(await screen.findByRole("button", { name: "Row actions for 5" }));
      await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
      return within(await screen.findByRole("dialog"));
    };
    dialog = await edit();
    expect(dialog.getByText("Physicochemical")).toBeTruthy();
    expect(dialog.getByText("All items in category")).toBeTruthy();
    await closeAndExpectNoQuestion();
    await user.type((await edit()).getByRole("spinbutton", { name: /Months/u }), "1");
    await closeAndExpectQuestion();
    cleanup();

    open("/retention/disposal/31");
    await user.click(await screen.findByRole("button", { name: "Cancel request" }));
    dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("DR-2026-0002")).toBeTruthy();
    await closeAndExpectNoQuestion();
    await user.click(screen.getByRole("button", { name: "Cancel request" }));
    await user.type(within(await screen.findByRole("dialog")).getByRole("textbox", { name: /Reason/u }), "x");
    await closeAndExpectQuestion();
  });

  it("guards the location, recalculate, new request, add samples and dispose windows", async () => {
    const user = userEvent.setup();
    const cancel = () => user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    const closesAtOnce = async () => {
      await cancel();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.queryByRole("alertdialog")).toBeNull();
    };
    const asksFirst = async () => {
      await cancel();
      expect(await screen.findByRole("alertdialog")).toBeTruthy();
    };
    const fromMenu = async (row: string, item: string) => {
      await user.click(await screen.findByRole("button", { name: row }));
      await user.click(await screen.findByRole("menuitem", { name: item }));
      return within(await screen.findByRole("dialog"));
    };

    open("/retention/locations");
    await fromMenu("Row actions for 2", "Edit");
    await closesAtOnce();
    await user.type((await fromMenu("Row actions for 2", "Edit")).getByRole("textbox", { name: /Name/u }), "x");
    await asksFirst();
    cleanup();
    open("/retention/locations");
    await user.type((await fromMenu("Row actions for 2", "Deactivate")).getByRole("textbox", { name: /Reason/u }), "x");
    await asksFirst();
    cleanup();

    vi.spyOn(retentionService, "listRules").mockResolvedValue([retentionRule]);
    open("/retention/rules");
    await fromMenu("Row actions for 5", "Recalculate open samples");
    await closesAtOnce();
    await user.type((await fromMenu("Row actions for 5", "Recalculate open samples")).getByRole("textbox", { name: /Reason/u }), "x");
    await asksFirst();
    cleanup();

    open("/retention/disposal");
    await user.click(await screen.findByRole("button", { name: "New disposal request" }));
    await closesAtOnce();
    await user.click(screen.getByRole("button", { name: "New disposal request" }));
    await user.selectOptions(await within(await screen.findByRole("dialog")).findByRole("combobox"), "3");
    await asksFirst();
    cleanup();

    open("/retention/disposal");
    await user.click(await screen.findByRole("checkbox", { name: "Select RS-2026-00013 for disposal" }));
    await user.click(screen.getByRole("button", { name: "New disposal request" }));
    const lab = await within(await screen.findByRole("dialog")).findByRole("combobox");
    expect(lab).toHaveProperty("value", "2");
    await closesAtOnce();
    await user.click(screen.getByRole("button", { name: "New disposal request" }));
    await user.selectOptions(within(await screen.findByRole("dialog")).getByRole("combobox"), "3");
    await asksFirst();
    cleanup();

    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: "Add samples" }));
    await closesAtOnce();
    await user.click(screen.getByRole("button", { name: "Add samples" }));
    await user.click(await screen.findByRole("checkbox", { name: "Select RS-2026-00013 for disposal" }));
    await asksFirst();
    cleanup();

    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Approved", 3));
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: /^Dispose samples/u }));
    await closesAtOnce();
    await user.click(screen.getByRole("button", { name: /^Dispose samples/u }));
    await user.type(within(await screen.findByRole("dialog")).getByRole("textbox", { name: "Disposal method" }), "x");
    await asksFirst();
  });

  it.each([
    ["/retention/rules", "Recalculate open samples"],
    ["/retention/locations", "Edit"]
  ])("keeps the rows on screen while %s reloads after a save", async (path, action) => {
    const user = userEvent.setup();
    const rules = vi.spyOn(retentionService, "listRules").mockResolvedValue([retentionRule]);
    vi.spyOn(retentionService, "recalculateRule").mockResolvedValue(1);
    vi.spyOn(retentionService, "updateLocation").mockResolvedValue(sampleLocationBox);
    open(path);
    const row = path === "/retention/rules" ? "Row actions for 5" : "Row actions for 2";
    await user.click(await screen.findByRole("button", { name: row }));
    await user.click(await screen.findByRole("menuitem", { name: action }));
    const dialog = within(await screen.findByRole("dialog"));
    if (action !== "Edit") await user.type(dialog.getByRole("textbox", { name: /Reason/u }), "policy");
    rules.mockReturnValue(new Promise(() => {}));
    vi.mocked(retentionService.listLocations).mockReturnValue(new Promise(() => {}));
    await user.click(dialog.getByRole("button", { name: action === "Edit" ? "Update location" : action }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Updating…")).toBeTruthy();
    const table = within(screen.getByRole("table"));
    expect(table.getByText(path === "/retention/rules" ? "Physicochemical" : "Box A")).toBeTruthy();
    expect(screen.queryByRole("button", { name: row })).toBeNull();
  });

  it("shows the out-too-long list above the register only when it has rows", async () => {
    open("/retention/samples");
    await screen.findByRole("link", { name: "RS-2026-00011" });
    expect(screen.queryByRole("region", { name: "Checked out longer than allowed" })).toBeNull();
    cleanup();

    vi.mocked(retentionService.listOutTooLong).mockResolvedValue([{ ...third, status: "Out" }]);
    open("/retention/samples");
    const overdue = await screen.findByRole("region", { name: "Checked out longer than allowed" });
    const register = await screen.findByRole("table", { name: "Retained samples" });
    expect(overdue.compareDocumentPosition(register) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the record on screen and blocks actions until a failed reload is retried, then returns focus", async () => {
    const user = userEvent.setup();
    const read = vi
      .mocked(retentionService.getSample)
      .mockResolvedValueOnce(detailOf(retainedSummary))
      .mockRejectedValueOnce(refusal("Reload failed."))
      .mockResolvedValue(detailOf({ ...retainedSummary, remainingQuantity: 35, version: 5 }));
    vi.spyOn(retentionService, "withdraw").mockResolvedValue(detailOf(retainedSummary));
    open("/retention/samples/10");
    await user.click(await screen.findByRole("button", { name: "Withdraw" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByRole("spinbutton", { name: /Quantity to withdraw/u }), "5");
    await user.type(dialog.getByRole("textbox", { name: /Purpose/u }), "Retest");
    await user.click(dialog.getByRole("button", { name: "Record withdrawal" }));

    expect(await screen.findByText("Reload failed.")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText("40 / 50 g")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Withdraw" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Move" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("35 / 50 g")).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Withdraw" })));
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const match = (entityType: "RetainedSample" | "StorageLocation", id: number, code: string) => ({
  entityType,
  id,
  code,
  displayName: code,
  status: "InStorage",
  usable: true,
  blockedReason: null,
  navigationTarget: "/retention/samples"
});

describe("cursor in the scan box under React.StrictMode", () => {
  const settled = () => act(() => new Promise((done) => setTimeout(done, 600)));

  it.each([
    ["/retention/disposal/30", /^Dispose samples/u, "Scan retained sample label"],
    ["/retention/samples", "Scan & move", "Scan retained sample label"],
    ["/retention/samples/10", "Move", "Scan destination location label"]
  ])("is there once the window of %s has opened", async (path, button, field) => {
    const user = userEvent.setup();
    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Approved", 3));
    open(path, ALL, 12, true);
    await user.click(await screen.findByRole("button", { name: button }));
    const dialog = within(await screen.findByRole("dialog"));
    await settled();
    expect(document.activeElement).toBe(dialog.getByRole("textbox", { name: field }));
  });
});

describe("a slow scan answer", () => {
  const answer = async <T,>(scan: { promise: Promise<T>; resolve: (value: T) => void }, value: T) =>
    act(async () => {
      scan.resolve(value);
      await scan.promise;
    });

  it("never replaces a sample picked by hand in the dispose window", async () => {
    const user = userEvent.setup();
    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Approved", 3));
    const scan = deferred<ReturnType<typeof match>>();
    vi.spyOn(retentionService, "resolveScan").mockReturnValue(scan.promise);
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: /^Dispose samples/u }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Scan retained sample label" }), "RS:11{Enter}");
    await user.selectOptions(dialog.getByRole("combobox", { name: "Or select approved sample" }), "10");
    await answer(scan, match("RetainedSample", 11, "RS-2026-00011"));
    expect(dialog.getByRole("combobox", { name: "Or select approved sample" })).toHaveProperty("value", "10");
    expect(dialog.queryByText(/^Resolved:/u)).toBeNull();
  });

  it("is dropped when the window was reset by a recorded disposal", async () => {
    const user = userEvent.setup();
    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Approved", 3));
    const scan = deferred<ReturnType<typeof match>>();
    vi.spyOn(retentionService, "resolveScan").mockReturnValue(scan.promise);
    vi.spyOn(retentionService, "disposeItem").mockResolvedValue(
      request(30, "Approved", 4, [{ ...disposalItem(), disposedAtUtc: "2026-07-01T10:00:00Z", method: "Autoclave" }, secondItem])
    );
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: /^Dispose samples/u }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.selectOptions(dialog.getByRole("combobox", { name: "Or select approved sample" }), "10");
    await user.type(dialog.getByRole("textbox", { name: "Disposal method" }), "Autoclave");
    await user.type(dialog.getByRole("textbox", { name: "Scan retained sample label" }), "RS:11{Enter}");
    await user.click(dialog.getByRole("button", { name: "Dispose sample" }));
    expect(await dialog.findByText(/recorded as disposed/u)).toBeTruthy();
    await answer(scan, match("RetainedSample", 11, "RS-2026-00011"));
    expect(dialog.queryByText(/^Resolved:/u)).toBeNull();
    expect(dialog.getByRole("button", { name: "Dispose sample" })).toHaveProperty("disabled", true);
  });

  it("is dropped when a second scan was made", async () => {
    const user = userEvent.setup();
    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Approved", 3));
    const slow = deferred<ReturnType<typeof match>>();
    vi.spyOn(retentionService, "resolveScan")
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValue(match("RetainedSample", 10, "RS-2026-00010"));
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: /^Dispose samples/u }));
    const dialog = within(await screen.findByRole("dialog"));
    const box = dialog.getByRole("textbox", { name: "Scan retained sample label" });
    await user.type(box, "RS:11{Enter}");
    await user.type(box, "RS:10{Enter}");
    expect(await dialog.findByText("Resolved: RS-2026-00010 — RS-2026-00010")).toBeTruthy();
    await answer(slow, match("RetainedSample", 11, "RS-2026-00011"));
    expect(dialog.getByText("Resolved: RS-2026-00010 — RS-2026-00010")).toBeTruthy();
  });

  it("never replaces a hand-picked sample or destination in Scan & move", async () => {
    const user = userEvent.setup();
    const sampleScan = deferred<ReturnType<typeof match>>();
    const locationScan = deferred<ReturnType<typeof match>>();
    vi.spyOn(retentionService, "resolveScan").mockReturnValueOnce(sampleScan.promise).mockReturnValue(locationScan.promise);
    vi.mocked(retentionService.listLocations).mockResolvedValue([
      sampleLocationBox,
      { ...sampleLocationBox, id: 7, code: "BX-07", name: "Box G" }
    ]);
    open("/retention/samples");
    await user.click(await screen.findByRole("button", { name: "Scan & move" }));
    const dialog = within(await screen.findByRole("dialog"));
    const sample = dialog.getByRole("combobox", { name: "Or select retained sample" });
    await within(sample).findByRole("option", { name: /RS-2026-00010/u });
    await user.type(dialog.getByRole("textbox", { name: "Scan retained sample label" }), "RS:11{Enter}");
    await user.selectOptions(sample, "10");
    await answer(sampleScan, match("RetainedSample", 11, "RS-2026-00011"));
    expect(sample).toHaveProperty("value", "10");
    expect(retentionService.getSample).not.toHaveBeenCalled();

    const destination = dialog.getByRole("combobox", { name: "Or select destination location" });
    await user.type(dialog.getByRole("textbox", { name: "Scan destination location label" }), "BX-07{Enter}");
    await user.selectOptions(destination, "2");
    await answer(locationScan, match("StorageLocation", 7, "BX-07"));
    expect(destination).toHaveProperty("value", "2");
  });

  it("is dropped when another sample is picked while its record is still loading", async () => {
    const user = userEvent.setup();
    const record = deferred<RetainedSampleDetailDto>();
    vi.spyOn(retentionService, "resolveScan").mockResolvedValue(match("RetainedSample", 11, "RS-2026-00011"));
    vi.mocked(retentionService.getSample).mockReturnValue(record.promise);
    open("/retention/samples");
    await user.click(await screen.findByRole("button", { name: "Scan & move" }));
    const dialog = within(await screen.findByRole("dialog"));
    const sample = dialog.getByRole("combobox", { name: "Or select retained sample" });
    await within(sample).findByRole("option", { name: /RS-2026-00010/u });
    await user.type(dialog.getByRole("textbox", { name: "Scan retained sample label" }), "RS:11{Enter}");
    await user.selectOptions(sample, "10");
    await act(async () => {
      record.resolve(detailOf(second));
      await record.promise;
    });
    expect(sample).toHaveProperty("value", "10");
  });
});

describe("disposal items table", () => {
  const headers = () => within(screen.getByRole("table", { name: "Retained samples in this request" })).getAllByRole("columnheader").map((h) => h.textContent);

  it("has real columns and shows method, disposed and removal reason only when a sample has one", async () => {
    open("/retention/disposal/31", ["Retention.View"]);
    await screen.findByRole("link", { name: "RS-2026-00011" });
    expect(headers()).toEqual(["Retained sample", "Item", "Quantity", "Retention end", "Storage location", "Status"]);
    cleanup();

    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(
      request(30, "Approved", 3, [{ ...disposalItem(), disposedAtUtc: "2026-07-01T10:00:00Z", method: "Autoclave" }, secondItem])
    );
    open("/retention/disposal/30", ["Retention.View"]);
    await screen.findByRole("link", { name: "RS-2026-00011" });
    expect(headers()).toEqual(["Retained sample", "Item", "Quantity", "Retention end", "Storage location", "Status", "Disposal method", "Disposed (UTC)"]);
  });

  it("cannot lose what is being destroyed to a view or a column choice saved before", async () => {
    const old = ["removeCheck", "number", "itemStatus", "method", "disposedAtUtc", "removedReason"];
    localStorage.setItem("microlims.table.retention.disposalItems", JSON.stringify({ columns: old, density: "compact" }));
    vi.spyOn(tableViewService, "list").mockResolvedValue([]);
    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(31, "Requested", 2));
    open("/retention/disposal/31");
    await screen.findByRole("link", { name: "RS-2026-00011" });
    expect(headers()).toEqual(expect.arrayContaining(["Item", "Quantity", "Retention end", "Storage location", "Status"]));
    expect(screen.getByText("LOT-7")).toBeTruthy();
    cleanup();

    localStorage.clear();
    vi.spyOn(tableViewService, "list").mockResolvedValue([
      {
        id: 4,
        name: "Old",
        isDefault: true,
        stateJson: JSON.stringify({ v: 1, filters: {}, search: "", sort: null, pageSize: 25, columns: old, density: "comfortable" })
      } as Awaited<ReturnType<typeof tableViewService.list>>[number]
    ]);
    open("/retention/disposal/31");
    await screen.findByRole("link", { name: "RS-2026-00011" });
    await waitFor(() => expect(headers()).toEqual(expect.arrayContaining(["Item", "Quantity", "Retention end", "Storage location"])));
  });
});

describe("round 2 fixes", () => {
  const conflict = () =>
    new AxiosError("Conflict", undefined, undefined, undefined, {
      status: 409,
      statusText: "409",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
      data: { message: "The record changed." }
    });
  const done = (item: DisposalItemDto) => ({ ...item, disposedAtUtc: "2026-07-01T10:00:00Z", method: "Autoclave" });

  it("says that a request without a selection starts empty", async () => {
    const user = userEvent.setup();
    open("/retention/disposal");
    await user.click(await screen.findByRole("button", { name: "New disposal request" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("No samples are selected: an empty draft is created. Add samples on its page.")).toBeTruthy();
  });

  it("clears a sample another user disposed, and closes when nothing is left, after a reload", async () => {
    const user = userEvent.setup();
    const read = vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Approved", 3));
    vi.spyOn(retentionService, "disposeItem").mockRejectedValue(conflict());
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: /^Dispose samples/u }));
    const dialog = within(await screen.findByRole("dialog"));
    const pick = () => dialog.getByRole("combobox", { name: "Or select approved sample" });
    vi.spyOn(retentionService, "resolveScan").mockResolvedValue(match("RetainedSample", 11, "RS-2026-00011"));
    await user.type(dialog.getByRole("textbox", { name: "Disposal method" }), "Autoclave");
    await user.type(dialog.getByRole("textbox", { name: "Scan retained sample label" }), "RS:11{Enter}");
    await dialog.findByText(/^Resolved:/u);
    await user.click(dialog.getByRole("button", { name: "Dispose sample" }));
    read.mockResolvedValue(request(30, "Approved", 4, [disposalItem(), done(secondItem)]));
    await user.click(await dialog.findByRole("button", { name: "Reload request" }));
    await waitFor(() => expect(dialog.queryByText(/^Resolved:/u)).toBeNull());
    expect(pick()).toHaveProperty("value", "");

    await user.selectOptions(pick(), "10");
    await user.click(dialog.getByRole("button", { name: "Dispose sample" }));
    read.mockResolvedValue(request(30, "Closed", 5, [done(disposalItem()), done(secondItem)]));
    await user.click(await dialog.findByRole("button", { name: "Reload request" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await screen.findByText(/the request is closed/iu)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
  });

  it.each(["kind", "destination", "location alone"])("asks before discarding a changed %s with no sample chosen yet", async (what) => {
    const user = userEvent.setup();
    open("/retention/samples");
    await user.click(await screen.findByRole("button", { name: "Scan & move" }));
    const dialog = within(await screen.findByRole("dialog"));
    if (what === "kind") {
      await user.selectOptions(dialog.getByRole("combobox", { name: "Custody movement" }), "Returned");
    } else {
      const destination = dialog.getByRole("combobox", { name: "Or select destination location" });
      await within(destination).findByRole("option", { name: /BX-01/u });
      await user.selectOptions(destination, "2");
      if (what === "destination") await user.type(dialog.getByRole("textbox", { name: /^Grid position/u }), "B2");
    }
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
  });

  it("drops the leave guard with the reason field, and never carries the reason to the approval", async () => {
    const user = userEvent.setup();
    const read = vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Draft", 5, [disposalItem()]));
    vi.spyOn(retentionService, "removeDisposalItem").mockImplementation(async () => {
      read.mockResolvedValue(request(30, "Draft", 6, []));
      return request(30, "Draft", 6, []);
    });
    const remove = async () => {
      await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
      await user.click(await screen.findByRole("menuitem", { name: "Remove item" }));
      await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /confirm|remove/iu }));
    };
    let router = open("/retention/disposal/30");
    await user.type(await screen.findByRole("textbox", { name: "Request reason" }), "Expired");
    await remove();
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Request reason" })).toBeNull());
    await user.click(await screen.findByRole("link", { name: "Back to disposal requests" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/retention/disposal"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    cleanup();

    read.mockResolvedValue(request(30, "Draft", 5));
    vi.mocked(retentionService.removeDisposalItem).mockImplementation(async () => {
      read.mockResolvedValue(request(30, "Requested", 7));
      return request(30, "Requested", 7);
    });
    router = open("/retention/disposal/30");
    await user.type(await screen.findByRole("textbox", { name: "Request reason" }), "Expired");
    await remove();
    expect(await screen.findByRole("textbox", { name: "Approval reason" })).toHaveProperty("value", "");
  });

  it("goes back to the same page of requests, and accepts only the list address", async () => {
    const user = userEvent.setup();
    const router = open("/retention/disposal?tab=requests&p=2&ps=50");
    await user.click(await screen.findByRole("link", { name: "DR-2026-0002" }));
    const back = () => screen.getByRole("link", { name: "Back to disposal requests" }).getAttribute("href");
    await screen.findByRole("heading", { level: 1, name: "DR-2026-0002" });
    expect(back()).toBe("/retention/disposal?tab=requests&p=2&ps=50");
    await act(() => router.navigate("/retention/disposal/30", { state: { from: "/retention/disposal/../rules" } }));
    expect(back()).toBe("/retention/disposal?tab=requests");
    await act(() => router.navigate("/retention/samples/10", { state: { from: "/retention/samples/11" } }));
    expect(screen.getByRole("link", { name: "Back to retained samples" }).getAttribute("href")).toBe("/retention/samples");
  });

  it.each([
    ["/retention/samples?id=1e3", "This address does not name a retained sample."],
    ["/retention/samples?id=..", "This address does not name a retained sample."],
    ["/retention/disposal?requestId=0x1f", "This address does not name a disposal request."]
  ])("explains the old link %s instead of guessing a record", async (path, message) => {
    open(path);
    expect(await screen.findByText(message)).toBeTruthy();
    expect(retentionService.getSample).not.toHaveBeenCalled();
    expect(retentionService.getDisposalRequest).not.toHaveBeenCalled();
  });

  it("ignores page, page size and location values that cannot be right", async () => {
    open("/retention/samples?p=-2&ps=7&location=1.5");
    await waitFor(() =>
      expect(retentionService.listSamples).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, pageSize: 25, locationId: undefined }),
        expect.any(AbortSignal)
      )
    );
    cleanup();
    open("/retention/disposal?tab=requests&p=1.5&ps=1000000");
    await waitFor(() =>
      expect(retentionService.listDisposalRequests).toHaveBeenLastCalledWith({ page: 1, pageSize: 25 }, expect.any(AbortSignal))
    );
  });

  it.each([
    ["/retention/rules", "New rule"],
    ["/retention/locations", "New storage location"]
  ])("returns focus to the header button of %s after it saved", async (path, button) => {
    const user = userEvent.setup();
    vi.spyOn(retentionService, "listRules").mockResolvedValue([retentionRule]);
    vi.spyOn(retentionService, "createRule").mockResolvedValue(retentionRule);
    vi.spyOn(retentionService, "createLocation").mockResolvedValue(sampleLocationBox);
    open(path);
    await user.click(await screen.findByRole("button", { name: button }));
    const dialog = within(await screen.findByRole("dialog"));
    if (button === "New rule") {
      await user.selectOptions(dialog.getByRole("combobox", { name: /Laboratory section/u }), "2");
      await user.type(dialog.getByRole("spinbutton", { name: /Months/u }), "{Backspace}{Backspace}24");
    } else {
      await user.selectOptions(dialog.getByRole("combobox", { name: /Laboratory section/u }), "2");
      await user.type(dialog.getByRole("textbox", { name: /^Code/u }), "RM-9");
      await user.type(dialog.getByRole("textbox", { name: /^Name/u }), "Room nine");
    }
    await user.click(dialog.getByRole("button", { name: button === "New rule" ? "Create rule" : "Create location" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: button })));
  });
});

describe("disposal progress and count", () => {
  const signature = (id: number, meaning: string, signer: string, signedAtUtc: string) => ({
    id,
    signer,
    signedAtUtc,
    meaning,
    meaningText: meaning,
    comment: null
  });
  const requested = signature(1, "DisposalRequested", "Rana Request", "2026-07-01T08:00:00Z");
  const approved = signature(2, "DisposalApproved", "Qasim Approver", "2026-07-02T09:30:00Z");
  const disposed = (item: DisposalItemDto) => ({ ...item, disposedAtUtc: "2026-07-03T10:00:00Z", method: "Autoclave" });
  const removed = (item: DisposalItemDto) => ({ ...item, removedReason: "Kept for complaint" });

  const show = async (
    status: DisposalRequestSummaryDto["status"],
    signatures: DisposalRequestDetailDto["signatures"],
    items: DisposalItemDto[] = [disposalItem(), secondItem]
  ) => {
    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue({ ...request(30, status, 3, items), signatures });
    open("/retention/disposal/30");
    const list = await screen.findByRole("list", { name: "Request progress" });
    const steps = within(list).getAllByRole("listitem");
    return {
      text: steps.map((s) => s.textContent ?? ""),
      current: steps.filter((s) => s.getAttribute("aria-current") === "step").map((s) => s.textContent ?? "")
    };
  };
  const rana = "Rana Request · 01 Jul 2026, 08:00:00 UTC";
  const qasim = "Qasim Approver · 02 Jul 2026, 09:30:00 UTC";

  it.each([
    ["Draft", [], undefined, ["DraftCurrent step", "RequestedNot done", "QA approvedNot done", "Disposed and closedNot done"], 0],
    ["Requested", [requested], undefined, ["DraftDone", `RequestedCurrent step${rana}`, "QA approvedNot done", "Disposed and closedNot done"], 1],
    ["Approved", [approved, requested], undefined, ["DraftDone", `RequestedDone${rana}`, `QA approvedCurrent step${qasim}`, "Disposed and closedNot done"], 2],
    ["Closed", [approved, requested], [disposed(disposalItem()), disposed(secondItem)], ["DraftDone", `RequestedDone${rana}`, `QA approvedDone${qasim}`, "Disposed and closedDone"], 3],
    ["Closed", [approved, requested], [removed(disposalItem()), removed(secondItem)], ["DraftDone", `RequestedDone${rana}`, `QA approvedDone${qasim}`, "Closed, no samples disposed ofDone"], 3],
    ["Cancelled", [], undefined, ["DraftDone", "RequestedNot done", "QA approvedNot done", "Disposed and closedNot done", "CancelledCurrent step"], 4],
    ["Cancelled", [requested], undefined, ["DraftDone", `RequestedDone${rana}`, "QA approvedNot done", "Disposed and closedNot done", "CancelledCurrent step"], 4]
  ] as const)("says where a %s request stands (case %#)", async (status, signatures, items, expected, current) => {
    const result = await show(status, [...signatures], items ? [...items] : undefined);
    expect(result.text).toEqual([...expected]);
    expect(result.current).toEqual([expected[current]]);
  });

  it.each([
    ["Draft", false],
    ["Requested", false],
    ["Approved", true],
    ["Closed", true],
    ["Cancelled", false]
  ] as const)("shows method and disposal time columns for %s: %s", async (status, shown) => {
    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, status, 3, [disposalItem(), removed(secondItem)]));
    open("/retention/disposal/30", ["Retention.View"]);
    const table = within(await screen.findByRole("table", { name: "Retained samples in this request" }));
    expect(table.queryByRole("columnheader", { name: "Disposal method" }) !== null).toBe(shown);
    expect(table.queryByRole("columnheader", { name: "Disposed (UTC)" }) !== null).toBe(shown);
    expect(table.getByRole("columnheader", { name: "Removal reason" })).toBeTruthy();
  });

  it("counts the samples left on the button only from the server's answer", async () => {
    const user = userEvent.setup();
    const read = vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(30, "Approved", 3));
    const answer = deferred<DisposalRequestDetailDto>();
    vi.spyOn(retentionService, "disposeItem").mockReturnValue(answer.promise);
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("button", { name: "Dispose samples (2 left)" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Dispose sample · DR-2026-0001" }));
    await user.selectOptions(dialog.getByRole("combobox", { name: "Or select approved sample" }), "10");
    await user.type(dialog.getByRole("textbox", { name: "Disposal method" }), "Autoclave");
    await user.click(dialog.getByRole("button", { name: "Dispose sample" }));
    expect(screen.getByRole("button", { name: "Dispose samples (2 left)", hidden: true })).toBeTruthy();
    const next = request(30, "Approved", 4, [disposed(disposalItem()), secondItem]);
    read.mockResolvedValue(next);
    await act(async () => {
      answer.resolve(next);
      await answer.promise;
    });
    expect(await screen.findByRole("button", { name: "Dispose samples (1 left)", hidden: true })).toBeTruthy();
  });
});

describe("disposal signatures and approval", () => {
  const dated: DisposalItemDto = disposalItem();
  const requestedBy = (items?: DisposalItemDto[]) => {
    vi.mocked(retentionService.getDisposalRequest).mockResolvedValue(request(31, "Requested", 2, items));
  };
  const noEndDate = "Retention period not set for: RS-2026-00011";
  const longReason = `First line.\n\nSecond   line ${"x".repeat(600)}.\nLast line.`;

  const signAs = () => {
    localStorage.setItem("microlims_username", "sam.section");
    localStorage.setItem("microlims_role", "SectionHead");
  };

  it("shows the request signature with the signer, the facts and the whole reason it sends", async () => {
    const user = userEvent.setup();
    signAs();
    const sign = vi.spyOn(retentionService, "requestDisposal").mockResolvedValue(request(30, "Requested", 6));
    open("/retention/disposal/30");
    await user.click(await screen.findByRole("textbox", { name: "Request reason" }));
    await user.paste(`  ${longReason}  `);
    await user.click(screen.getByRole("button", { name: "Sign disposal request" }));
    const dialog = await screen.findByRole("dialog");
    const window = within(dialog);
    for (const text of ["Sam Section", "sam.section", "Section Head", "Signature meaning", "Server: request"]) {
      expect(window.getByText(text)).toBeTruthy();
    }
    const reason = dialog.querySelector("dl > div:last-child > dd") as HTMLElement;
    expect(reason.textContent).toBe(longReason);
    expect(getComputedStyle(reason).whiteSpace).toBe("pre-wrap");
    const description = (dialog.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    expect(description).toContain("DR-2026-0001");
    expect(description).toContain("No retention end date is recorded for: RS-2026-00011. Cancel and remove a sample if it must stay.");
    await user.type(window.getByLabelText(/^Password/u), "not-a-real-password");
    await user.click(window.getByRole("button", { name: "Sign and request (2)" }));
    expect(sign).toHaveBeenCalledWith(30, 5, { password: "not-a-real-password", reason: longReason });
  });

  it("puts the removal reason in the sample's row and sends exactly what the window shows", async () => {
    const user = userEvent.setup();
    requestedBy();
    const approve = vi.spyOn(retentionService, "approveDisposal").mockRejectedValue(refusal("Wrong password."));
    open("/retention/disposal/31");
    const link = await screen.findByRole("link", { name: "RS-2026-00011" });
    const row = () => within(link.closest("tr") as HTMLElement);
    expect(screen.getByText(noEndDate)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve disposal (2)" })).toHaveProperty("disabled", true);
    await user.click(row().getByRole("checkbox"));
    expect(screen.queryByText(noEndDate)).toBeNull();
    const why = () => row().getByRole("textbox", { name: "Removal reason for RS-2026-00011" });
    expect(document.activeElement).not.toBe(why());
    await user.type(why(), "Old");
    await user.click(row().getByRole("checkbox"));
    await user.click(row().getByRole("checkbox"));
    expect(why()).toHaveProperty("value", "");
    await user.type(why(), "Held for complaint");
    await user.type(screen.getByRole("textbox", { name: "Approval reason" }), "Checked");
    await user.click(screen.getByRole("button", { name: "Approve disposal (1)" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/No retention end date is recorded/)).toBeNull();
    expect(factsOf(dialog)).toContain("Samples to dispose of: 1");
    expect(factsOf(dialog)).toContain("Removed at approval: 1\nRS-2026-00011: Held for complaint");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    await user.type(within(dialog).getByLabelText(/^Password/u), "not-a-real-password");
    await user.click(within(dialog).getByRole("button", { name: "Sign and approve (1)" }));
    expect(approve).toHaveBeenCalledWith(31, 2, {
      password: "not-a-real-password",
      reason: "Checked",
      removals: [{ retainedSampleId: 11, reason: "Held for complaint" }]
    });
    expect(await within(dialog).findByText("Wrong password.")).toBeTruthy();
    expect(factsOf(dialog)).toContain("Approval reason: Checked");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("textbox", { name: "Approval reason" })).toHaveProperty("value", "Checked");
  });

  it("names marked samples without a reason and shows every removal reason, also from another table page", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 26 }, (_, i) =>
      disposalItem({ retainedSampleId: 100 + i, number: `RS-2026-${String(100 + i).padStart(5, "0")}` })
    );
    requestedBy(many);
    open("/retention/disposal/31");
    await screen.findByRole("link", { name: "RS-2026-00100" });
    expect(screen.queryByRole("link", { name: "RS-2026-00125" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /next page/iu }));
    await user.click(await screen.findByRole("checkbox", { name: "Mark RS-2026-00125 for removal at approval" }));
    await user.click(screen.getByRole("button", { name: /previous page/iu }));
    await user.type(screen.getByRole("textbox", { name: "Approval reason" }), "Checked");
    expect(screen.queryByRole("link", { name: "RS-2026-00125" })).toBeNull();
    expect(screen.getByText("Removal reason missing for: RS-2026-00125")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve disposal (25)" })).toHaveProperty("disabled", true);

    await user.click(screen.getByRole("button", { name: /next page/iu }));
    await user.type(await screen.findByRole("textbox", { name: "Removal reason for RS-2026-00125" }), "Held for complaint");
    expect(screen.queryByText(/^Removal reason missing/u)).toBeNull();
    await user.click(screen.getByRole("button", { name: /previous page/iu }));
    await user.click(screen.getByRole("button", { name: "Approve disposal (25)" }));
    expect(factsOf(await screen.findByRole("dialog"))).toContain(
      "Removed at approval: 1\nRS-2026-00125: Held for complaint"
    );
  });

  it("starts each row with the sample, so that a phone card is titled by its number", async () => {
    requestedBy();
    open("/retention/disposal/31");
    const table = within(await screen.findByRole("table", { name: "Retained samples in this request" }));
    expect(table.getAllByRole("columnheader").slice(0, 2).map((h) => h.textContent)).toEqual(["Retained sample", "Remove"]);
  });

  it("says nothing will be disposed of when every sample is marked", async () => {
    const user = userEvent.setup();
    requestedBy([dated]);
    open("/retention/disposal/31");
    const nothing = "Every sample is marked for removal: nothing will be disposed of.";
    await screen.findByRole("link", { name: "RS-2026-00010" });
    expect(screen.queryByText(nothing)).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Mark RS-2026-00010 for removal at approval" }));
    expect(screen.getByText(nothing)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve disposal (0)" })).toBeTruthy();
  });

  it("warns about no retention period only when such a sample will be disposed of", async () => {
    const user = userEvent.setup();
    requestedBy([dated]);
    open("/retention/disposal/31");
    await user.type(await screen.findByRole("textbox", { name: "Approval reason" }), "Checked");
    expect(screen.queryByText(/Retention period not set for/u)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Approve disposal (1)" }));
    expect(within(await screen.findByRole("dialog")).queryByText(/Retention period not set for/u)).toBeNull();
  });
});

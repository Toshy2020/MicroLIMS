import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import { ScanMoveDialog } from "./ScanMoveDialog";
import { refusal, renderRetention, retainedDetail, retainedSummary, sampleLocationBox } from "./testFixtures";

beforeEach(() => {
  vi.spyOn(retentionService, "listLocations").mockResolvedValue([sampleLocationBox]);
  vi.spyOn(retentionService, "listSamples").mockResolvedValue({
    items: [retainedSummary],
    totalCount: 1,
    page: 1,
    pageSize: 25
  });
  vi.spyOn(laboratorySectionService, "getMySections").mockResolvedValue([
    {
      sectionId: 2,
      sectionCode: "FP",
      sectionName: "Physicochemical",
      departmentId: 1,
      departmentCode: "QC",
      departmentName: "Quality Control"
    },
    {
      sectionId: 3,
      sectionCode: "MICRO",
      sectionName: "Microbiology",
      departmentId: 1,
      departmentCode: "QC",
      departmentName: "Quality Control"
    }
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("scans retained sample then destination location and shows specific messages for wrong label type and blocked scans", async () => {
  const user = userEvent.setup();
  const onSuccess = vi.fn();
  const resolveScan = vi
    .spyOn(retentionService, "resolveScan")
    .mockRejectedValueOnce(refusal("This label is not a retained sample / location"))
    .mockResolvedValueOnce({
      entityType: "StorageLocation",
      id: 2,
      code: "BX-01",
      displayName: "BX-01 — Box A",
      status: "Active",
      usable: true,
      blockedReason: null,
      navigationTarget: "/retention/locations"
    })
    .mockResolvedValueOnce({
      entityType: "RetainedSample",
      id: 10,
      code: "RS-2026-00010",
      displayName: "RS-2026-00010",
      status: "InStorage",
      usable: true,
      blockedReason: null,
      navigationTarget: "/retention/samples?id=10"
    })
    .mockResolvedValueOnce({
      entityType: "RetainedSample",
      id: 10,
      code: "RS-2026-00010",
      displayName: "RS-2026-00010",
      status: "InStorage",
      usable: true,
      blockedReason: null,
      navigationTarget: "/retention/samples?id=10"
    })
    .mockResolvedValueOnce({
      entityType: "StorageLocation",
      id: 99,
      code: "BX-OLD",
      displayName: "BX-OLD — Retired Box",
      status: "Inactive",
      usable: false,
      blockedReason: "Inactive.",
      navigationTarget: "/retention/locations"
    })
    .mockResolvedValueOnce({
      entityType: "StorageLocation",
      id: 2,
      code: "BX-01",
      displayName: "BX-01 — Box A",
      status: "Active",
      usable: true,
      blockedReason: null,
      navigationTarget: "/retention/locations"
    });
  vi.spyOn(retentionService, "getSample").mockResolvedValue(retainedDetail);
  const putAway = vi.spyOn(retentionService, "putAway").mockResolvedValue(retainedDetail);

  renderRetention(<ScanMoveDialog open onClose={vi.fn()} onSuccess={onSuccess} />, ["Retention.Move"]);

  const dialog = within(await screen.findByRole("dialog"));
  const sampleScan = dialog.getByRole("textbox", { name: "Scan retained sample label" });
  await user.type(sampleScan, "MED-001");
  await user.click(dialog.getAllByRole("button", { name: "Scan" })[0]);
  expect((await dialog.findByRole("alert")).textContent).toContain("This label is not a retained sample / location");

  // Wrong label type in sample scan shows specific message (not generic failure)
  await user.type(sampleScan, "LOC:BX-01");
  await user.click(dialog.getAllByRole("button", { name: "Scan" })[0]);
  expect(await dialog.findByText("Scan a retained sample label.")).toBeTruthy();

  await user.type(sampleScan, "RS-2026-00010");
  await user.click(dialog.getAllByRole("button", { name: "Scan" })[0]);
  expect(await dialog.findByText("Resolved RS-2026-00010")).toBeTruthy();

  const destScan = dialog.getByRole("textbox", { name: "Scan destination location label" });
  // Wrong label type in destination scan shows specific message
  await user.type(destScan, "RS:RS-2026-00010");
  await user.click(dialog.getAllByRole("button", { name: "Scan" })[1]);
  expect(await dialog.findByText("Scan a storage location label.")).toBeTruthy();

  // Blocked (inactive) destination scan shows server blockedReason
  await user.type(destScan, "LOC:BX-OLD");
  await user.click(dialog.getAllByRole("button", { name: "Scan" })[1]);
  expect(await dialog.findByText("Inactive.")).toBeTruthy();

  await user.type(destScan, "BX-01");
  await user.click(dialog.getAllByRole("button", { name: "Scan" })[1]);
  expect(await dialog.findByText("Resolved BX-01")).toBeTruthy();

  const posInput = await dialog.findByRole("textbox", { name: /Grid position/i });
  await user.type(posInput, "B3");
  await user.click(dialog.getByRole("button", { name: "Record move" }));

  expect(resolveScan).toHaveBeenCalledTimes(6);
  expect(putAway).toHaveBeenCalledWith(10, 4, {
    toLocationId: 2,
    toPosition: "B3",
    toSectionId: null,
    reason: null
  });
  expect(onSuccess).toHaveBeenCalled();
});

it("clears destination/position/section on sample or destination change, refuses same-lab transfer scan, and reaches all samples via search & paging", async () => {
  const user = userEvent.setup();
  const secondSample = {
    ...retainedSummary,
    id: 22,
    number: "RS-2026-00022",
    sampleReferenceNumber: "FP-2026-0022",
    locationId: null,
    position: null
  };
  const thirdSample = {
    ...retainedSummary,
    id: 55,
    number: "RS-2026-00055",
    sampleReferenceNumber: "FP-2026-0055",
    itemName: "Old Archive Sample"
  };
  const listSamples = vi.spyOn(retentionService, "listSamples").mockImplementation(async (filter) => {
    if (filter?.search === "Old") {
      return { items: [thirdSample], totalCount: 1, page: 1, pageSize: 25 };
    }
    if (filter?.page === 2) {
      return { items: [thirdSample], totalCount: 30, page: 2, pageSize: 25 };
    }
    return { items: [retainedSummary, secondSample], totalCount: 30, page: 1, pageSize: 25 };
  });
  vi.spyOn(retentionService, "listLocations").mockResolvedValue([
    sampleLocationBox,
    { ...sampleLocationBox, id: 8, code: "BX-02", name: "Box B", sectionId: 2 },
    { ...sampleLocationBox, id: 7, code: "MIC-01", name: "Micro Box", sectionId: 3, gridRows: null, gridColumns: null }
  ]);
  vi.spyOn(retentionService, "resolveScan").mockResolvedValue({
    entityType: "StorageLocation",
    id: 8,
    code: "BX-02",
    displayName: "BX-02 — Box B",
    status: "Active",
    usable: true,
    blockedReason: null,
    navigationTarget: "/retention/locations"
  });

  renderRetention(<ScanMoveDialog open onClose={vi.fn()} onSuccess={vi.fn()} />, ["Retention.Move"]);
  const dialog = within(await screen.findByRole("dialog"));

  // Paging reaches page 2 (> 25/50 items)
  await user.click(await dialog.findByRole("button", { name: "Next" }));
  expect(listSamples).toHaveBeenLastCalledWith(
    expect.objectContaining({ page: 2, pageSize: 25 }),
    expect.any(AbortSignal)
  );
  await user.selectOptions(dialog.getByRole("combobox", { name: "Or select retained sample" }), "55");
  expect(dialog.getByText("RS-2026-00055")).toBeTruthy();

  // Search filters server-side
  await user.type(dialog.getByRole("textbox", { name: "Search retained samples" }), "Old");
  expect(listSamples).toHaveBeenLastCalledWith(
    expect.objectContaining({ search: "Old", page: 1, pageSize: 25 }),
    expect.any(AbortSignal)
  );

  // Pick sample, pick destination + enter position, then scan another destination -> clears position
  await user.selectOptions(dialog.getByRole("combobox", { name: "Or select destination location" }), "2");
  const posInput = await dialog.findByRole("textbox", { name: /Grid position/i });
  await user.type(posInput, "C4");
  await user.type(dialog.getByRole("textbox", { name: "Scan destination location label" }), "LOC:BX-02{Enter}");
  expect((await dialog.findByRole("textbox", { name: /Grid position/i }) as HTMLInputElement).value).toBe("");

  // Switching to Transferred clears destination and refuses scanning a location in sample's current lab
  await user.selectOptions(dialog.getByRole("combobox", { name: "Custody movement" }), "Transferred");
  expect((dialog.getByRole("combobox", { name: "Or select destination location" }) as HTMLSelectElement).value).toBe("");
  await user.type(dialog.getByRole("textbox", { name: "Scan destination location label" }), "LOC:BX-02{Enter}");
  expect(
    await dialog.findByText(/Destination location belongs to the sample's current laboratory/i)
  ).toBeTruthy();

  // Switching sample clears destination/section/position
  await user.clear(dialog.getByRole("textbox", { name: "Search retained samples" }));
  await user.selectOptions(dialog.getByRole("combobox", { name: "Or select retained sample" }), "22");
  expect(dialog.getByText("RS-2026-00022")).toBeTruthy();
  expect((dialog.getByRole("combobox", { name: "Or select destination location" }) as HTMLSelectElement).value).toBe("");
});

it("surfaces fallback list load errors, handles TakenOut/Returned and move refusals, and aborts superseded scans", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "listLocations").mockRejectedValueOnce(new Error("Locations down"));
  vi.spyOn(laboratorySectionService, "getMySections").mockRejectedValueOnce(new Error("Sections down"));
  const takeOut = vi.spyOn(retentionService, "takeOut").mockResolvedValue(retainedDetail);
  const returnSample = vi.spyOn(retentionService, "returnSample").mockResolvedValue(retainedDetail);
  const putAway = vi
    .spyOn(retentionService, "putAway")
    .mockRejectedValueOnce(refusal("Destination storage unit equipment is not in service."))
    .mockRejectedValueOnce(refusal("Position 'A1' is already occupied."));

  const { unmount } = renderRetention(
    <ScanMoveDialog open initialSample={retainedSummary} onClose={vi.fn()} onSuccess={vi.fn()} />,
    ["Retention.Move"]
  );
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByText(/Some fallback lists could not be loaded/i)).toBeTruthy();

  // Take out
  await user.selectOptions(dialog.getByRole("combobox", { name: "Custody movement" }), "TakenOut");
  await user.type(dialog.getByRole("textbox", { name: /Reason/i }), "Visual check");
  await user.click(dialog.getByRole("button", { name: "Record move" }));
  expect(takeOut).toHaveBeenCalledWith(10, 4, {
    toLocationId: null,
    toPosition: null,
    toSectionId: null,
    reason: "Visual check"
  });

  unmount();
  cleanup();

  // Return flow (defaults to Returned for Out sample)
  vi.spyOn(retentionService, "listLocations").mockResolvedValue([sampleLocationBox]);
  vi.spyOn(laboratorySectionService, "getMySections").mockResolvedValue([]);
  const { unmount: unmount2 } = renderRetention(
    <ScanMoveDialog
      open
      initialSample={{ ...retainedSummary, status: "Out" }}
      onClose={vi.fn()}
      onSuccess={vi.fn()}
    />,
    ["Retention.Move"]
  );
  const returnDialog = within(await screen.findByRole("dialog"));
  expect((returnDialog.getByRole("combobox", { name: "Custody movement" }) as HTMLSelectElement).value).toBe("Returned");
  await user.click(returnDialog.getByRole("button", { name: "Record move" }));
  expect(returnSample).toHaveBeenCalledWith(10, 4, {
    toLocationId: 2,
    toPosition: "A1",
    toSectionId: null,
    reason: null
  });

  unmount2();
  cleanup();

  // Move refusals (out-of-service unit, occupied position) + AbortSignal cancellation
  const { unmount: unmount3 } = renderRetention(
    <ScanMoveDialog open initialSample={retainedSummary} onClose={vi.fn()} onSuccess={vi.fn()} />,
    ["Retention.Move"]
  );
  const moveDialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(moveDialog.getByRole("combobox", { name: "Or select destination location" }), "2");
  await user.type(await moveDialog.findByRole("textbox", { name: /Grid position/i }), "A1");
  await user.click(moveDialog.getByRole("button", { name: "Record move" }));
  expect(await moveDialog.findByText("Destination storage unit equipment is not in service.")).toBeTruthy();

  await user.click(moveDialog.getByRole("button", { name: "Record move" }));
  expect(await moveDialog.findByText("Position 'A1' is already occupied.")).toBeTruthy();

  const signals: AbortSignal[] = [];
  vi.spyOn(retentionService, "resolveScan").mockImplementation((_v, sig) => {
    if (sig) signals.push(sig);
    return new Promise(() => {});
  });
  const destInput = moveDialog.getByRole("textbox", { name: "Scan destination location label" });
  await user.type(destInput, "LOC:1{Enter}");
  expect(destInput.getAttribute("aria-busy")).toBe("true");
  expect(moveDialog.getByLabelText("Resolving scanned label")).toBeTruthy();
  await user.type(destInput, "LOC:2{Enter}");
  await waitFor(() => expect(signals.length).toBe(2));
  expect(signals[0].aborted).toBe(true);
  unmount3();
  expect(signals[1].aborted).toBe(true);
  expect(putAway).toHaveBeenCalledTimes(2);
});

it("shows locked gate when disposal is requested", async () => {
  renderRetention(
    <ScanMoveDialog
      open
      initialSample={{ ...retainedSummary, status: "DisposalRequested" }}
      onClose={vi.fn()}
      onSuccess={vi.fn()}
    />,
    ["Retention.Move"]
  );
  expect(await screen.findByText(/custody moves, withdrawals, and corrections are locked/i)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Record move" }) as HTMLButtonElement).disabled).toBe(true);
});

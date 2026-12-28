import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stabilityService } from "../../services/stabilityService";
import type { Amendment } from "../../services/stabilityService";
import { ProtocolPage } from "./ProtocolPage";
import { detail, pull, refusal, renderStability, storage } from "./testFixtures";

beforeEach(() => {
  vi.spyOn(stabilityService, "inventory").mockResolvedValue([]);
  vi.spyOn(stabilityService, "conditions").mockResolvedValue([storage]);
  vi.spyOn(stabilityService, "results").mockResolvedValue([]);
});
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

// Sections of the study page are tabs; each check opens the one that holds its content.
const openTab = async (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(await screen.findByRole("tab", { name }));

it.each([
  ["Draft", "Stability.Manage", "Sign as author", "Server author statement", "author"],
  ["Authored", "Stability.Approve", "Approve protocol", "Server approval statement", "approve"]
] as const)("signs a %s protocol with the server meaning", async (status, permission, button, meaning, action) => {
  const user = userEvent.setup();
  const protocol = { ...detail.protocol, status, authoredByUserId: status === "Draft" ? null : 81 };
  vi.spyOn(stabilityService, "detail").mockResolvedValue({ ...detail, protocol });
  const sign = vi.spyOn(stabilityService, "signProtocol").mockResolvedValue(protocol);
  renderStability(<ProtocolPage />, [permission]);
  await user.click(await screen.findByRole("button", { name: button }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText(meaning)).toBeTruthy();
  await user.type(within(dialog).getByLabelText(/^Password/), "secret");
  await user.click(within(dialog).getByRole("button", { name: action === "author" ? "Sign as author" : "Sign and approve" }));
  expect(sign).toHaveBeenCalledWith(42, 19, action, "secret");
});

it("hides approval from the author and explains the independent signature requirement", async () => {
  vi.spyOn(stabilityService, "detail").mockResolvedValue({ ...detail, protocol: { ...detail.protocol, status: "Authored", authoredByUserId: 12 } });
  renderStability(<ProtocolPage />, ["Stability.Approve"]);
  expect(await screen.findByText("A different signer must approve this record.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve protocol" })).toBeNull();
});

it("drafts, saves, authors and approves an amendment with its own record version", async () => {
  const user = userEvent.setup();
  const amendment: Amendment = { id: 9, protocolId: 42, number: 1, reason: "End condition",
    change: {}, status: "Draft", authoredByUserId: null, authoredAtUtc: null, authorSignatureId: null,
    approvedByUserId: null, approvedAtUtc: null, approvalSignatureId: null, version: 7 };
  const protocol = { ...detail.protocol, status: "Approved" as const };
  const record = { ...detail, protocol, conditions: [{ id: 3, storageConditionId: 8, conditionLabel: storage.name, pack: "Blister", orientation: "Upright", unitsPerPullSpare: 1 }] };
  const read = vi.spyOn(stabilityService, "detail").mockResolvedValue(record);
  const create = vi.spyOn(stabilityService, "createAmendment").mockResolvedValue(amendment);
  const saved = { ...amendment, change: { discontinueConditions: [3] }, version: 8 };
  const save = vi.spyOn(stabilityService, "saveAmendment").mockImplementation(async () => {
    read.mockResolvedValue({ ...record, amendments: [saved] });
    return saved;
  });
  const sign = vi.spyOn(stabilityService, "signAmendment").mockImplementation(async (_id, _version, action) => {
    const updated: Amendment = { ...saved, status: action === "author" ? "Authored" : "Approved", authoredByUserId: 81, version: 9 };
    read.mockResolvedValue({ ...record, amendments: [updated] });
    return updated;
  });
  renderStability(<ProtocolPage />, ["Stability.Manage", "Stability.Approve"]);
  await openTab(user, "Amendments and signatures");
  await user.click(await screen.findByRole("button", { name: "New amendment" }));
  let dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText("Reason", { exact: false }), "End condition");
  await user.selectOptions(within(dialog).getByRole("combobox", { name: "Change" }), "discontinueConditions");
  await user.selectOptions(within(dialog).getByRole("combobox", { name: "Storage condition" }), "3");
  await user.click(within(dialog).getByRole("button", { name: "Save amendment" }));
  expect(create).toHaveBeenCalledWith(42, "End condition");
  expect(save).toHaveBeenCalledWith(9, 7, { discontinueConditions: [3] });

  await user.click(await screen.findByRole("button", { name: "Sign amendment as author" }));
  dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Server amendment author statement")).toBeTruthy();
  await user.type(within(dialog).getByLabelText(/^Password/), "author-secret");
  await user.click(within(dialog).getByRole("button", { name: "Sign as author" }));
  expect(sign).toHaveBeenCalledWith(9, 8, "author", "author-secret");

  await user.click(await screen.findByRole("button", { name: "Approve amendment" }));
  dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Server amendment approval statement")).toBeTruthy();
  await user.type(within(dialog).getByLabelText(/^Password/), "approver-secret");
  await user.click(within(dialog).getByRole("button", { name: "Sign and approve" }));
  expect(sign).toHaveBeenCalledWith(9, 9, "approve", "approver-secret");
});

it("shows a missed pull and links to its deviation", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles");
  try {
    vi.spyOn(stabilityService, "detail").mockResolvedValue(detail);
    const user = userEvent.setup();
    vi.mocked(stabilityService.inventory).mockResolvedValue([{
      placementId: 8, version: 1, batchId: 4, studyConditionId: 3, placementDate: "2036-09-08", unitsPlaced: 6, unitsPulled: 0,
      unitsMoved: 0, unitsLeft: 6, unitsNeeded: 0, shortfall: 0, chambers: [], signatures: [],
      pulls: [{ ...pull, status: "Missed", canPullNow: false, pullBlockedReason: "Stability.PullWindowClosed", deviationRecordId: 44 }]
    }]);
    renderStability(<ProtocolPage />, ["Stability.View", "Stability.Pull"]);
    await openTab(user, "Pulls");
    expect(await screen.findByText("Missed")).toBeTruthy();
    expect(screen.getByText("08 Sept 2036")).toBeTruthy();
    expect(screen.getByText("09 Sept 2036")).toBeTruthy();
    expect(screen.getByText("08 Sept 2036 to 10 Sept 2036")).toBeTruthy();
    expect(screen.queryByText("2036-09-09")).toBeNull();
    expect(screen.getByRole("link", { name: "Open deviation" }).getAttribute("href")).toBe("/quality/44");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("formats manufactured, expiry, and next scheduled dates as calendar days under America/Los_Angeles", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles");
  try {
    vi.spyOn(stabilityService, "detail").mockResolvedValue({
      ...detail,
      batches: [{
        id: 4, batchNumber: "LOT-04", mfgDate: "2036-01-15", expDate: "2038-01-15",
        batchSize: "1000", packagingDescription: "Blister"
      }]
    });
    const user = userEvent.setup();
    vi.mocked(stabilityService.inventory).mockResolvedValue([{
      placementId: 8, version: 1, batchId: 4, studyConditionId: 3, placementDate: "2036-09-08", unitsPlaced: 6, unitsPulled: 0,
      unitsMoved: 0, unitsLeft: 6, unitsNeeded: 0, shortfall: 0, chambers: [], signatures: [],
      pulls: [{ ...pull, status: "Scheduled", canPullNow: false, pullBlockedReason: "Stability.PullWindowClosed" }]
    }]);
    renderStability(<ProtocolPage />, ["Stability.View", "Stability.Pull"]);
    expect(await screen.findByText(/Next scheduled pull: 09 Sept 2036/)).toBeTruthy();
    expect(screen.queryByText(/2036-09-09/)).toBeNull();
    await openTab(user, "Study design");
    expect(await screen.findByText("15 Jan 2036")).toBeTruthy();
    expect(screen.getByText("15 Jan 2038")).toBeTruthy();
    expect(screen.queryByText("2036-01-15")).toBeNull();
    expect(screen.queryByText("2038-01-15")).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("shows loading skeletons, error recovery with retry, partial outage banner and empty section states", async () => {
  const user = userEvent.setup();
  let resolveInitial!: (value: typeof detail) => void;
  const read = vi.spyOn(stabilityService, "detail")
    .mockImplementationOnce(() => new Promise(resolve => { resolveInitial = resolve; }))
    .mockRejectedValueOnce(refusal("Protocol service temporarily unavailable."))
    .mockResolvedValue(detail);

  const { unmount } = renderStability(<ProtocolPage />, ["Stability.View"]);
  expect(screen.getByRole("status", { name: "Loading stability records" })).toBeTruthy();
  resolveInitial(detail);
  await screen.findByText("STB-2036-042 · Lots in storage");
  unmount();

  vi.mocked(stabilityService.inventory).mockRejectedValueOnce(refusal("Inventory down"));
  vi.mocked(stabilityService.conditions).mockRejectedValueOnce(refusal("Conditions down"));
  renderStability(<ProtocolPage />, ["Stability.View"]);

  expect((await screen.findByRole("alert")).textContent).toContain("Protocol service temporarily unavailable.");
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(read).toHaveBeenCalledTimes(3);

  await screen.findByText("STB-2036-042 · Lots in storage");
  const alerts = await screen.findAllByRole("alert");
  expect(alerts.some(alert => alert.textContent?.includes("Placement inventory and pull schedule"))).toBe(true);

  const retryButtons = screen.getAllByRole("button", { name: "Retry" });
  await user.click(retryButtons[0]);

  for (const [tab, emptyTexts] of [
    ["Study design", ["No batches added.", "No time points added.", "No protocol limits recorded."]],
    ["Amendments and signatures", ["No signatures recorded.", "No amendments recorded."]],
    ["Pulls", ["No units have been placed."]],
    ["Results and trends", ["No stability results to show."]]
  ] as const) {
    await openTab(user, tab);
    for (const emptyText of emptyTexts) {
      expect(await screen.findByText(emptyText)).toBeTruthy();
    }
  }
});

const voidedInventory = (flags: Partial<typeof pull>) => [{
  placementId: 8, version: 1, batchId: 4, studyConditionId: 3, placementDate: "2036-09-08", unitsPlaced: 6, unitsPulled: 2,
  unitsMoved: 0, unitsLeft: 4, unitsNeeded: 0, shortfall: 0, signatures: [],
  chambers: [{ equipmentId: detail.chambers[0].id, unitsPlaced: 6, unitsPulled: 2, unitsMovedIn: 0, unitsMovedOut: 0, unitsLeft: 4 }],
  pulls: [{ ...pull, status: "Pulled" as const, canPullNow: false, sampleId: 31, sampleReference: "S-31", sampleVoided: true, ...flags }]
}];

it("shows the replace and close-as-missed buttons only when the server says so and calls the matching endpoint", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue(detail);
  vi.mocked(stabilityService.inventory).mockResolvedValue(voidedInventory({ canReplaceVoided: false, canCloseMissed: false }));
  const closeMissed = vi.spyOn(stabilityService, "closeMissed").mockResolvedValue({ ...pull, status: "Missed" });
  const view = renderStability(<ProtocolPage />, ["Stability.View", "Stability.Pull", "Stability.Manage"]);
  await openTab(user, "Pulls");
  expect(await screen.findByText("Sample voided")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Replace voided sample" })).toBeNull();
  expect(screen.queryByRole("button", { name: "No replacement possible: close as missed" })).toBeNull();
  view.unmount();

  vi.mocked(stabilityService.inventory).mockResolvedValue(voidedInventory({ canReplaceVoided: true, canCloseMissed: true }));
  renderStability(<ProtocolPage />, ["Stability.View", "Stability.Pull", "Stability.Manage"]);
  await openTab(user, "Pulls");
  expect(await screen.findByRole("button", { name: "Replace voided sample" })).toBeTruthy();
  await user.click(await screen.findByRole("button", { name: "No replacement possible: close as missed" }));
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText("Reason no replacement is possible", { exact: false }), "No units left");
  await user.click(within(dialog).getByRole("button", { name: "Continue" }));
  const signature = await screen.findByRole("dialog");
  await user.type(within(signature).getByLabelText(/^Password/), "secret");
  await user.click(within(signature).getByRole("button", { name: "Sign and close" }));
  expect(closeMissed).toHaveBeenCalledWith(pull.id, pull.version, "No units left", "secret");
});

it("says which retest sample was voided and which pull replaced a voided pull", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue(detail);
  vi.mocked(stabilityService.inventory).mockResolvedValue(voidedInventory({
    sampleVoided: false, retestSampleVoided: true, voidedRetestReference: "S-77", isReplaced: true, replacedByPullId: 91
  }));
  renderStability(<ProtocolPage />, ["Stability.View", "Stability.Pull"]);
  await openTab(user, "Pulls");
  expect(await screen.findByText("Retest sample S-77 was voided, replaced by pull 91")).toBeTruthy();
});

it("calls replace-voided for a voided pull and replace-time-zero for a voided time-zero link", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue(detail);
  const replaceVoided = vi.spyOn(stabilityService, "replaceVoided").mockResolvedValue({ ...pull, status: "Pulled" });
  const replaceTimeZero = vi.spyOn(stabilityService, "replaceTimeZero").mockResolvedValue({ ...pull, status: "LinkedTimeZero" });
  vi.mocked(stabilityService.inventory).mockResolvedValue(voidedInventory({ canReplaceVoided: true }));
  const first = renderStability(<ProtocolPage />, ["Stability.View", "Stability.Pull", "Stability.Manage"]);
  await openTab(user, "Pulls");
  await user.click(await screen.findByRole("button", { name: "Replace voided sample" }));
  let dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(dialog.getByRole("combobox", { name: "Chamber" }), String(detail.chambers[0].id));
  await user.type(dialog.getByRole("spinbutton", { name: "Units taken" }), "2");
  await user.click(dialog.getByRole("button", { name: "Replace voided sample" }));
  expect(replaceVoided).toHaveBeenCalledWith(pull.id, pull.version, { equipmentId: detail.chambers[0].id, unitsTaken: 2 });
  expect(replaceTimeZero).not.toHaveBeenCalled();
  first.unmount();

  vi.mocked(stabilityService.inventory).mockResolvedValue(voidedInventory({ status: "LinkedTimeZero", canReplaceVoided: true }));
  renderStability(<ProtocolPage />, ["Stability.View", "Stability.Pull", "Stability.Manage"]);
  await openTab(user, "Pulls");
  await user.click(await screen.findByRole("button", { name: "Replace voided sample" }));
  dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByRole("spinbutton"), "55");
  await user.click(dialog.getByRole("button", { name: "Continue" }));
  const signature = within(await screen.findByRole("dialog"));
  await user.type(signature.getByLabelText(/^Password/), "secret");
  await user.click(signature.getByRole("button", { name: "Sign and link" }));
  expect(replaceTimeZero).toHaveBeenCalledWith(pull.id, pull.version, 55, "secret");
  expect(replaceVoided).toHaveBeenCalledTimes(1);
});

it("shows dashes for missing design/pull/amendment values, StatusBadge on removed time points, and labelled study facts", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue({
    ...detail,
    timePoints: [{ id: 6, studyConditionId: 999, months: 6, windowDaysBefore: 2, windowDaysAfter: 2, unitsRequired: 3, isRemoved: true }],
    limits: [{ limitSetId: 999, specification: {
      id: 1, version: 1, itemId: 4, testCode: "ASSAY", alertLimit: "", actionLimit: "", specLimit: "", unit: "",
      dilutionFactor: null, parameterName: "", displayOrder: 1, limitType: "Range", referenceStandard: null,
      lowerLimit: null, upperLimit: null, lowerInclusive: true, upperInclusive: true,
      target: null, tolerance: null, toleranceMode: null, expectedResultText: null, expectedState: null,
      sampleQuantity: null, sampleQuantityUnit: null, resultBasis: null, labelClaim: null, labelClaimUnit: null,
      dosageForm: null, hplcMethodAnalyteId: null, icpTestElementId: null, hplcMethodImpurityId: null,
      productionStageRole: null, grade: null, relatedSubstanceRow: null,
      isRetired: false, retiredAt: null, retiredByUserId: null, stages: []
    } }],
    amendments: [{ id: 9, protocolId: 42, number: 1, reason: "Empty amend", change: {}, status: "Draft", authoredByUserId: null, authoredAtUtc: null, authorSignatureId: null, approvedByUserId: null, approvedAtUtc: null, approvalSignatureId: null, version: 1 }]
  });
  vi.mocked(stabilityService.inventory).mockResolvedValue([{
    placementId: 8, version: 1, batchId: 4, studyConditionId: 3, placementDate: "2036-09-08", unitsPlaced: 6, unitsPulled: 0,
    unitsMoved: 0, unitsLeft: 6, unitsNeeded: 0, shortfall: 0, chambers: [], signatures: [],
    pulls: [{ ...pull, status: "Scheduled", canPullNow: false, sampleId: null, deviationRecordId: null }]
  }]);
  renderStability(<ProtocolPage />, ["Stability.View"]);
  expect(await screen.findByText(/Study type/u)).toBeTruthy();
  expect(screen.getByText(/Reason/u)).toBeTruthy();
  await openTab(user, "Pulls");
  expect((await screen.findAllByText("—")).length).toBeGreaterThanOrEqual(2);
  await openTab(user, "Study design");
  const removedBadge = (await screen.findByText("Removed")).closest("[data-status-tone]");
  expect(removedBadge?.getAttribute("data-status-tone")).toBe("pending");
  expect(removedBadge?.querySelector("[data-status-shape]")?.getAttribute("data-status-shape")).toBe("ended");
  expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(6);
  await openTab(user, "Amendments and signatures");
  expect((await screen.findAllByText("—")).length).toBeGreaterThanOrEqual(1);
});

it("keeps location.state across tab, batch, condition changes and ignores outside or malformed from", async () => {
  const { createMemoryRouter, RouterProvider } = await import("react-router-dom");
  const { render } = await import("@testing-library/react");
  const { PinnedLightTheme } = await import("../../theme/PinnedLightTheme");
  const { AuthProvider } = await import("../../contexts/AuthContext");
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue({
    ...detail,
    batches: [
      { id: 4, batchNumber: "LOT-04", mfgDate: null, expDate: null, batchSize: null, packagingDescription: null },
      { id: 5, batchNumber: "LOT-05", mfgDate: null, expDate: null, batchSize: null, packagingDescription: null }
    ],
    conditions: [
      { id: 3, storageConditionId: 8, conditionLabel: "25/60", pack: "", orientation: null, unitsPerPullSpare: 0 },
      { id: 9, storageConditionId: 8, conditionLabel: "40/75", pack: "", orientation: null, unitsPerPullSpare: 0 }
    ]
  });
  vi.mocked(stabilityService.inventory).mockResolvedValue([
    {
      placementId: 8, version: 1, batchId: 4, studyConditionId: 3, placementDate: "2036-09-08",
      unitsPlaced: 6, unitsPulled: 0, unitsMoved: 0, unitsLeft: 6, unitsNeeded: 0, shortfall: 0,
      chambers: [], signatures: [], pulls: [{ ...pull, canPullNow: false, pullBlockedReason: "Stability.PullNotOpen" }]
    },
    {
      placementId: 9, version: 1, batchId: 5, studyConditionId: 9, placementDate: "2036-09-08",
      unitsPlaced: 6, unitsPulled: 0, unitsMoved: 0, unitsLeft: 6, unitsNeeded: 0, shortfall: 0,
      chambers: [], signatures: [], pulls: []
    }
  ]);
  localStorage.setItem("microlims_permissions", JSON.stringify(["Stability.View", "Stability.Pull"]));
  localStorage.setItem("microlims_user_id", "12");
  const validFrom = "/stability/studies?search=Ongoing&status=Approved";
  const router = createMemoryRouter([
    { path: "/stability/studies/:id", element: <ProtocolPage /> },
    { path: "/stability/studies", element: <div>Studies list</div> }
  ], { initialEntries: [{ pathname: "/stability/studies/42", state: { from: validFrom } }] });
  const view = render(<PinnedLightTheme><AuthProvider><RouterProvider router={router} /></AuthProvider></PinnedLightTheme>);

  expect((await screen.findByRole("link", { name: "Stability studies" })).getAttribute("href")).toBe(validFrom);
  await openTab(user, "Pulls");
  await user.selectOptions(screen.getByRole("combobox", { name: "Batch" }), "5");
  await user.selectOptions(screen.getByRole("combobox", { name: "Storage condition" }), "9");
  await user.selectOptions(screen.getByRole("combobox", { name: "Batch" }), "4");
  await user.selectOptions(screen.getByRole("combobox", { name: "Storage condition" }), "3");
  await user.click(await screen.findByRole("button", { name: "View pull window" }));
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close" }));
  expect(screen.getByRole("link", { name: "Stability studies" }).getAttribute("href")).toBe(validFrom);
  view.unmount();

  for (const bad of ["https://evil.example/stability/studies", "//evil.example/stability/studies", "/stability/studies-other", 123, null]) {
    const badRouter = createMemoryRouter([
      { path: "/stability/studies/:id", element: <ProtocolPage /> }
    ], { initialEntries: [{ pathname: "/stability/studies/42", state: { from: bad } }] });
    const badView = render(<PinnedLightTheme><AuthProvider><RouterProvider router={badRouter} /></AuthProvider></PinnedLightTheme>);
    expect((await screen.findByRole("link", { name: "Stability studies" })).getAttribute("href")).toBe("/stability/studies");
    badView.unmount();
  }
});

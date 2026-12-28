import { AxiosError } from "axios";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../../routes/routes";
import {
  identificationService, type AttemptDto, type IdentificationQueueItem, type IsolateDetails
} from "../../services/identificationService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { renderRetention } from "../retention/testFixtures";
import { routeForTarget } from "../myWork/targetRoutes";
import { IdentificationDialog } from "./IdentificationDialog";
import { IsolatesPanel } from "./IsolatesPanel";
import { OpenIdentificationsPage } from "./OpenIdentificationsPage";
import { SectionHeadQueuesPage } from "./SectionHeadQueuesPage";

vi.mock("../../services/identificationService", () => ({
  identificationService: {
    listQueue: vi.fn(), getIsolate: vi.fn(), confirm: vi.fn(), listThresholds: vi.fn(), listMappings: vi.fn(),
    map: vi.fn(), setThreshold: vi.fn(), deleteThreshold: vi.fn(), listOpen: vi.fn(), accept: vi.fn(), choose: vi.fn(),
    listForLocation: vi.fn(), createIsolate: vi.fn(), voidIsolate: vi.fn()
  }
}));
vi.mock("../../services/masterDataOptions", () => ({ masterDataOptions: { getOrganisms: vi.fn(async () => []) } }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

const CONFIRM = "Server confirm sentence.";
const REJECT = "Server reject sentence.";
const REPLACE = "Server replace sentence.";

const queued: IdentificationQueueItem = {
  sampleId: 1, sampleVersion: 44, testOrderId: 7, sectionId: 8, isolateId: 8, isolateNumber: "ISO-001",
  attemptId: 14, method: "ManualKit", reportedName: "Reported name", status: "AwaitingConfirmation",
  signatureMeaning: CONFIRM, rejectSignatureMeaning: REJECT
};

function attempt(overrides: Partial<AttemptDto> = {}): AttemptDto {
  return {
    signatures: null, id: 14, isolateId: 8, method: "ManualKit", reportedName: "Reported name", organismId: 5,
    genusOnly: null, confidence: 96, confidenceText: null, status: "AwaitingConfirmation", analystChoice: "Accept",
    choiceReason: "Reviewed evidence", confirmedByUserId: null, confirmedAtUtc: null, recordedByUserId: 3,
    recordedByName: "Pat Picker", chosenByName: "Ana Chooser", recordedAtUtc: "2026-12-20T15:15:00Z", rawSha256: null,
    ingestVersionId: null, entryReason: null, kit: null, vitek: null, simpleTests: [], appliedMinConfidence: 85,
    chosenByUserId: 4, chosenGenus: null, version: 24, organismName: "Mapped species", identityText: "Mapped species",
    ...overrides
  };
}

// hasFinal: the isolate already has a final identity; required: replacing it also needs the decided-record signature.
function details(attempts: AttemptDto[] = [attempt()], hasFinal = false, required = hasFinal): IsolateDetails {
  return {
    isolate: {
      id: 8, number: "ISO-001", testOrderId: 7, workflowStepResultId: null, sampleLocationId: 2,
      parentIsolateId: null, medium: "Recorded medium", plateRef: "Plate 1", colonyDescription: "Cream colony",
      pickedByUserId: 3, pickedByName: "Pat Picker", pickedAtUtc: "2026-12-20T14:00:00Z", voidedAtUtc: null,
      voidedByUserId: null, voidReason: null, finalAttemptId: hasFinal ? 13 : null,
      finalIdentity: hasFinal ? { choice: "Accept", organismOrGenus: "Old species" } : null,
      finalIdentitySignatures: null, version: 42
    },
    attempts,
    replacementContext: { signatureRequired: required, qaApprovalRequired: false, sampleVersion: 91, signatureMeaning: REPLACE }
  };
}

async function openDetail(user: ReturnType<typeof userEvent.setup>, value = details()) {
  vi.mocked(identificationService.listQueue).mockResolvedValue({ items: [queued], totalCount: 1 });
  vi.mocked(identificationService.getIsolate).mockResolvedValue(value);
  renderRetention(<SectionHeadQueuesPage />, [PERMISSIONS.IDENTIFICATION_CONFIRM]);
  await user.click(await screen.findByRole("button", { name: "ISO-001" }));
  const detail = within(await screen.findByRole("dialog"));
  await detail.findByText("Cream colony");
  return detail;
}

async function openSignature(user: ReturnType<typeof userEvent.setup>, action: string, value = details()) {
  const detail = await openDetail(user, value);
  await user.click(detail.getByRole("button", { name: action }));
  return within(await screen.findByRole("dialog", { name: /^Electronic signature/ }));
}

// The sentence being signed, exactly as shown under "Signature meaning".
const signedSentence = (scope: ReturnType<typeof within>) =>
  scope.getByText("Signature meaning").nextElementSibling?.textContent;

const fact = (scope: ReturnType<typeof within>, term: string) =>
  scope.getByText(term, { selector: "dt" }).nextElementSibling?.textContent;

it.each([
  { action: "Confirm choice", decision: "Confirm", sentence: CONFIRM, context: "Confirm the identification of ISO-001" },
  { action: "Reject choice", decision: "Reject", sentence: REJECT, context: "Reject the identification of ISO-001" }
])("$decision window names the record and shows the server sentence for that decision", async ({ action, decision, sentence, context }) => {
  const user = userEvent.setup();
  const sign = await openSignature(user, action);
  expect(sign.getByText(context)).toBeTruthy();
  expect(signedSentence(sign)).toBe(sentence);
  expect(fact(sign, "Isolate")).toBe("ISO-001");
  expect(fact(sign, "Decision")).toBe(decision);
  expect(fact(sign, "Organism or genus")).toBe("Mapped species");
  expect(fact(sign, "Analyst choice")).toBe("Accept");
  expect((sign.getByRole("textbox", { name: "Decision reason" }) as HTMLInputElement).required).toBe(true);
  const button = sign.getByRole("button", { name: decision === "Reject" ? "Sign and reject" : "Sign and confirm" });
  expect(button.className).toContain(decision === "Reject" ? "colorError" : "colorPrimary");
});

it("shows the old and new identity and the replace sentence when a final identity is replaced", async () => {
  const user = userEvent.setup();
  localStorage.setItem("microlims_username", "head.user");
  const sign = await openSignature(user, "Confirm choice", details([attempt()], true));
  expect(sign.getByText("Replace the final identity of ISO-001")).toBeTruthy();
  expect(signedSentence(sign)).toBe(REPLACE);
  expect(fact(sign, "Current final identity")).toBe("Old species");
  expect(fact(sign, "New final identity")).toBe("Mapped species");
});

it("asks for the Section Head username when the session has none, and never sends it empty", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.confirm).mockResolvedValue({ kind: "done", data: undefined });
  const sign = await openSignature(user, "Confirm choice", details([attempt()], true));
  await user.type(sign.getByRole("textbox", { name: "Decision reason" }), "Newer evidence");
  await user.type(sign.getByLabelText(/^Password/), "head password");
  expect(sign.getByRole("button", { name: "Sign and replace identity" })).toHaveProperty("disabled", true);
  expect(sign.queryByText(/signature trail/)).toBeNull();
  await user.type(sign.getByRole("textbox", { name: "Section Head username" }), "head.user");
  await user.click(sign.getByRole("button", { name: "Sign and replace identity" }));
  expect(vi.mocked(identificationService.confirm).mock.calls[0][2].replacement?.sectionHeadUsername).toBe("head.user");
});

it("asks before dropping a typed decision reason", async () => {
  const user = userEvent.setup();
  const sign = await openSignature(user, "Confirm choice");
  await user.type(sign.getByRole("textbox", { name: "Decision reason" }), "Typed reason");
  await user.click(sign.getByRole("button", { name: "Cancel" }));
  const ask = within(await screen.findByRole("alertdialog"));
  await user.click(ask.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect((screen.getByRole("textbox", { name: "Decision reason" }) as HTMLInputElement).value).toBe("Typed reason");
});

const conflict = () => new AxiosError("conflict", undefined, undefined, undefined,
  { status: 409, statusText: "Conflict", data: { message: "This record was changed by someone else." }, headers: {}, config: {} as never });

const field = (scope: ReturnType<typeof within>, name: string) =>
  scope.getByRole("textbox", { name }) as HTMLInputElement;

async function typeAndSign(user: ReturnType<typeof userEvent.setup>, scope: ReturnType<typeof within>, reason?: string,
  button = "Sign and confirm") {
  if (reason) await user.type(field(scope, "Decision reason"), reason);
  await user.type(scope.getByLabelText(/^Password/), "head password");
  await user.click(scope.getByRole("button", { name: button }));
}

function refreshed(changes: Partial<AttemptDto>, isolateVersion = 43): IsolateDetails {
  const value = details([attempt(changes)]);
  return { ...value, isolate: { ...value.isolate, version: isolateVersion } };
}

it("keeps the typed reason over a reload, clears the password and signs the refreshed versions", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.confirm).mockRejectedValueOnce(conflict()).mockResolvedValue({ kind: "done", data: undefined });
  const sign = await openSignature(user, "Confirm choice");
  await typeAndSign(user, sign, "Typed reason");
  const reload = await sign.findByRole("button", { name: "Reload" });
  expect(identificationService.confirm).toHaveBeenCalledTimes(1);
  vi.mocked(identificationService.getIsolate).mockResolvedValue(refreshed({ version: 25, organismName: "Renamed species" }));
  await user.click(reload);
  await waitFor(() => expect(fact(sign, "Organism or genus")).toBe("Renamed species"));
  expect(field(sign, "Decision reason").value).toBe("Typed reason");
  expect((sign.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
  expect(identificationService.confirm).toHaveBeenCalledTimes(1);
  await typeAndSign(user, sign);
  await waitFor(() => expect(identificationService.confirm).toHaveBeenCalledTimes(2));
  const [, version, body] = vi.mocked(identificationService.confirm).mock.calls[1];
  expect([version, body.attemptVersion, body.comment]).toEqual([43, 25, "Typed reason"]);
});

it("says the attempt can no longer be signed after a reload and keeps the typed reason visible", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.confirm).mockRejectedValue(conflict());
  const sign = await openSignature(user, "Confirm choice");
  await typeAndSign(user, sign, "Typed reason");
  const reload = await sign.findByRole("button", { name: "Reload" });
  vi.mocked(identificationService.getIsolate).mockResolvedValue(refreshed({ status: "Accepted" }));
  await user.click(reload);
  expect(await sign.findByText(/can no longer be signed/)).toBeTruthy();
  expect(field(sign, "Decision reason").value).toBe("Typed reason");
  await user.type(sign.getByLabelText(/^Password/), "head password");
  expect(sign.getByRole("button", { name: "Sign and confirm" })).toHaveProperty("disabled", true);
});

it.each(["Accept", "GenusOnly", "NotIdentified", "MorphologyOnly"] as const)(
  "signs a %s choice that replaces a final identity before review under the replace sentence", async (choice) => {
    const user = userEvent.setup();
    vi.mocked(identificationService.confirm).mockResolvedValue({ kind: "done", data: undefined });
    const value = details([attempt({ analystChoice: choice, identityText: "Server new identity" })], true, false);
    const sign = await openSignature(user, "Confirm choice", value);
    expect(sign.getByText("Replace the final identity of ISO-001")).toBeTruthy();
    expect(signedSentence(sign)).toBe(REPLACE);
    expect(fact(sign, "Current final identity")).toBe("Old species");
    expect(fact(sign, "New final identity")).toBe("Server new identity");
    expect(sign.queryByRole("textbox", { name: "Second signer username" })).toBeNull();
    await typeAndSign(user, sign, "Newer evidence", "Sign and replace identity");
    const body = vi.mocked(identificationService.confirm).mock.calls[0][2];
    expect([body.comment, body.replacement]).toEqual(["Newer evidence", null]);
  });

it.each([
  { choice: "GenusOnly", organismOrGenus: "Old genus", shown: "Old genus" },
  { choice: "NotIdentified", organismOrGenus: null, shown: "Not identified" },
  { choice: "MorphologyOnly", organismOrGenus: null, shown: "Gram/morphology only" }
] as const)("names a current identity of $choice in the replacement window", async ({ choice, organismOrGenus, shown }) => {
  const user = userEvent.setup();
  const value = details([attempt()], true, false);
  value.isolate.finalIdentity = { choice, organismOrGenus };
  const sign = await openSignature(user, "Confirm choice", value);
  expect(fact(sign, "Current final identity")).toBe(shown);
});

it.each(["Repeat", "OtherMethod"] as const)("says a confirmed %s does not change the final identity", async (choice) => {
  const user = userEvent.setup();
  const sign = await openSignature(user, "Confirm choice", details([attempt({ analystChoice: choice })], true, false));
  expect(signedSentence(sign)).toBe(CONFIRM);
  expect(fact(sign, "Final identity")).toBe("Not changed");
  expect(sign.queryByText("New final identity", { selector: "dt" })).toBeNull();
});

it("never words a rejection as a replacement", async () => {
  const user = userEvent.setup();
  const sign = await openSignature(user, "Reject choice", details([attempt()], true, false));
  expect(signedSentence(sign)).toBe(REJECT);
  expect(sign.queryByText("New final identity", { selector: "dt" })).toBeNull();
});

it("offers a reload when the server says a replacement signature is required, then words it as one", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.confirm).mockRejectedValue(new AxiosError("refused", undefined, undefined, undefined, {
    status: 400, statusText: "Bad Request", headers: {}, config: {} as never,
    data: { message: "A Section Head signature and reason are required to replace this final identity.",
      errorDetails: [{ code: "Identification.ReplacementSignatureRequired" }] }
  }));
  const sign = await openSignature(user, "Confirm choice");
  await typeAndSign(user, sign, "Typed reason");
  const reload = await sign.findByRole("button", { name: "Reload" });
  vi.mocked(identificationService.getIsolate).mockResolvedValue(details([attempt()], true));
  await user.click(reload);
  await waitFor(() => expect(sign.getByText("Replace the final identity of ISO-001")).toBeTruthy());
  expect(field(sign, "Decision reason").value).toBe("Typed reason");
});

async function openLocationDetail(user: ReturnType<typeof userEvent.setup>, value: IsolateDetails) {
  vi.mocked(identificationService.listForLocation).mockResolvedValue([value.isolate]);
  vi.mocked(identificationService.getIsolate).mockResolvedValue(value);
  renderRetention(<IsolatesPanel sampleLocationId={2} entered />, [PERMISSIONS.TEST_WORKFLOW_EXECUTE]);
  await user.click(await screen.findByRole("button", { name: "ISO-001" }));
  const detail = within(await screen.findByRole("dialog"));
  await detail.findByRole("region", { name: /identification attempt/i });
  return detail;
}

const proposedDetails = (hasFinal: boolean) =>
  details([attempt({ status: "Proposed", analystChoice: null, choiceReason: null, chosenByUserId: null })], hasFinal);

async function openProposal(user: ReturnType<typeof userEvent.setup>, value = proposedDetails(true)) {
  const detail = await openLocationDetail(user, value);
  await user.click(detail.getByRole("button", { name: "Propose as new identity" }));
  return within(await screen.findByRole("dialog", { name: "Propose as new identity" }));
}

it("accepts a proposed attempt directly only for a first identity", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.accept).mockResolvedValue(undefined);
  const detail = await openLocationDetail(user, proposedDetails(false));
  expect(detail.queryByRole("button", { name: "Propose as new identity" })).toBeNull();
  await user.click(detail.getByRole("button", { name: "Accept proposed attempt" }));
  expect(identificationService.accept).toHaveBeenCalledWith(14, 42);
  expect(screen.queryByRole("dialog", { name: /^Electronic signature/ })).toBeNull();
});

it("proposes a new identity to a Section Head instead of accepting it over a final one", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.choose).mockResolvedValue(undefined);
  const value = proposedDetails(true);
  // Even on a decided record the analyst's window asks for no Section Head credentials.
  const window = await openProposal(user, value);
  expect(screen.queryByRole("button", { name: "Accept proposed attempt" })).toBeNull();
  expect(window.getByRole("combobox", { name: "Analyst choice" }).textContent).toBe("Accept");
  expect(fact(window, "Current final identity")).toBe("Old species");
  expect(fact(window, "New final identity")).toBe("Mapped species");
  expect(window.getByText(/A Section Head must sign the replacement.*stays until then/)).toBeTruthy();
  expect(window.getByText(/cannot be withdrawn.*rejected.*new attempt/)).toBeTruthy();
  expect(window.queryByLabelText(/password/i)).toBeNull();
  expect(window.queryByRole("textbox", { name: /username/i })).toBeNull();
  await user.type(field(window, "Choice reason"), "   ");
  expect(window.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  await user.type(field(window, "Choice reason"), "Newer kit result ");
  await user.click(window.getByRole("button", { name: "Save" }));
  expect(identificationService.choose).toHaveBeenCalledWith(14, 42, { choice: "Accept", reason: "Newer kit result", genus: null });
  expect(identificationService.accept).not.toHaveBeenCalled();
});

it("keeps a proposal's reason over a reload and saves it against the new version", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.choose).mockRejectedValueOnce(conflict()).mockResolvedValue(undefined);
  const value = proposedDetails(true);
  const window = await openProposal(user, value);
  await user.type(field(window, "Choice reason"), "Typed reason");
  await user.click(window.getByRole("button", { name: "Save" }));
  const reload = await window.findByRole("button", { name: "Reload" });
  vi.mocked(identificationService.getIsolate).mockResolvedValue({ ...value, isolate: { ...value.isolate, version: 43 } });
  await user.click(reload);
  expect(field(window, "Choice reason").value).toBe("Typed reason");
  await waitFor(() => expect(window.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false));
  await user.click(window.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(identificationService.choose).toHaveBeenCalledTimes(2));
  expect(vi.mocked(identificationService.choose).mock.calls[1][1]).toBe(43);
});

it("offers its own retry in the signing window when the reload fails, and keeps the reason", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.confirm).mockRejectedValueOnce(conflict()).mockResolvedValue({ kind: "done", data: undefined });
  const sign = await openSignature(user, "Confirm choice");
  await typeAndSign(user, sign, "Typed reason");
  const reload = await sign.findByRole("button", { name: "Reload" });
  vi.mocked(identificationService.getIsolate).mockRejectedValue(new Error("offline"));
  await user.click(reload);
  const retry = await sign.findByRole("button", { name: "Retry" });
  expect(field(sign, "Decision reason").value).toBe("Typed reason");
  vi.mocked(identificationService.getIsolate).mockResolvedValue(refreshed({ version: 25 }));
  await user.click(retry);
  await waitFor(() => expect(sign.queryByRole("button", { name: "Retry" })).toBeNull());
  expect(field(sign, "Decision reason").value).toBe("Typed reason");
  await typeAndSign(user, sign);
  await waitFor(() => expect(identificationService.confirm).toHaveBeenCalledTimes(2));
});

it("offers its own retry in the choice window when the reload fails, and keeps the reason", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.choose).mockRejectedValue(conflict());
  const value = proposedDetails(true);
  const window = await openProposal(user, value);
  await user.type(field(window, "Choice reason"), "Typed reason");
  await user.click(window.getByRole("button", { name: "Save" }));
  const reload = await window.findByRole("button", { name: "Reload" });
  vi.mocked(identificationService.getIsolate).mockRejectedValue(new Error("offline"));
  await user.click(reload);
  const retry = await window.findByRole("button", { name: "Retry" });
  expect(field(window, "Choice reason").value).toBe("Typed reason");
  vi.mocked(identificationService.getIsolate).mockResolvedValue(value);
  await user.click(retry);
  await waitFor(() => expect(window.queryByRole("button", { name: "Retry" })).toBeNull());
  expect(field(window, "Choice reason").value).toBe("Typed reason");
});

it("keeps the choice and its reason over a reload, and says when it can no longer be recorded", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.choose).mockRejectedValue(conflict());
  const value = details([attempt({ analystChoice: null, choiceReason: null })]);
  const detail = await openLocationDetail(user, value);
  await user.click(detail.getByRole("button", { name: "Record analyst choice" }));
  const window = within(await screen.findByRole("dialog", { name: "Record analyst choice" }));
  await user.click(window.getByRole("combobox", { name: "Analyst choice" }));
  await user.click(await screen.findByRole("option", { name: "Repeat" }));
  await user.type(window.getByRole("textbox", { name: "Choice reason" }), "Typed reason");
  await user.click(window.getByRole("button", { name: "Save" }));
  const reload = await window.findByRole("button", { name: "Reload" });
  vi.mocked(identificationService.getIsolate).mockResolvedValue(details([attempt()]));
  await user.click(reload);
  expect(await window.findByText(/can no longer be recorded/)).toBeTruthy();
  expect(field(window, "Choice reason").value).toBe("Typed reason");
  expect(window.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
});

it("disables the actions and says the record is not refreshed when the refresh fails", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.confirm).mockResolvedValue({ kind: "done", data: undefined });
  const sign = await openSignature(user, "Confirm choice");
  vi.mocked(identificationService.getIsolate).mockRejectedValue(new Error("offline"));
  await typeAndSign(user, sign, "Typed reason");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Electronic signature/ })).toBeNull());
  const detail = within(screen.getByRole("dialog"));
  expect(await detail.findByText(/Not refreshed/)).toBeTruthy();
  expect(detail.getByRole("button", { name: "Confirm choice" })).toHaveProperty("disabled", true);
  expect(detail.getByRole("button", { name: "Reject choice" })).toHaveProperty("disabled", true);
});

const openRow = {
  sampleId: 7, testOrderId: 8, source: "EmRoom", sourceRef: 9, requiredCount: 1, identifiedCount: 0,
  sampleReference: "S-2026-007", testName: "Total count", placeName: "Filling room"
};

it("keeps the footer on the rows shown when the next page fails to load", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.listOpen).mockResolvedValueOnce({ items: [openRow], totalCount: 30 })
    .mockRejectedValue(new Error("offline"));
  renderRetention(<OpenIdentificationsPage />, [PERMISSIONS.TEST_WORKFLOW_EXECUTE]);
  await screen.findByText("Filling room");
  await user.click(screen.getByRole("button", { name: /next page/i }));
  expect(await screen.findByText(/Not refreshed/)).toBeTruthy();
  expect(screen.getByText("1–25 of 30")).toBeTruthy();
  expect(screen.getByText("Filling room")).toBeTruthy();
});

it("goes back to the last page that has rows instead of showing an empty one", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.listOpen).mockImplementation(async (page) =>
    page === 1 ? { items: [openRow], totalCount: vi.mocked(identificationService.listOpen).mock.calls.length > 1 ? 1 : 26 }
      : { items: [], totalCount: 1 });
  renderRetention(<OpenIdentificationsPage />, [PERMISSIONS.TEST_WORKFLOW_EXECUTE]);
  await screen.findByText("Filling room");
  await user.click(screen.getByRole("button", { name: /next page/i }));
  expect(await screen.findByText("1–1 of 1")).toBeTruthy();
  expect(screen.getByText("Filling room")).toBeTruthy();
  expect(screen.queryByText("No open identifications.")).toBeNull();
});

it("offers a reload after a void conflict and keeps the reason", async () => {
  const user = userEvent.setup();
  const isolate = details().isolate;
  vi.mocked(identificationService.listForLocation).mockResolvedValue([isolate]);
  vi.mocked(identificationService.voidIsolate).mockRejectedValueOnce(conflict()).mockResolvedValue(undefined);
  renderRetention(<IsolatesPanel sampleLocationId={2} entered />, [PERMISSIONS.TEST_WORKFLOW_EXECUTE]);
  await user.click(await screen.findByRole("button", { name: /row actions/i }));
  await user.click(await screen.findByRole("menuitem", { name: "Void isolate" }));
  const window = within(await screen.findByRole("alertdialog", { name: "Void isolate" }));
  await user.type(window.getByRole("textbox", { name: "Void reason" }), "Duplicate colony");
  await user.click(window.getByRole("button", { name: "Void isolate" }));
  const reload = await window.findByRole("button", { name: "Reload" });
  vi.mocked(identificationService.listForLocation).mockResolvedValue([{ ...isolate, version: 43 }]);
  await user.click(reload);
  await waitFor(() => expect(window.queryByRole("button", { name: "Reload" })).toBeNull());
  expect(field(window, "Void reason").value).toBe("Duplicate colony");
  await waitFor(() => expect(window.getByRole("button", { name: "Void isolate" })).toHaveProperty("disabled", false));
  await user.click(window.getByRole("button", { name: "Void isolate" }));
  await waitFor(() => expect(identificationService.voidIsolate).toHaveBeenLastCalledWith(8, 43, "Duplicate colony"));
});

async function asksBeforeDropping(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, textbox: string) {
  await user.type(within(dialog).getByLabelText(new RegExp(`^${textbox}`)), "5");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  const ask = await screen.findByRole("alertdialog", { name: /discard/i });
  await user.click(within(ask).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
  expect((within(dialog).getByLabelText(new RegExp(`^${textbox}`)) as HTMLInputElement).value).toContain("5");
}

it("asks before dropping typed text in the add isolate and void windows", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.listForLocation).mockResolvedValue([details().isolate]);
  renderRetention(<IsolatesPanel sampleLocationId={2} entered />, [PERMISSIONS.TEST_WORKFLOW_EXECUTE]);
  await user.click(await screen.findByRole("button", { name: "Add isolate" }));
  const add = await screen.findByRole("dialog", { name: "Add isolate" });
  await asksBeforeDropping(user, add, "Colony description");
  await user.click(within(add).getByRole("button", { name: "Cancel" }));
  await user.click(within(await screen.findByRole("alertdialog", { name: /discard/i }))
    .getByRole("button", { name: /discard/i }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(await screen.findByRole("button", { name: /row actions/i }));
  await user.click(await screen.findByRole("menuitem", { name: "Void isolate" }));
  await asksBeforeDropping(user, await screen.findByRole("alertdialog", { name: "Void isolate" }), "Void reason");
});

it("asks before dropping typed text in the threshold and mapping windows", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.listQueue).mockResolvedValue({ items: [{ ...queued, status: "HeldUnmapped" }], totalCount: 1 });
  vi.mocked(identificationService.listThresholds).mockResolvedValue({ items: [], totalCount: 0 });
  vi.mocked(identificationService.listMappings).mockResolvedValue({ items: [], totalCount: 0 });
  renderRetention(<SectionHeadQueuesPage />, [PERMISSIONS.IDENTIFICATION_CONFIGURE]);
  await user.click(await screen.findByRole("button", { name: "Add threshold" }));
  const threshold = await screen.findByRole("dialog", { name: "Add threshold" });
  await asksBeforeDropping(user, threshold, "Applied confidence threshold");
  await user.click(within(threshold).getByRole("button", { name: "Cancel" }));
  await user.click(within(await screen.findByRole("alertdialog", { name: /discard/i }))
    .getByRole("button", { name: /discard/i }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(await screen.findByRole("button", { name: /row actions/i }));
  await user.click(await screen.findByRole("menuitem", { name: "Map reported name" }));
  await asksBeforeDropping(user, await screen.findByRole("dialog", { name: "Map Reported name" }), "Genus");
});

it("routes a My Work identification of a reading to the sample summary", () => {
  expect(routeForTarget({ type: "Identification", sampleId: 7 }, "MICRO"))
    .toBe("/microbiology/workspace?sampleId=7&openSummary=true");
});

it("shows the isolate facts and one card per attempt, newest first, with every fact and action visible", async () => {
  const user = userEvent.setup();
  vi.mocked(masterDataOptions.getOrganisms).mockRejectedValue(new Error("unavailable"));
  const older = attempt({
    id: 12, status: "Rejected", analystChoice: null, choiceReason: null, chosenByName: null, method: "Vitek2",
    organismId: 9, organismName: null, vitek: { cardType: "GN card", bionumber: "0405", probability: 91 }
  });
  const newer = attempt({ kit: { kitName: "Strip kit", kitLot: "LOT-7", profileNumber: "5144", percentId: 96, kitComment: null } });
  const detail = await openDetail(user, details([older, newer]));
  expect(fact(detail, "Medium")).toBe("Recorded medium");
  expect(fact(detail, "Plate reference")).toBe("Plate 1");
  expect(fact(detail, "Picked at")).toBe("20 Dec 2026, 14:00 UTC");
  expect(fact(detail, "Final identity")).toBe("No final identity");
  const cards = detail.getAllByRole("region", { name: /identification attempt/i });
  expect(cards.map((card) => card.getAttribute("data-attempt-id"))).toEqual(["14", "12"]);
  const first = within(cards[0]);
  expect(fact(first, "Mapped identity")).toBe("Mapped species");
  expect(fact(first, "Confidence (%)")).toBe("96");
  expect(fact(first, "Applied confidence threshold")).toBe("85");
  expect(fact(first, "Kit lot")).toBe("LOT-7");
  expect(fact(first, "Recorded at")).toBe("20 Dec 2026, 15:15 UTC");
  expect(first.getByRole("button", { name: "Confirm choice" })).toBeTruthy();
  const second = within(cards[1]);
  expect(fact(second, "Mapped identity")).toBe("Organism name not available");
  expect(fact(second, "Card type")).toBe("GN card");
  expect(second.queryByRole("button", { name: "Confirm choice" })).toBeNull();
});

it("lists open identifications by name, with progress, a link to the work and the real total", async () => {
  vi.mocked(identificationService.listOpen).mockResolvedValue({
    totalCount: 31,
    items: [
      { sampleId: 7, testOrderId: 8, source: "EmRoom", sourceRef: 9, requiredCount: 1, identifiedCount: 0,
        sampleReference: "S-2026-007", testName: "Total count", placeName: "Filling room" },
      { sampleId: 7, testOrderId: 10, source: "PathogenStep", sourceRef: 3, requiredCount: 0, identifiedCount: 2,
        sampleReference: "S-2026-007", testName: "Pathogen test", placeName: "Biochemical", lab: "FP" },
      { sampleId: 7, testOrderId: 11, source: "WaterPoint", sourceRef: 4, requiredCount: 1, identifiedCount: 0,
        sampleReference: "S-2026-007", testName: "Water count", placeName: null }
    ]
  });
  renderRetention(<OpenIdentificationsPage />, [PERMISSIONS.TEST_WORKFLOW_EXECUTE]);
  expect(await screen.findByText("Filling room")).toBeTruthy();
  expect(screen.getByRole("table", { name: "Open identifications" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Open identifications" }).getAttribute("tabindex")).toBe("0");
  expect(screen.getAllByText("0 of 1 identified")).toHaveLength(2);
  expect(screen.getByText("2 identified so far")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open Total count for sample S-2026-007" }).getAttribute("href"))
    .toBe("/microbiology/workspace?sampleId=7&openSummary=true");
  expect(screen.getByRole("link", { name: "Open Pathogen test for sample S-2026-007" }).getAttribute("href"))
    .toBe("/physicochemical/workspace?sampleId=7&testOrderId=10&open=step");
  expect(screen.getByText("Place not configured")).toBeTruthy();
  expect(screen.getByText(/of 31/)).toBeTruthy();
});

it("keeps typed identification fields until the method change or the close is confirmed", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  renderRetention(<IdentificationDialog isolateId={8} isolateNumber="ISO-001" onClose={onClose} onRecorded={vi.fn()} />, []);
  expect(screen.getByText("Isolate ISO-001")).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "Kit name" }), "Strip kit");
  await user.click(screen.getByRole("combobox", { name: "Method" }));
  await user.click(await screen.findByRole("option", { name: "VITEK 2 typed entry" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect((screen.getByRole("textbox", { name: "Kit name" }) as HTMLInputElement).value).toBe("Strip kit");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(await screen.findByRole("alertdialog")).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});

it("does not read the thresholds again after a name mapping, and shows each status as a badge", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.listQueue).mockResolvedValue({
    items: [{ ...queued, status: "HeldUnmapped" }], totalCount: 1
  });
  vi.mocked(identificationService.listThresholds).mockResolvedValue({ items: [], totalCount: 0 });
  vi.mocked(identificationService.listMappings).mockResolvedValue({ items: [], totalCount: 0 });
  vi.mocked(identificationService.map).mockResolvedValue({
    id: 4, method: "ManualKit", reportedName: "Reported name", organismId: null, genusOnly: "Genus"
  });
  renderRetention(<SectionHeadQueuesPage />, [PERMISSIONS.IDENTIFICATION_CONFIGURE]);
  expect((await screen.findByText("Held for mapping")).closest("[data-status-tone]")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /row actions/i }));
  await user.click(await screen.findByRole("menuitem", { name: "Map reported name" }));
  await user.type(await screen.findByRole("textbox", { name: "Genus" }), "Genus");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Mapping saved for Reported name.");
  expect(identificationService.listMappings).toHaveBeenCalledTimes(2);
  expect(identificationService.listThresholds).toHaveBeenCalledTimes(1);
});

it("says in words which queue row would replace a final identity", async () => {
  vi.mocked(identificationService.listQueue).mockResolvedValue({ items: [
    { ...queued, replacesFinalIdentity: true },
    { ...queued, attemptId: 15, isolateId: 9, isolateNumber: "ISO-002", replacesFinalIdentity: false }
  ], totalCount: 2 });
  renderRetention(<SectionHeadQueuesPage />, [PERMISSIONS.IDENTIFICATION_CONFIRM]);
  const row = (await screen.findByRole("button", { name: "ISO-001" })).closest("tr") as HTMLElement;
  expect(within(row).getByText("Replaces final identity")).toBeTruthy();
  const other = screen.getByRole("button", { name: "ISO-002" }).closest("tr") as HTMLElement;
  expect(within(other).queryByText("Replaces final identity")).toBeNull();
});

// A replacement of this isolate waits for QA on another attempt.
const otherWaiting = {
  requestId: 90, kind: "IdentificationReplacement" as const, requestedByUserId: 7, requestedBy: "Head One",
  requestedAtUtc: "2026-12-26T10:00:00Z", entityType: "IdentificationAttempt", entityId: 99
};
const ACCEPT_BLOCKED = "An accepting confirmation is unavailable while a replacement of this isolate is waiting for QA.";

it("blocks an accepting Confirm of another attempt while a replacement waits, and leaves Reject available", async () => {
  const user = userEvent.setup();
  const detail = await openDetail(user, { ...details([attempt()], true), waitingRequests: [otherWaiting] });
  expect(detail.getByRole("button", { name: "Confirm choice" })).toHaveProperty("disabled", true);
  expect(detail.getByRole("button", { name: "Reject choice" })).toHaveProperty("disabled", false);
  expect(detail.getByText(ACCEPT_BLOCKED)).toBeTruthy();
});

it("leaves a Confirm that accepts no identity available while a replacement waits", async () => {
  const user = userEvent.setup();
  const detail = await openDetail(user, { ...details([attempt({ analystChoice: "Repeat" })], true), waitingRequests: [otherWaiting] });
  expect(detail.getByRole("button", { name: "Confirm choice" })).toHaveProperty("disabled", false);
  expect(detail.queryByText(ACCEPT_BLOCKED)).toBeNull();
});

it("blocks an open accepting window when a reload finds a waiting replacement, keeping the reason", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.confirm).mockRejectedValue(new AxiosError("changed", undefined, undefined, undefined, {
    status: 409, statusText: "Conflict", headers: {}, config: {} as never, data: { message: "The isolate changed." }
  }));
  const sign = await openSignature(user, "Confirm choice");
  await user.type(sign.getByRole("textbox", { name: "Decision reason" }), "Typed reason");
  await user.type(sign.getByLabelText(/^Password/), "head password");
  await user.click(sign.getByRole("button", { name: "Sign and confirm" }));
  vi.mocked(identificationService.getIsolate).mockResolvedValue({ ...details(), waitingRequests: [otherWaiting] });
  await user.click(await sign.findByRole("button", { name: "Reload" }));
  expect(await sign.findByText(ACCEPT_BLOCKED)).toBeTruthy();
  await user.type(sign.getByLabelText(/^Password/), "head password");
  expect(sign.getByRole("button", { name: "Sign and confirm" })).toHaveProperty("disabled", true);
  expect((sign.getByRole("textbox", { name: "Decision reason" }) as HTMLInputElement).value).toBe("Typed reason");
});

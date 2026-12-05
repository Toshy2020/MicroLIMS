import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../../routes/routes";
import { identificationService, type AttemptDto, type IdentificationManifestation, type IsolateDto } from "../../services/identificationService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { renderRetention } from "../retention/testFixtures";
import { IsolatesPanel } from "./IsolatesPanel";

vi.mock("../../services/identificationService", () => ({
  identificationService: {
    listForLocation: vi.fn(), createIsolate: vi.fn(), subCulture: vi.fn(), voidIsolate: vi.fn(), getIsolate: vi.fn(), accept: vi.fn()
  }
}));

vi.mock("../../services/masterDataOptions", () => ({ masterDataOptions: { getOrganisms: vi.fn(async () => []) } }));

const isolate: IsolateDto = {
  id: 8, number: "ISO-001", testOrderId: 1, workflowStepResultId: null, sampleLocationId: 2,
  parentIsolateId: null, medium: "Recorded medium", plateRef: "Plate 1", colonyDescription: "Colony description",
  pickedByUserId: 3, pickedByName: "Pat Picker", pickedAtUtc: "2026-11-11T12:00:00Z", voidedAtUtc: null, voidedByUserId: null,
  voidReason: null, finalAttemptId: null, finalIdentity: null, finalIdentitySignatures: null, version: 42
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

it("locks isolate creation until the server has an entered reading", async () => {
  vi.mocked(identificationService.listForLocation).mockResolvedValue([]);
  renderRetention(<IsolatesPanel sampleLocationId={2} entered={false} />, [PERMISSIONS.TEST_WORKFLOW_EXECUTE]);
  expect(await screen.findByText("Record the location reading before adding an isolate.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Add isolate" })).toBeNull();
});

it("creates a location isolate and voids it with a reason and the server version", async () => {
  const user = userEvent.setup();
  const list = vi.mocked(identificationService.listForLocation);
  list.mockResolvedValueOnce([]).mockResolvedValueOnce([isolate]);
  list.mockResolvedValue([{ ...isolate, voidedAtUtc: isolate.pickedAtUtc, voidReason: "Duplicate record" }]);
  renderRetention(<IsolatesPanel sampleLocationId={2} entered />, [PERMISSIONS.TEST_WORKFLOW_EXECUTE]);
  await user.click(screen.getByRole("button", { name: "Add isolate" }));
  await user.type(await screen.findByRole("textbox", { name: "Colony description" }), "Recorded colony");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(identificationService.createIsolate).toHaveBeenCalledWith({
    workflowStepResultId: null, sampleLocationId: 2, medium: null, plateRef: null, colonyDescription: "Recorded colony"
  });
  await user.click(await screen.findByRole("button", { name: /row actions/i }));
  await user.click(await screen.findByRole("menuitem", { name: "Void isolate" }));
  const reason = await screen.findByRole("textbox", { name: "Void reason" });
  const dialog = reason.closest("[role=dialog], [role=alertdialog]");
  expect(dialog).toBeTruthy();
  const cancel = within(dialog as HTMLElement).getByRole("button", { name: "Cancel" });
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  await user.type(reason, "Duplicate record");
  expect((reason as HTMLInputElement).value).toBe("Duplicate record");
  await user.click(within(dialog as HTMLElement).getByRole("button", { name: "Void isolate" }));
  expect(identificationService.voidIsolate).toHaveBeenCalledWith(8, 42, "Duplicate record");
  expect(await screen.findByText("Voided: Duplicate record")).toBeTruthy();
});

it("shows the persisted signature manifestation in the list and attempt detail to a reader", async () => {
  const user = userEvent.setup();
  vi.mocked(masterDataOptions.getOrganisms).mockResolvedValue([]);
  const signatures: IdentificationManifestation[] = [{
    printedName: "Rowan Quinn", signedAtUtc: "2026-11-11T13:15:00Z",
    meaning: "IdentificationConfirmed", meaningText: "Identification confirmed", signedAttemptVersion: 22, decision: "Confirm"
  }];
  const signedIsolate = {
    ...isolate, finalAttemptId: 14, finalIdentitySignatures: signatures,
    finalIdentity: { choice: null, organismOrGenus: "Mapped genus" }
  };
  vi.mocked(identificationService.listForLocation).mockResolvedValue([signedIsolate]);
  vi.mocked(identificationService.getIsolate).mockResolvedValue({
    isolate: signedIsolate, attempts: [{ ...proposedAttempt, status: "Accepted", signatures }],
    replacementContext: { signatureRequired: false, qaApprovalRequired: false, sampleVersion: 90, signatureMeaning: "Server meaning" }
  });
  renderRetention(<IsolatesPanel sampleLocationId={2} entered />, []);
  const manifestation = "Confirmed by Rowan Quinn, 2026-11-11T13:15:00.000Z (UTC), Identification confirmed";
  expect(await screen.findByText(manifestation)).toBeTruthy();
  expect(screen.getByText("Pat Picker")).toBeTruthy();
  expect(screen.queryByText("3")).toBeNull();
  expect(screen.getByText("Mapped genus")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: isolate.number }));
  expect(await within(await screen.findByRole("dialog")).findByText(manifestation)).toBeTruthy();
});

const proposedAttempt: AttemptDto = {
  id: 14, isolateId: 8, method: "ManualKit", reportedName: "Reported name", organismId: null, genusOnly: "Mapped genus",
  confidence: 90, confidenceText: null, status: "Proposed", analystChoice: null, choiceReason: null,
  confirmedByUserId: null, confirmedAtUtc: null, recordedByUserId: 3, recordedAtUtc: "2026-11-11T12:00:00Z",
  rawSha256: null, ingestVersionId: null, entryReason: null, kit: null, vitek: null, simpleTests: [],
  appliedMinConfidence: 75, chosenByUserId: null, chosenGenus: null, version: 24, signatures: null
};

it("signs a proposed replacement with the server meaning and required QA approval", async () => {
  const user = userEvent.setup();
  vi.mocked(masterDataOptions.getOrganisms).mockResolvedValue([]);
  vi.mocked(identificationService.listForLocation).mockResolvedValue([{ ...isolate, finalAttemptId: 13 }]);
  vi.mocked(identificationService.getIsolate).mockResolvedValue({
    isolate: { ...isolate, finalAttemptId: 13 }, attempts: [proposedAttempt],
    replacementContext: { signatureRequired: true, qaApprovalRequired: true, sampleVersion: 90, signatureMeaning: "Server replacement meaning" }
  });
  vi.mocked(identificationService.accept).mockResolvedValue(undefined);
  renderRetention(<IsolatesPanel sampleLocationId={2} entered />, [PERMISSIONS.TEST_WORKFLOW_EXECUTE]);
  await user.click(await screen.findByRole("button", { name: isolate.number }));
  const detail = within(await screen.findByRole("dialog"));
  await user.click(await detail.findByRole("button", { name: /row actions/i }));
  await user.click(await screen.findByRole("menuitem", { name: "Accept proposed attempt" }));
  expect(await screen.findByText("Server replacement meaning")).toBeTruthy();
  expect(identificationService.accept).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: /user ID/i })).toBeNull();
  await user.type(screen.getByRole("textbox", { name: "Section Head username" }), "head.user");
  await user.type(screen.getByRole("textbox", { name: "Replacement reason" }), "New mapped result");
  await user.type(screen.getByLabelText(/^Password/), "head password");
  expect(screen.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
  await user.type(screen.getByRole("textbox", { name: /^Second signer username/i }), "qa-user");
  await user.type(screen.getByLabelText(/^Second signer password/), "qa password");
  await user.type(screen.getByRole("textbox", { name: "QA approval reason" }), "Reviewed correction");
  await user.click(screen.getByRole("button", { name: "Sign" }));
  expect(identificationService.accept).toHaveBeenCalledWith(14, 42, {
    sectionHeadUsername: "head.user", password: "head password", reason: "New mapped result", sampleVersion: 90,
    qaApproval: { qaUsername: "qa-user", qaPassword: "qa password", reason: "Reviewed correction" }
  });
});

it("labels each signature with the decision the server recorded: confirmed, rejected and replaced", async () => {
  vi.mocked(masterDataOptions.getOrganisms).mockResolvedValue([]);
  const base = { printedName: "Rowan Quinn", meaning: "IdentificationConfirmed" as const, meaningText: "I confirm this identification decision." };
  const signatures: IdentificationManifestation[] = [
    { ...base, signedAtUtc: "2026-11-11T13:15:00Z", signedAttemptVersion: 20, decision: "Confirm" },
    { ...base, printedName: "Dana Reed", signedAtUtc: "2026-11-11T14:00:00Z", signedAttemptVersion: 21, decision: "Reject" },
    { ...base, printedName: "Lee Hart", signedAtUtc: "2026-11-12T08:30:00Z", signedAttemptVersion: 22, decision: "ReplaceFinalIdentity" }
  ];
  vi.mocked(identificationService.listForLocation).mockResolvedValue([
    { ...isolate, finalAttemptId: 14, finalIdentitySignatures: signatures, finalIdentity: { choice: null, organismOrGenus: "Mapped genus" } }
  ]);
  renderRetention(<IsolatesPanel sampleLocationId={2} entered />, []);
  const meaning = "I confirm this identification decision.";
  expect(await screen.findByText(`Confirmed by Rowan Quinn, 2026-11-11T13:15:00.000Z (UTC), ${meaning}`)).toBeTruthy();
  expect(screen.getByText(`Rejected by Dana Reed, 2026-11-11T14:00:00.000Z (UTC), ${meaning}`)).toBeTruthy();
  expect(screen.getByText(`Replaced by Lee Hart, 2026-11-12T08:30:00.000Z (UTC), ${meaning}`)).toBeTruthy();
});

it("shows a voided isolate in the neutral tone with the Voided text, not the detected tone", async () => {
  vi.mocked(identificationService.listForLocation).mockResolvedValue([
    { ...isolate, voidedAtUtc: isolate.pickedAtUtc, voidReason: "Duplicate record" }
  ]);
  renderRetention(<IsolatesPanel sampleLocationId={2} entered />, []);
  const label = await screen.findByText("Voided: Duplicate record");
  const row = label.closest("tr");
  expect(row).toBeTruthy();
  // The status is carried by the text; the row colour is the neutral token, never the red "detected" one.
  const background = window.getComputedStyle(row as HTMLElement).backgroundColor;
  expect(background).toBe("rgb(238, 241, 244)");
});

it("shows the QA approval of an identification change with printed name, UTC time and meaning", async () => {
  const user = userEvent.setup();
  vi.mocked(masterDataOptions.getOrganisms).mockResolvedValue([]);
  vi.mocked(identificationService.listForLocation).mockResolvedValue([{ ...isolate, finalAttemptId: 13 }]);
  vi.mocked(identificationService.getIsolate).mockResolvedValue({
    isolate: { ...isolate, finalAttemptId: 13 }, attempts: [proposedAttempt],
    replacementContext: { signatureRequired: true, qaApprovalRequired: true, sampleVersion: 90, signatureMeaning: "Server meaning" },
    sampleQaApprovals: [{
      printedName: "Quinn QA", signedAtUtc: "2026-11-12T09:00:00Z", meaning: "ErpCorrectionApproved",
      meaningText: "QA approval of a correction", reason: "Reviewed correction"
    }]
  });
  renderRetention(<IsolatesPanel sampleLocationId={2} entered />, []);
  await user.click(await screen.findByRole("button", { name: isolate.number }));
  expect(await within(await screen.findByRole("dialog")).findByText(
    "QA approval by Quinn QA, 2026-11-12T09:00:00.000Z (UTC), QA approval of a correction. Reason: Reviewed correction"
  )).toBeTruthy();
});

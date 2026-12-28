import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../../routes/routes";
import { identificationService, type AttemptDto, type IdentificationQueueItem, type IsolateDetails } from "../../services/identificationService";
import { renderRetention } from "../retention/testFixtures";
import { SectionHeadQueuesPage } from "./SectionHeadQueuesPage";

vi.mock("../../services/identificationService", () => ({
  identificationService: {
    listQueue: vi.fn(), getIsolate: vi.fn(), confirm: vi.fn(), listThresholds: vi.fn(), listMappings: vi.fn(),
    map: vi.fn(), setThreshold: vi.fn(), deleteThreshold: vi.fn()
  }
}));
vi.mock("../../services/masterDataOptions", () => ({ masterDataOptions: { getOrganisms: vi.fn(async () => []) } }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

const meaning = "Server identification confirmation wording";

const queued: IdentificationQueueItem = {
  sampleId: 1, sampleVersion: 44, testOrderId: 7, sectionId: 8, isolateId: 8, isolateNumber: "ISO-001",
  attemptId: 14, method: "SimpleTests", reportedName: null, status: "AwaitingConfirmation", signatureMeaning: meaning, rejectSignatureMeaning: meaning
};

function attemptFixture(): AttemptDto {
  return {
    signatures: null, id: 14, isolateId: 8, method: "SimpleTests", reportedName: null, organismId: null, genusOnly: null,
    confidence: null, confidenceText: null, status: "AwaitingConfirmation", analystChoice: "MorphologyOnly",
    choiceReason: "Reviewed evidence", confirmedByUserId: null, confirmedAtUtc: null, recordedByUserId: 3,
    recordedAtUtc: "2026-11-11T12:00:00Z", rawSha256: null, ingestVersionId: null, entryReason: null,
    kit: null, vitek: null, simpleTests: [], appliedMinConfidence: null, chosenByUserId: 4, chosenGenus: null, version: 24
  };
}

function detailsFixture(replacementContext: IsolateDetails["replacementContext"], finalAttemptId: number | null = null): IsolateDetails {
  return {
    isolate: {
      id: 8, number: "ISO-001", testOrderId: 7, workflowStepResultId: null, sampleLocationId: 2,
      parentIsolateId: null, medium: null, plateRef: null, colonyDescription: "Recorded description",
      pickedByUserId: 3, pickedAtUtc: "2026-11-11T12:00:00Z", voidedAtUtc: null, voidedByUserId: null,
      voidReason: null, finalAttemptId, finalIdentity: null, finalIdentitySignatures: null, version: 42
    }, attempts: [attemptFixture()], replacementContext
  };
}

const noReplacement = { signatureRequired: false, qaApprovalRequired: false, sampleVersion: null, signatureMeaning: meaning };

it("opens the queued isolate and signs its choice using the server meaning and both versions", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.listQueue).mockResolvedValueOnce({ items: [queued], totalCount: 1 });
  vi.mocked(identificationService.getIsolate).mockResolvedValue(detailsFixture(noReplacement));
  vi.mocked(identificationService.confirm).mockResolvedValueOnce({ kind: "done", data: undefined });
  renderRetention(<SectionHeadQueuesPage />, [PERMISSIONS.IDENTIFICATION_CONFIRM]);
  await user.click(await screen.findByRole("button", { name: "ISO-001" }));
  const detail = await screen.findByRole("dialog");
  await within(detail).findByText("Reviewed evidence");
  await user.click(within(detail).getByRole("button", { name: "Confirm choice" }));
  expect(await screen.findByText(meaning)).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "Decision reason" }), "Reviewed the result");
  await user.type(screen.getByLabelText(/^Password/), "signing password");
  await user.click(screen.getByRole("button", { name: "Sign and confirm" }));
  expect(identificationService.confirm).toHaveBeenCalledWith(14, 42, {
    approve: true, password: "signing password", comment: "Reviewed the result", attemptVersion: 24, replacement: null
  });
});

async function openConfirmation(user: ReturnType<typeof userEvent.setup>, action: "Confirm choice" | "Reject choice") {
  await user.click(await screen.findByRole("button", { name: "ISO-001" }));
  const detail = await screen.findByRole("dialog");
  await within(detail).findByText("Reviewed evidence");
  await user.click(within(detail).getByRole("button", { name: action }));
}

it("rejects a choice with a reason, the signing password and both versions, without a replacement", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.listQueue).mockResolvedValueOnce({ items: [queued], totalCount: 1 });
  vi.mocked(identificationService.getIsolate).mockResolvedValue(detailsFixture(noReplacement));
  vi.mocked(identificationService.confirm).mockResolvedValueOnce({ kind: "done", data: undefined });
  renderRetention(<SectionHeadQueuesPage />, [PERMISSIONS.IDENTIFICATION_CONFIRM]);
  await openConfirmation(user, "Reject choice");
  await user.type(screen.getByRole("textbox", { name: "Decision reason" }), "Evidence does not support it");
  await user.type(screen.getByLabelText(/^Password/), "signing password");
  await user.click(screen.getByRole("button", { name: "Sign and reject" }));
  expect(identificationService.confirm).toHaveBeenCalledWith(14, 42, {
    approve: false, password: "signing password", comment: "Evidence does not support it", attemptVersion: 24, replacement: null
  });
});

it("submits replacement with own Section Head signature only and shows Sent for signature on 202 Waiting", async () => {
  const user = userEvent.setup();
  localStorage.setItem("microlims_username", "head.user");
  vi.mocked(identificationService.listQueue).mockResolvedValueOnce({ items: [queued], totalCount: 1 });
  vi.mocked(identificationService.getIsolate).mockResolvedValue(detailsFixture(
    { signatureRequired: true, qaApprovalRequired: true, sampleVersion: 91, signatureMeaning: meaning }, 13));
  vi.mocked(identificationService.confirm).mockResolvedValueOnce({
    kind: "waiting",
    requestId: 88,
    deliveryWarning: "Message 2 may already have been sent.",
    request: {
      id: 88, version: 1, kind: "IdentificationReplacement", status: "Waiting", requiredSigner: "Qa"
    } as import("../../services/signatureRequestService").SignatureRequestDto
  });
  renderRetention(<SectionHeadQueuesPage />, [PERMISSIONS.IDENTIFICATION_CONFIRM]);
  await openConfirmation(user, "Confirm choice");
  expect(await screen.findByText(/QA approval is required\. Nothing changes until QA signs on their own screen\./)).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "QA approval reason" })).toBeNull();
  expect(screen.queryByLabelText(/^Second signer password/)).toBeNull();
  await user.type(screen.getByRole("textbox", { name: "Decision reason" }), "Newer evidence");
  await user.type(screen.getByLabelText(/^Password/), "head password");
  await user.click(screen.getByRole("button", { name: "Sign and send to QA" }));
  expect(identificationService.confirm).toHaveBeenCalledTimes(1);
  expect(identificationService.confirm).toHaveBeenCalledWith(14, 42, {
    approve: true, password: "head password", comment: null, attemptVersion: 24,
    replacement: {
      sectionHeadUsername: "head.user", password: "head password", reason: "Newer evidence", sampleVersion: 91
    }
  });
  expect(await screen.findByText(/Sent for signature\. Nothing has changed yet\./)).toBeTruthy();
  expect(screen.getByText("Message 2 may already have been sent.")).toBeTruthy();
});

it("sends expectedMeaning when server provides signatureMeaningCode on identity replacement", async () => {
  const user = userEvent.setup();
  localStorage.setItem("microlims_username", "head.user");
  vi.mocked(identificationService.listQueue).mockResolvedValueOnce({ items: [queued], totalCount: 1 });
  vi.mocked(identificationService.getIsolate).mockResolvedValue(detailsFixture(
    {
      signatureRequired: true,
      qaApprovalRequired: true,
      sampleVersion: 91,
      signatureMeaningCode: "IdentificationReplacementRequested",
      signatureMeaning: "I request replacing the final identity of this isolate. It takes effect only after QA signs."
    },
    13
  ));
  vi.mocked(identificationService.confirm).mockResolvedValueOnce({
    kind: "waiting",
    requestId: 89,
    deliveryWarning: null,
    request: {
      id: 89, version: 1, kind: "IdentificationReplacement", status: "Waiting", requiredSigner: "Qa"
    } as import("../../services/signatureRequestService").SignatureRequestDto
  });
  renderRetention(<SectionHeadQueuesPage />, [PERMISSIONS.IDENTIFICATION_CONFIRM]);
  await openConfirmation(user, "Confirm choice");
  expect(await screen.findByText("I request replacing the final identity of this isolate. It takes effect only after QA signs.")).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "Decision reason" }), "Newer evidence");
  await user.type(screen.getByLabelText(/^Password/), "head password");
  await user.click(screen.getByRole("button", { name: "Sign and send to QA" }));
  expect(identificationService.confirm).toHaveBeenCalledWith(14, 42, {
    approve: true, password: "head password", comment: null, attemptVersion: 24,
    replacement: {
      sectionHeadUsername: "head.user", password: "head password", reason: "Newer evidence", sampleVersion: 91
    },
    expectedMeaning: "IdentificationReplacementRequested"
  });
});

it("disables Confirm and Reject and shows the reason while a replacement request waits for QA", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.listQueue).mockResolvedValueOnce({ items: [queued], totalCount: 1 });
  vi.mocked(identificationService.getIsolate).mockResolvedValue({
    ...detailsFixture({ signatureRequired: true, qaApprovalRequired: true, sampleVersion: 91, signatureMeaning: meaning }, 13),
    waitingRequests: [
      {
        requestId: 90,
        kind: "IdentificationReplacement",
        requestedByUserId: 7,
        requestedBy: "Head One",
        requestedAtUtc: "2026-12-26T10:00:00Z",
        entityType: "IdentificationAttempt",
        entityId: 14
      }
    ]
  });
  renderRetention(<SectionHeadQueuesPage />, [PERMISSIONS.IDENTIFICATION_CONFIRM]);
  await user.click(await screen.findByRole("button", { name: "ISO-001" }));
  expect((await screen.findByRole("button", { name: "Confirm choice" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Reject choice" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/Confirm and Reject are unavailable while a replacement request is waiting for QA\./)).toBeTruthy();
  expect(screen.getByText(/Replace final identity requested by Head One/)).toBeTruthy();
});

it("saves a name mapping, shows the mapped organism by name, and saves and deletes thresholds", async () => {
  const user = userEvent.setup();
  vi.mocked(identificationService.listQueue).mockResolvedValue({ items: [{
    ...queued, attemptId: 15, method: "Vitek2", reportedName: "Reported organism", status: "HeldUnmapped"
  }], totalCount: 1 });
  vi.mocked(identificationService.listThresholds).mockResolvedValue({ items: [{ id: 5, method: "ManualKit", cardType: null, minConfidence: 80 }], totalCount: 1 });
  vi.mocked(identificationService.listMappings).mockResolvedValue({ items: [{
    id: 3, method: "Vitek2", reportedName: "Known name", organismId: 21, genusOnly: null, organismName: "Mapped species"
  }], totalCount: 1 });
  vi.mocked(identificationService.map).mockResolvedValue({
    id: 4, method: "Vitek2", reportedName: "Reported organism", organismId: null, genusOnly: "Mapped genus"
  });
  vi.mocked(identificationService.setThreshold).mockResolvedValue({ id: 6, method: "ManualKit", cardType: null, minConfidence: 91 });
  vi.mocked(identificationService.deleteThreshold).mockResolvedValue({ data: null, status: 204, statusText: "No Content", headers: {}, config: { headers: {} as never } });
  renderRetention(<SectionHeadQueuesPage />, [PERMISSIONS.IDENTIFICATION_CONFIGURE]);

  // The mapping table shows the organism's name, never its numeric id.
  expect(await screen.findByText("Mapped species")).toBeTruthy();
  expect(screen.queryByText("21")).toBeNull();

  const rows = await screen.findAllByRole("button", { name: /row actions/i });
  await user.click(rows[0]);
  await user.click(await screen.findByRole("menuitem", { name: "Map reported name" }));
  await user.type(await screen.findByRole("textbox", { name: "Genus" }), "Mapped genus");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(identificationService.map).toHaveBeenCalledWith({
    method: "Vitek2", reportedName: "Reported organism", organismId: null, genusOnly: "Mapped genus"
  });
  expect(await screen.findByText("Mapping saved for Reported organism.")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Add threshold" }));
  await user.type(await screen.findByRole("spinbutton", { name: "Applied confidence threshold" }), "91");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(identificationService.setThreshold).toHaveBeenCalledWith({ method: "ManualKit", cardType: null, minConfidence: 91 });

  const thresholdRow = (await screen.findByRole("cell", { name: "80" })).closest("tr");
  expect(thresholdRow).toBeTruthy();
  await user.click(within(thresholdRow as HTMLElement).getByRole("button", { name: /row actions/i }));
  await user.click(await screen.findByRole("menuitem", { name: "Delete threshold" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete threshold" }));
  expect(identificationService.deleteThreshold).toHaveBeenCalledWith(5);
});

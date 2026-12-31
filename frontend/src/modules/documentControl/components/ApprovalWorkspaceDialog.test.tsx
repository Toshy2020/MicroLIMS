import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { actionAvailabilityService } from "../../../services/actionAvailabilityService";
import { documentApprovalService } from "../services/documentApprovalService";
import type { ApprovalDossierDto } from "../types/documentControlTypes";
import { i18n } from "../../../i18n";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { ApprovalWorkspaceDialog } from "./ApprovalWorkspaceDialog";

// Network boundaries only.
vi.mock("../../../services/actionAvailabilityService", () => ({
  actionAvailabilityService: { get: vi.fn() }
}));
vi.mock("../services/documentApprovalService", () => ({
  documentApprovalService: {
    getApprovalDossier: vi.fn(),
    executeApprovalDecision: vi.fn(),
    signApproval: vi.fn()
  }
}));

function dossier(over: Partial<ApprovalDossierDto["readiness"]> = {}): ApprovalDossierDto {
  return {
    task: {
      id: 5,
      documentRevisionId: 31,
      documentMasterId: 8,
      assignedApproverFullName: "Section Head",
      assignedApproverUsername: "sh",
      status: "Pending",
      version: 3,
      submissionNotes: null,
      targetEffectiveDate: null
    },
    revision: { id: 31, revisionNumber: "2" },
    master: { id: 8, companyDocumentCode: "SOP-001", title: "Sampling" },
    controlledPdf: null,
    changeItems: [],
    impactAssessment: null,
    reviewHistory: [],
    readiness: {
      isReady: true,
      validationErrors: [],
      requiresElectronicSignature: true,
      hasActiveControlledPdf: true,
      isTechnicalReviewCompleted: true,
      areMandatoryFindingsResolved: true,
      isImpactAssessmentCompleted: true,
      areChangeItemsAddressed: true,
      isSegregationOfDutiesSatisfied: true,
      ...over
    },
    activeSignature: null
  } as unknown as ApprovalDossierDto;
}

const choice = (name: string) => screen.findByRole("radio", { name });

function mount() {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <ApprovalWorkspaceDialog open approvalTaskId={5} currentUserId={9} onClose={vi.fn()} onDecisionExecuted={vi.fn()} />
      </AuthProvider>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.mocked(actionAvailabilityService.get).mockReset();
  vi.mocked(documentApprovalService.getApprovalDossier).mockReset();
  vi.mocked(documentApprovalService.executeApprovalDecision).mockReset();
});
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

describe("ApprovalWorkspaceDialog gated approval", () => {
  it("the author sees Approve revision refused with the server's sentence", async () => {
    const sentence = "You authored this revision, so you cannot approve it.";
    vi.mocked(documentApprovalService.getApprovalDossier).mockResolvedValue(dossier({ isSegregationOfDutiesSatisfied: false, isReady: false }));
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([{ action: "document.approve", allowed: false, reason: sentence }]);
    const user = userEvent.setup();
    mount();

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(actionAvailabilityService.get).toHaveBeenCalledWith("document-revision", 31, undefined, expect.any(AbortSignal));
    const approve = screen.getByRole("radio", { name: "Approve revision" });
    expect(approve.getAttribute("aria-disabled")).toBe("true");
    await user.click(approve);
    // No decision was chosen, so there is nothing to send.
    expect(screen.queryByRole("button", { name: /Sign and approve/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Choose a decision" })).toHaveProperty("disabled", true);
  });

  it("when allowed, Approve revision can be chosen even though the local readiness flag is off", async () => {
    vi.mocked(documentApprovalService.getApprovalDossier).mockResolvedValue(dossier({ isReady: false }));
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([{ action: "document.approve", allowed: true, reason: null }]);
    const user = userEvent.setup();
    mount();

    await user.click(await choice("Approve revision"));
    expect(await screen.findByRole("button", { name: /Sign and approve/ })).toBeTruthy();
  });

  it("return for correction keeps its request payload", async () => {
    vi.mocked(documentApprovalService.getApprovalDossier).mockResolvedValue(dossier());
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([{ action: "document.approve", allowed: true, reason: null }]);
    vi.mocked(documentApprovalService.executeApprovalDecision).mockResolvedValue(dossier().task);
    const user = userEvent.setup();
    mount();

    await user.click(await choice("Return for correction"));
    await user.type(await screen.findByLabelText(/Mandatory Reason for Return/), "Section 3 is unclear.");
    await user.click(screen.getByRole("button", { name: "Return for correction" }));
    await waitFor(() => expect(documentApprovalService.executeApprovalDecision).toHaveBeenCalledWith(5, {
      decision: "ReturnForCorrection",
      decisionNotes: "Section 3 is unclear.",
      effectiveDate: undefined
    }, 3));
  });

  it("an obsolescence request says so, never offers Return or Decline, and keeps in use only with a reason", async () => {
    const base = dossier();
    // Recognised by the task's purpose, not by words in the submission notes.
    vi.mocked(documentApprovalService.getApprovalDossier).mockResolvedValue({ ...base, task: { ...base.task, purpose: "Obsolescence" } });
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([{ action: "document.approve", allowed: true, reason: null }]);
    vi.mocked(documentApprovalService.executeApprovalDecision).mockResolvedValue(base.task);
    const user = userEvent.setup();
    mount();

    await user.click(await choice("Keep in use"));
    expect(screen.queryByRole("radio", { name: "Return for correction" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Decline and cancel" })).toBeNull();
    const confirm = () => screen.getByRole("button", { name: "Keep in use" });
    expect(confirm()).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText(/Reason for keeping the document in use/), "Still needed in QC.");
    await user.click(confirm());
    await waitFor(() => expect(documentApprovalService.executeApprovalDecision).toHaveBeenCalledWith(5, {
      decision: "KeepInUse",
      decisionNotes: "Still needed in QC.",
      effectiveDate: undefined
    }, 3));
  });

  it("names the assigned approver in a note only when the signing user is someone else", async () => {
    const actorId = 12;
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([{ action: "document.approve", allowed: true, reason: null }]);
    const withAssigned = (assignedApproverUserId: number) => {
      const d = dossier();
      return { ...d, task: { ...d.task, assignedApproverUserId } } as ApprovalDossierDto;
    };
    const openSignature = async () => {
      const user = userEvent.setup();
      mount();
        await user.click(await choice("Approve revision"));
      await user.click(await screen.findByRole("button", { name: /Sign and approve/ }));
      await screen.findByRole("dialog", { name: /Electronic Signature/i });
    };

    // The authenticated actor (12) is the assigned approver: no note, even though the prop id differs (9).
    signInForTest(actorId);
    vi.mocked(documentApprovalService.getApprovalDossier).mockResolvedValue(withAssigned(actorId));
    await openSignature();
    expect(screen.queryByRole("note")).toBeNull();
    cleanup();

    // Someone else is assigned (the prop user 9): the note names them.
    vi.mocked(documentApprovalService.getApprovalDossier).mockResolvedValue(withAssigned(9));
    await openSignature();
    const note = screen.getByRole("note");
    expect(note.textContent).toContain("Section Head (sh)");
  });

  it("renders the window title and choices in Arabic when Arabic is active", async () => {
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["documentControl"]);
    vi.mocked(documentApprovalService.getApprovalDossier).mockResolvedValue(dossier());
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([{ action: "document.approve", allowed: true, reason: null }]);

    mount();

    expect(await screen.findByText(/مساحة عمل الاعتماد/)).toBeTruthy();
    expect(screen.getByRole("radio", { name: "اعتماد الإصدار" })).toBeTruthy();
  });
});

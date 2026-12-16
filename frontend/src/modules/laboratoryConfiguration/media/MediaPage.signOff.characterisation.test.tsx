import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { resetUiStateCache } from "../../../hooks/useUiState";
import { PERMISSIONS } from "../../../routes/routes";
import type { ActionAvailabilityDto } from "../../../services/actionAvailabilityService";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { MediaLot } from "../mediaEvaluation/types/mediaEvaluationTypes";
import type { MediaSummary } from "./types/mediaSummaryTypes";
import { MediaPage } from "./MediaPage";

interface CapturedRequest {
  method: string | undefined;
  url: string | undefined;
  headers: Record<string, unknown>;
  body: unknown;
}

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  resetUiStateCache();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const DEHYDRATED_MATERIAL = {
  id: 301,
  materialName: "Tryptic Soy Agar Powder",
  batchNumber: "OX-2601",
  manufacturerName: "Oxoid"
};

function makeLot(id: number, over: Partial<MediaLot> = {}): MediaLot {
  return {
    id,
    materialId: 301,
    material: DEHYDRATED_MATERIAL as unknown as MediaLot["material"],
    lotNumber: `ML-${id}`,
    manufacturerLot: "OX-2601",
    manufacturerName: "Oxoid",
    totalWeight: 40,
    totalVolume: "1000 mL",
    autoclaveEquipmentId: 41,
    autoclaveProgram: "STD-121",
    loadType: "Liquids",
    temperature: 121,
    cycleTime: 15,
    cycleNumber: 3,
    ph: 7.3,
    expiryDate: "2027-06-30T00:00:00Z",
    preparedAt: "2026-11-13T08:00:00Z",
    preparedByUserId: 1,
    status: "Prepared",
    approvalStatus: "PendingReview",
    approvedByUserId: null,
    approvedAt: null,
    isReleasedForUse: false,
    ...over
  };
}

function makeSummary(lot: MediaLot): MediaSummary {
  return {
    mediaId: lot.id,
    lotNumber: lot.lotNumber,
    mediaClass: "Agar",
    materialName: DEHYDRATED_MATERIAL.materialName,
    manufacturerName: DEHYDRATED_MATERIAL.manufacturerName,
    manufacturerLot: lot.manufacturerLot,
    totalWeight: lot.totalWeight,
    totalVolume: lot.totalVolume,
    autoclaveName: "Autoclave A",
    autoclaveProgram: lot.autoclaveProgram,
    loadType: lot.loadType,
    temperature: lot.temperature,
    cycleTime: lot.cycleTime,
    cycleNumber: lot.cycleNumber,
    ph: lot.ph,
    expiryDate: lot.expiryDate,
    preparedAt: lot.preparedAt,
    preparedByName: "Prep Analyst",
    status: lot.status,
    approvalStatus: lot.approvalStatus,
    approvedByName: null,
    approvedAt: lot.approvedAt,
    isReleasedForUse: lot.isReleasedForUse,
    additives: [],
    evaluation: null,
    signatures: [],
    timeline: []
  };
}

const DEFAULT_MEANINGS = {
  Approved: "Catalogue statement for releasing a media lot.",
  Rejected: "Catalogue statement for rejecting a media lot."
};

const UNAVAILABLE_MEANING =
  "The recorded signature statement is unavailable. Close and reload before signing.";

const STANDARD_HEADERS = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

interface MountOptions {
  lotId: number;
  lot?: Partial<MediaLot>;
  awaitingApproval?: boolean;
  permissions?: string[];
  availability?: ActionAvailabilityDto[];
  meanings?: Partial<typeof DEFAULT_MEANINGS>;
  deferMeanings?: boolean;
}

function mountMediaPage({
  lotId,
  lot,
  awaitingApproval = true,
  permissions = [PERMISSIONS.MEDIA_PREPARE, PERMISSIONS.MEDIA_RELEASE],
  availability = [{ action: "media.release", allowed: true }],
  meanings = DEFAULT_MEANINGS,
  deferMeanings = false
}: MountOptions) {
  let serverLot = makeLot(lotId, lot);
  let awaitingQueue: Array<{ id: number }> = awaitingApproval ? [{ id: lotId }] : [];
  let availabilityReads = 0;
  let summaryReads = 0;
  let meaningsReads = 0;

  const requests: CapturedRequest[] = [];
  const writes: Array<(status: number, body?: object, nextLot?: Partial<MediaLot>) => void> = [];
  const resolveMeanings: Array<() => void> = [];

  apiClient.defaults.adapter = (config) => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });

    const url = config.url ?? "";

    // Background read/convenience endpoints outside the release write under test.
    if (config.method === "post" && url === "/labels/status") {
      return Promise.resolve(reply(200, { data: [] }));
    }
    if (config.method === "post" && url === "/me/recent") {
      return Promise.resolve(reply(200, { data: null }));
    }

    if (config.method !== "get") {
      requests.push({
        method: config.method,
        url,
        headers: { ...config.headers.toJSON() },
        body: config.data ? JSON.parse(String(config.data)) : undefined
      });
      return new Promise((resolve, reject) => {
        writes.push((status, body = {}, nextLot) => {
          if (status < 400 && nextLot) {
            serverLot = { ...serverLot, ...nextLot };
            awaitingQueue = [];
          }
          const response = reply(status, body);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        });
      });
    }

    if (url === `/actions/media/${lotId}`) {
      availabilityReads += 1;
      return Promise.resolve(reply(200, { data: availability }));
    }
    if (url === `/media/${lotId}/summary`) {
      summaryReads += 1;
      return Promise.resolve(reply(200, { data: makeSummary(serverLot) }));
    }
    if (url === "/signature-meanings") {
      meaningsReads += 1;
      if (deferMeanings) {
        return new Promise((resolve) => {
          resolveMeanings.push(() => resolve(reply(200, { data: meanings })));
        });
      }
      return Promise.resolve(reply(200, { data: meanings }));
    }

    const reads: Record<string, unknown> = {
      "/media": [serverLot],
      "/media/awaiting-approval": awaitingQueue,
      "/media-evaluations": [],
      "/inventory/materials": [DEHYDRATED_MATERIAL],
      "/table-views": [],
      "/me/ui-state": {},
      "/sample-preparation/where-used": []
    };

    if (!(url in reads)) {
      throw new Error(`Unexpected GET ${url}`);
    }
    return Promise.resolve(reply(200, { data: reads[url] }));
  };

  signInForTest(7);
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Nadia Head");
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));

  const user = vi.isFakeTimers()
    ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    : userEvent.setup();

  render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <MediaPage />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );

  return {
    user,
    requests,
    writes,
    resolveMeanings,
    getAvailabilityReads: () => availabilityReads,
    getSummaryReads: () => summaryReads,
    getMeaningsReads: () => meaningsReads
  };
}

function useRefusalClock() {
  vi.useFakeTimers();
  vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
}

async function advancePastDismissal() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
}

async function waitForLoadedLot(lotId: number) {
  expect(await screen.findByText(`ML-${lotId}`)).toBeTruthy();
}

function lotRow(lotId: number): HTMLElement {
  const table = screen.getByRole("table", { hidden: true });
  const row = within(table)
    .getAllByRole("row", { hidden: true })
    .find((r) => within(r).queryByText(new RegExp(`ML-${lotId}\\b`)));
  if (!row) throw new Error(`Missing table row for ML-${lotId}`);
  return row;
}

function workspaceHeader(lotId: number): HTMLElement {
  const heading = screen.getByText(`ML-${lotId}`);
  if (!heading.parentElement) throw new Error(`Missing workspace header for ML-${lotId}`);
  return heading.parentElement;
}

const RELEASE_CASES = [
  {
    entry: "row menu" as const,
    action: "release" as const,
    lotId: 201,
    menuOrButton: "Release lot",
    approved: true,
    meaning: DEFAULT_MEANINGS.Approved,
    context: "I am releasing media lot ML-201 for use in routine testing.",
    successAlert: "Media lot ML-201 released for use.",
    nextLot: { status: "Active", approvalStatus: "Approved", isReleasedForUse: true } satisfies Partial<MediaLot>,
    nextBadge: "Released"
  },
  {
    entry: "row menu" as const,
    action: "reject" as const,
    lotId: 202,
    menuOrButton: "Reject lot",
    approved: false,
    meaning: DEFAULT_MEANINGS.Rejected,
    context: "I am rejecting media lot ML-202.",
    successAlert: "Media lot ML-202 rejected.",
    nextLot: { status: "QuarantineFailed", approvalStatus: "Rejected", isReleasedForUse: false } satisfies Partial<MediaLot>,
    nextBadge: "Rejected"
  },
  {
    entry: "workspace" as const,
    action: "release" as const,
    lotId: 203,
    menuOrButton: "Release Lot",
    approved: true,
    meaning: DEFAULT_MEANINGS.Approved,
    context: "I am releasing media lot ML-203 for use in routine testing.",
    successAlert: "Media lot ML-203 released for use.",
    nextLot: { status: "Active", approvalStatus: "Approved", isReleasedForUse: true } satisfies Partial<MediaLot>,
    nextBadge: "Released"
  },
  {
    entry: "workspace" as const,
    action: "reject" as const,
    lotId: 204,
    menuOrButton: "Reject Lot",
    approved: false,
    meaning: DEFAULT_MEANINGS.Rejected,
    context: "I am rejecting media lot ML-204.",
    successAlert: "Media lot ML-204 rejected.",
    nextLot: { status: "QuarantineFailed", approvalStatus: "Rejected", isReleasedForUse: false } satisfies Partial<MediaLot>,
    nextBadge: "Rejected"
  }
];

describe("MediaPage media lot release and reject sign-off (row 34)", () => {
  it.each(RELEASE_CASES)(
    "$entry $action pins exact request (GMP RISK (pinned): no If-Match), meaning, pending state, and server-returned status",
    async (c) => {
      const { user, requests, writes, getAvailabilityReads, getSummaryReads } = mountMediaPage({
        lotId: c.lotId
      });
      await waitForLoadedLot(c.lotId);

      if (c.entry === "row menu") {
        await user.click(screen.getByRole("button", { name: `Row actions for ${c.lotId}` }));
        await waitFor(() => expect(getAvailabilityReads()).toBe(1));
        await user.click(await screen.findByRole("menuitem", { name: c.menuOrButton }));
      } else {
        await user.click(screen.getByText(`ML-${c.lotId}`));
        await waitFor(() => expect(getSummaryReads()).toBe(1));
        await waitFor(() => expect(getAvailabilityReads()).toBe(1));
        await user.click(screen.getByRole("button", { name: c.menuOrButton }));
      }

      const dialog = await screen.findByRole("dialog", { name: "Electronic Signature" });
      const modal = within(dialog);
      await waitFor(() => expect(modal.getByRole("alert").textContent).toBe(c.meaning));
      expect(modal.getByText(c.context).closest('[role="alert"]')).toBeNull();
      expect(modal.getByText("Nadia Head")).toBeTruthy();
      expect(modal.getByText("Section Head")).toBeTruthy();
      // N1: MediaPage release SignatureDialog has no comment field.
      expect(modal.queryByRole("textbox", { name: /Comment/i })).toBeNull();

      await user.type(modal.getByLabelText(/^Password/), "head-pass");
      await user.click(modal.getByRole("button", { name: "Sign" }));

      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests[0]).toStrictEqual({
        method: "post",
        url: `/media/${c.lotId}/release`,
        headers: STANDARD_HEADERS,
        body: { password: "head-pass", approved: c.approved }
      });
      // GMP RISK (pinned): POST /media/{id}/release omits If-Match concurrency precondition.
      expect(requests[0].headers["If-Match"]).toBeUndefined();

      // Pending state: no optimistic close, no optimistic status change, submit disabled.
      expect(screen.getByRole("dialog", { name: "Electronic Signature" })).toBeTruthy();
      expect(modal.getByRole("button", { name: "Signing..." })).toHaveProperty("disabled", true);
      expect(screen.queryByText(c.successAlert)).toBeNull();
      expect(within(lotRow(c.lotId)).getByText("Awaiting Approval")).toBeTruthy();
      if (c.entry === "workspace") {
        expect(within(workspaceHeader(c.lotId)).getByText("Awaiting Approval")).toBeTruthy();
      }

      writes[0](200, { data: { id: c.lotId, ...c.nextLot } }, c.nextLot);

      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull()
      );
      expect((await screen.findByRole("alert")).textContent).toContain(c.successAlert);
      await waitFor(() => {
        const row = lotRow(c.lotId);
        expect(within(row).getByText(c.nextBadge)).toBeTruthy();
        expect(within(row).queryByText("Awaiting Approval")).toBeNull();
        if (c.entry === "workspace") {
          const header = workspaceHeader(c.lotId);
          expect(within(header).getByText(c.nextBadge)).toBeTruthy();
          expect(within(header).queryByText("Awaiting Approval")).toBeNull();
        }
      });
      expect(requests).toHaveLength(1);
    }
  );

  it.each([
    { entry: "row menu" as const, lotId: 205 },
    { entry: "workspace" as const, lotId: 206 }
  ])(
    "pins release gate refusal from GET /actions/media/{id} and GMP RISK (pinned): Reject ignores the availability answer ($entry)",
    async ({ entry, lotId }) => {
      const reason = "You cannot approve a media lot you prepared or evaluated.";
      const { user, requests, getAvailabilityReads, getSummaryReads } = mountMediaPage({
        lotId,
        availability: [{ action: "media.release", allowed: false, reason }]
      });
      await waitForLoadedLot(lotId);

      if (entry === "row menu") {
        await user.click(screen.getByRole("button", { name: `Row actions for ${lotId}` }));
        await waitFor(() => expect(getAvailabilityReads()).toBe(1));

        const releaseItem = await screen.findByRole("menuitem", { name: /Release lot/ });
        expect(releaseItem.getAttribute("aria-disabled")).toBe("true");
        expect(document.getElementById(releaseItem.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
          reason
        );
        await user.click(releaseItem);
        expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
        expect(requests).toEqual([]);

        // GMP RISK (pinned): Reject row action checks Awaiting Approval + MEDIA_RELEASE, but ignores the availability answer.
        const rejectItem = screen.getByRole("menuitem", { name: "Reject lot" });
        expect(rejectItem.getAttribute("aria-disabled")).toBeNull();
        await user.click(rejectItem);
      } else {
        await user.click(screen.getByText(`ML-${lotId}`));
        await waitFor(() => expect(getSummaryReads()).toBe(1));
        await waitFor(() => expect(getAvailabilityReads()).toBe(1));

        const releaseBtn = screen.getByRole("button", { name: "Release Lot" });
        expect(releaseBtn.getAttribute("aria-disabled")).toBe("true");
        expect(document.getElementById(releaseBtn.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
          reason
        );
        await user.click(releaseBtn);
        expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
        expect(requests).toEqual([]);

        // GMP RISK (pinned): Reject workspace button checks Awaiting Approval + MEDIA_RELEASE, but ignores the availability answer.
        const rejectBtn = screen.getByRole("button", { name: "Reject Lot" });
        expect(rejectBtn.getAttribute("aria-disabled")).toBeNull();
        await user.click(rejectBtn);
      }

      const dialog = await screen.findByRole("dialog", { name: "Electronic Signature" });
      await waitFor(() =>
        expect(within(dialog).getByRole("alert").textContent).toBe(DEFAULT_MEANINGS.Rejected)
      );
      expect(requests).toEqual([]);
    }
  );

  it("hides Release and Reject on a decided lot in both row menu and workspace", async () => {
    const lotId = 211;
    const { user, requests, getAvailabilityReads, getSummaryReads } = mountMediaPage({
      lotId,
      lot: { status: "Active", approvalStatus: "Approved", isReleasedForUse: true },
      awaitingApproval: false
    });
    await waitForLoadedLot(lotId);
    expect(within(lotRow(lotId)).getByText("Released")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: `Row actions for ${lotId}` }));
    await waitFor(() => expect(getAvailabilityReads()).toBe(1));
    expect(await screen.findByRole("menuitem", { name: "View lot record (printable)" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /Release lot/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /Reject lot/ })).toBeNull();

    await user.keyboard("{Escape}");
    await user.click(screen.getByText(`ML-${lotId}`));
    await waitFor(() => expect(getSummaryReads()).toBe(1));
    expect(within(workspaceHeader(lotId)).getByText("Released")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Release Lot" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject Lot" })).toBeNull();
    expect(requests).toEqual([]);
  });

  it("without MEDIA_RELEASE, Release is server-gated (aria-disabled with reason) while Reject is hidden", async () => {
    const lotId = 207;
    const roleReason = "Your role does not include this action.";
    const { user, requests, getAvailabilityReads, getSummaryReads } = mountMediaPage({
      lotId,
      permissions: [PERMISSIONS.MEDIA_PREPARE],
      availability: [{ action: "media.release", allowed: false, reason: roleReason }]
    });
    await waitForLoadedLot(lotId);

    await user.click(screen.getByRole("button", { name: `Row actions for ${lotId}` }));
    await waitFor(() => expect(getAvailabilityReads()).toBe(1));
    const releaseItem = await screen.findByRole("menuitem", { name: /Release lot/ });
    expect(releaseItem.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(releaseItem.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      roleReason
    );
    expect(screen.queryByRole("menuitem", { name: "Reject lot" })).toBeNull();
    await user.click(releaseItem);
    expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
    expect(requests).toEqual([]);

    await user.keyboard("{Escape}");
    await user.click(screen.getByText(`ML-${lotId}`));
    await waitFor(() => expect(getSummaryReads()).toBe(1));
    await waitFor(() => expect(getAvailabilityReads()).toBe(2));
    const releaseBtn = screen.getByRole("button", { name: "Release Lot" });
    expect(releaseBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(releaseBtn.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      roleReason
    );
    expect(screen.queryByRole("button", { name: "Reject Lot" })).toBeNull();
    await user.click(releaseBtn);
    expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
    expect(requests).toEqual([]);
  });

  it.each([
    {
      label: "own prepared/evaluated lot",
      lotId: 208,
      status: 400,
      errorDetails: [
        {
          code: "Media.CannotApproveOwnLot",
          message: "You cannot approve a media lot you prepared or evaluated."
        }
      ],
      refusalText: "You cannot approve a media lot you prepared or evaluated."
    },
    {
      label: "non-conforming evaluation",
      lotId: 209,
      status: 400,
      errorDetails: undefined,
      refusalText: "Media lot ML-209's evaluation did not conform - it cannot be released."
    }
  ])(
    "GMP DEFECT (pinned): on $label refusal, dialog stays open with cleared password and no in-dialog error while refusal shows in page Alert behind modal",
    async ({ lotId, status, errorDetails, refusalText }) => {
      useRefusalClock();
      const { user, requests, writes, getAvailabilityReads } = mountMediaPage({ lotId });
      await waitForLoadedLot(lotId);

      await user.click(screen.getByRole("button", { name: `Row actions for ${lotId}` }));
      await waitFor(() => expect(getAvailabilityReads()).toBe(1));
      await user.click(await screen.findByRole("menuitem", { name: "Release lot" }));

      const dialog = await screen.findByRole("dialog", { name: "Electronic Signature" });
      const modal = within(dialog);
      await waitFor(() =>
        expect(modal.getByRole("alert").textContent).toBe(DEFAULT_MEANINGS.Approved)
      );

      const passwordInput = modal.getByLabelText(/^Password/) as HTMLInputElement;
      await user.type(passwordInput, "head-pass");
      await user.click(modal.getByRole("button", { name: "Sign" }));
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests[0]).toStrictEqual({
        method: "post",
        url: `/media/${lotId}/release`,
        headers: STANDARD_HEADERS,
        body: { password: "head-pass", approved: true }
      });

      writes[0](status, {
        success: false,
        message: refusalText,
        ...(errorDetails ? { errorDetails } : {})
      });

      const getDialog = () => screen.getByRole("dialog", { name: "Electronic Signature" });
      // Wait until the dialog button returns from "Signing..." to "Sign".
      await waitFor(() =>
        expect(within(getDialog()).getByRole("button", { name: "Sign" })).toBeTruthy()
      );

      // GMP DEFECT (pinned): confirmDecision swallows the error; dialog stays open,
      // password is cleared, no error alert appears inside the dialog, and the refusal
      // appears in the background page Alert behind the modal.
      const afterRefusal = getDialog();
      const afterModal = within(afterRefusal);
      expect((afterModal.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
      const dialogAlerts = afterModal.getAllByRole("alert");
      expect(dialogAlerts).toHaveLength(1);
      expect(dialogAlerts[0].textContent).toBe(DEFAULT_MEANINGS.Approved);

      const pageAlert = screen.getByText(refusalText).closest('[role="alert"]');
      expect(pageAlert).toBeTruthy();
      expect(afterRefusal.contains(pageAlert)).toBe(false);

      await advancePastDismissal();

      // Re-query after advancing past dismissal interval: password stays cleared,
      // refusal stays visible only behind the modal, and lot remains Awaiting Approval.
      const afterAdvance = getDialog();
      const afterAdvanceModal = within(afterAdvance);
      expect((afterAdvanceModal.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
      const alertsAfterAdvance = afterAdvanceModal.getAllByRole("alert");
      expect(alertsAfterAdvance).toHaveLength(1);
      expect(alertsAfterAdvance[0].textContent).toBe(DEFAULT_MEANINGS.Approved);

      const pageAlertAfterAdvance = screen.getByText(refusalText).closest('[role="alert"]');
      expect(pageAlertAfterAdvance).toBeTruthy();
      expect(afterAdvance.contains(pageAlertAfterAdvance)).toBe(false);
      expect(within(lotRow(lotId)).getByText("Awaiting Approval")).toBeTruthy();
      expect(requests).toHaveLength(1);
    }
  );

  it("blocks release signing when the server Approved signature meaning is blank", async () => {
    const lotId = 210;
    const { user, requests, getAvailabilityReads, getMeaningsReads, resolveMeanings } = mountMediaPage({
      lotId,
      meanings: { Approved: "   ", Rejected: DEFAULT_MEANINGS.Rejected },
      deferMeanings: true
    });
    await waitForLoadedLot(lotId);

    await user.click(screen.getByRole("button", { name: `Row actions for ${lotId}` }));
    await waitFor(() => expect(getAvailabilityReads()).toBe(1));
    await user.click(await screen.findByRole("menuitem", { name: "Release lot" }));

    const dialog = await screen.findByRole("dialog", { name: "Electronic Signature" });
    const modal = within(dialog);
    await waitFor(() => expect(getMeaningsReads()).toBe(1));
    await act(async () => {
      resolveMeanings[0]();
    });
    await waitFor(() => expect(modal.getByRole("alert").textContent).toBe(UNAVAILABLE_MEANING));

    await user.type(modal.getByLabelText(/^Password/), "head-pass{Enter}");
    expect(modal.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);
  });
});

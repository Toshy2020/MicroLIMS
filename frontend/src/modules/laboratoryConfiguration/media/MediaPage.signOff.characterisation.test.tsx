import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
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
import { MediaLotRecordPage } from "./MediaLotRecordPage";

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
    version: 3,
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
  "Rejected:Media": "Catalogue statement for rejecting a media lot."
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
        <MemoryRouter initialEntries={["/laboratory-configuration/media"]}>
          <Routes>
            <Route path="/laboratory-configuration/media" element={<MediaPage />} />
            <Route path="/laboratory-configuration/media/:id" element={<MediaLotRecordPage />} />
          </Routes>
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

// Release and reject are off until the server has said whether they are allowed.
async function clickRowDecision(user: ReturnType<typeof userEvent.setup>, name: string) {
  await waitFor(() => expect(screen.getByRole("menuitem", { name }).getAttribute("aria-disabled")).toBeNull());
  await user.click(screen.getByRole("menuitem", { name }));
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
  // The page is this lot's (its h1), and the status badges are on the line under the title.
  screen.getByRole("heading", { level: 1, name: new RegExp(`ML-${lotId}`), hidden: true });
  return screen.getByTestId("lot-status-line");
}

const RELEASE_CASES = [
  {
    entry: "row menu" as const,
    action: "release" as const,
    lotId: 201,
    menuOrButton: "Release lot",
    approved: true,
    stepName: "Approve media lot release",
    confirmLabel: "Sign and approve",
    meaning: DEFAULT_MEANINGS.Approved,
    oldContext: "I am releasing media lot ML-201 for use in routine testing.",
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
    stepName: "Reject media lot release",
    confirmLabel: "Sign and reject",
    meaning: DEFAULT_MEANINGS["Rejected:Media"],
    oldContext: "I am rejecting media lot ML-202.",
    successAlert: "Media lot ML-202 rejected.",
    nextLot: { status: "QuarantineFailed", approvalStatus: "Rejected", isReleasedForUse: false } satisfies Partial<MediaLot>,
    nextBadge: "Rejected"
  },
  {
    entry: "workspace" as const,
    action: "release" as const,
    lotId: 203,
    menuOrButton: "Release lot",
    approved: true,
    stepName: "Approve media lot release",
    confirmLabel: "Sign and approve",
    meaning: DEFAULT_MEANINGS.Approved,
    oldContext: "I am releasing media lot ML-203 for use in routine testing.",
    successAlert: "Media lot ML-203 released for use.",
    nextLot: { status: "Active", approvalStatus: "Approved", isReleasedForUse: true } satisfies Partial<MediaLot>,
    nextBadge: "Released"
  },
  {
    entry: "workspace" as const,
    action: "reject" as const,
    lotId: 204,
    menuOrButton: "Reject lot",
    approved: false,
    stepName: "Reject media lot release",
    confirmLabel: "Sign and reject",
    meaning: DEFAULT_MEANINGS["Rejected:Media"],
    oldContext: "I am rejecting media lot ML-204.",
    successAlert: "Media lot ML-204 rejected.",
    nextLot: { status: "QuarantineFailed", approvalStatus: "Rejected", isReleasedForUse: false } satisfies Partial<MediaLot>,
    nextBadge: "Rejected"
  }
];

const meaningCardText = (modal: ReturnType<typeof within>) =>
  modal.getByText("Signature meaning").parentElement?.textContent ?? "";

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
        await clickRowDecision(user, c.menuOrButton);
      } else {
        await user.click(screen.getByRole("link", { name: `ML-${c.lotId}` }));
        await waitFor(() => expect(getSummaryReads()).toBe(1));
        await waitFor(() => expect(getAvailabilityReads()).toBe(1));
        await user.click(screen.getByRole("button", { name: c.menuOrButton }));
      }

      const dialog = await screen.findByRole("dialog", { name: new RegExp(`^Electronic signature\\s*${c.stepName}$`) });
      const modal = within(dialog);
      await waitFor(() => expect(meaningCardText(modal)).toBe(`Signature meaning${c.meaning}`));
      expect(dialog.textContent).toContain(`ML-${c.lotId}`);
      expect(dialog.textContent).toContain("Tryptic Soy Agar Powder");
      expect(dialog.textContent).not.toContain(c.oldContext);
      expect(modal.getByText("Nadia Head")).toBeTruthy();
      expect(modal.getByText("Section Head")).toBeTruthy();
      await user.type(modal.getByLabelText(/^Password/), "head-pass");
      // MediaPage shows the comment field (optional on release, required on reject).
      const commentBox = modal.getByRole("textbox", { name: /Comment/i });
      if (!c.approved) {
        expect(modal.getByRole("button", { name: c.confirmLabel })).toHaveProperty("disabled", true);
        await user.type(commentBox, "pH out of range");
        expect(modal.getByRole("button", { name: c.confirmLabel })).toHaveProperty("disabled", false);
      }

      await user.click(modal.getByRole("button", { name: c.confirmLabel }));

      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests[0]).toStrictEqual({
        method: "post",
        url: `/media/${c.lotId}/release`,
        headers: { ...STANDARD_HEADERS, "If-Match": '"3"' },
        body: c.approved
          ? { password: "head-pass", approved: true }
          : { password: "head-pass", approved: false, comment: "pH out of range" }
      });

      // Pending state: no optimistic close, no optimistic status change, submit disabled.
      expect(screen.getByRole("dialog", { name: new RegExp(`^Electronic signature\\s*${c.stepName}$`) })).toBeTruthy();
      expect(modal.getByRole("button", { name: "Signing..." })).toHaveProperty("disabled", true);
      expect(screen.queryByText(c.successAlert)).toBeNull();
      if (c.entry === "workspace") {
        expect(within(workspaceHeader(c.lotId)).getByText("Waiting for approval")).toBeTruthy();
      } else {
        expect(within(lotRow(c.lotId)).getByText("Waiting for approval")).toBeTruthy();
      }

      writes[0](200, { data: { id: c.lotId, ...c.nextLot } }, c.nextLot);

      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull()
      );
      expect((await screen.findByRole("alert")).textContent).toContain(c.successAlert);
      await waitFor(() => {
        if (c.entry === "workspace") {
          const header = workspaceHeader(c.lotId);
          expect(within(header).getByText(c.nextBadge)).toBeTruthy();
          expect(within(header).queryByText("Waiting for approval")).toBeNull();
        } else {
          const row = lotRow(c.lotId);
          expect(within(row).getByText(c.nextBadge)).toBeTruthy();
          expect(within(row).queryByText("Waiting for approval")).toBeNull();
        }
      });
      expect(requests).toHaveLength(1);
    }
  );

  it.each([
    { entry: "row menu" as const, lotId: 205 },
    { entry: "workspace" as const, lotId: 206 }
  ])(
    "enforces media.release gate refusal on BOTH Release and Reject (D12 fixed) ($entry)",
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
        const rejectItem = screen.getByRole("menuitem", { name: /Reject lot/ });
        expect(releaseItem.getAttribute("aria-disabled")).toBe("true");
        expect(rejectItem.getAttribute("aria-disabled")).toBe("true");
        await user.click(releaseItem);
        await user.click(rejectItem);
        expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull();
        expect(requests).toEqual([]);
      } else {
        await user.click(screen.getByRole("link", { name: `ML-${lotId}` }));
        await waitFor(() => expect(getSummaryReads()).toBe(1));
        await waitFor(() => expect(getAvailabilityReads()).toBe(1));

        const releaseBtn = screen.getByRole("button", { name: "Release lot" });
        const rejectBtn = screen.getByRole("button", { name: "Reject lot" });
        expect(releaseBtn.getAttribute("aria-disabled")).toBe("true");
        expect(rejectBtn.getAttribute("aria-disabled")).toBe("true");
        await user.click(releaseBtn);
        await user.click(rejectBtn);
        expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull();
        expect(requests).toEqual([]);
      }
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
    expect(await screen.findByRole("menuitem", { name: "View printable lot record" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /Release lot/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /Reject lot/ })).toBeNull();

    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("link", { name: `ML-${lotId}` }));
    await waitFor(() => expect(getSummaryReads()).toBe(1));
    expect(within(workspaceHeader(lotId)).getByText("Released")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Release lot" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject lot" })).toBeNull();
    expect(requests).toEqual([]);
  });

  it("without MEDIA_RELEASE, Release and Reject are both server-gated (aria-disabled with reason)", async () => {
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
    const rejectItem = screen.getByRole("menuitem", { name: /Reject lot/ });
    expect(rejectItem.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(rejectItem.getAttribute("aria-describedby") ?? "")?.textContent).toBe(roleReason);
    await user.click(rejectItem);
    await user.click(releaseItem);
    expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
    expect(requests).toEqual([]);

    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("link", { name: `ML-${lotId}` }));
    await waitFor(() => expect(getSummaryReads()).toBe(1));
    await waitFor(() => expect(getAvailabilityReads()).toBe(2));
    const releaseBtn = screen.getByRole("button", { name: "Release lot" });
    expect(releaseBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(releaseBtn.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      roleReason
    );
    const rejectBtn = screen.getByRole("button", { name: "Reject lot" });
    expect(rejectBtn.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(rejectBtn.getAttribute("aria-describedby") ?? "")?.textContent).toBe(roleReason);
    await user.click(rejectBtn);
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
    "on $label refusal, dialog stays open with cleared password and shows refusal in-dialog without a second page Alert",
    async ({ lotId, status, errorDetails, refusalText }) => {
      useRefusalClock();
      const { user, requests, writes, getAvailabilityReads } = mountMediaPage({ lotId });
      await waitForLoadedLot(lotId);

      await user.click(screen.getByRole("button", { name: `Row actions for ${lotId}` }));
      await waitFor(() => expect(getAvailabilityReads()).toBe(1));
      await clickRowDecision(user, "Release lot");

      const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Approve media lot release$/ });
      const modal = within(dialog);
      await waitFor(() =>
        expect(meaningCardText(modal)).toBe(`Signature meaning${DEFAULT_MEANINGS.Approved}`)
      );

      const passwordInput = modal.getByLabelText(/^Password/) as HTMLInputElement;
      await user.type(passwordInput, "head-pass");
      await user.click(modal.getByRole("button", { name: "Sign and approve" }));
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests[0]).toStrictEqual({
        method: "post",
        url: `/media/${lotId}/release`,
        headers: { ...STANDARD_HEADERS, "If-Match": '"3"' },
        body: { password: "head-pass", approved: true }
      });

      writes[0](status, {
        success: false,
        message: refusalText,
        ...(errorDetails ? { errorDetails } : {})
      });

      const getDialog = () => screen.getByRole("dialog", { name: /^Electronic signature\s*Approve media lot release$/ });
      // Wait until the dialog button returns from "Signing..." to "Sign and approve".
      await waitFor(() =>
        expect(within(getDialog()).getByRole("button", { name: "Sign and approve" })).toBeTruthy()
      );

      // confirmDecision rethrows so SignatureDialog shows the refusal inside the dialog,
      // clears the password, keeps the dialog open, and does not post a second Alert on the page.
      const afterRefusal = getDialog();
      const afterModal = within(afterRefusal);
      expect((afterModal.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
      expect(afterModal.getByRole("alert").textContent).toBe(refusalText);
      expect(meaningCardText(afterModal)).toBe(`Signature meaning${DEFAULT_MEANINGS.Approved}`);

      expect(screen.getAllByText(refusalText)).toHaveLength(1);

      await advancePastDismissal();

      // Re-query after advancing past dismissal interval: password stays cleared,
      // refusal stays visible inside the modal only, and lot remains Awaiting Approval.
      const afterAdvance = getDialog();
      const afterAdvanceModal = within(afterAdvance);
      expect((afterAdvanceModal.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
      expect(afterAdvanceModal.getByRole("alert").textContent).toBe(refusalText);
      expect(meaningCardText(afterAdvanceModal)).toBe(`Signature meaning${DEFAULT_MEANINGS.Approved}`);

      expect(screen.getAllByText(refusalText)).toHaveLength(1);
      expect(within(lotRow(lotId)).getByText("Waiting for approval")).toBeTruthy();
      expect(requests).toHaveLength(1);
    }
  );

  it("blocks release signing when the server Approved signature meaning is blank", async () => {
    const lotId = 210;
    const { user, requests, getAvailabilityReads, getMeaningsReads, resolveMeanings } = mountMediaPage({
      lotId,
      meanings: { Approved: "   ", "Rejected:Media": DEFAULT_MEANINGS["Rejected:Media"] },
      deferMeanings: true
    });
    await waitForLoadedLot(lotId);

    await user.click(screen.getByRole("button", { name: `Row actions for ${lotId}` }));
    await waitFor(() => expect(getAvailabilityReads()).toBe(1));
    await clickRowDecision(user, "Release lot");

    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Approve media lot release$/ });
    const modal = within(dialog);
    await waitFor(() => expect(getMeaningsReads()).toBe(1));
    await act(async () => {
      resolveMeanings[0]();
    });
    await waitFor(() => expect(modal.getByRole("alert").textContent).toBe(UNAVAILABLE_MEANING));

    await user.type(modal.getByLabelText(/^Password/), "head-pass{Enter}");
    expect(modal.getByRole("button", { name: "Sign and approve" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);
  });
});

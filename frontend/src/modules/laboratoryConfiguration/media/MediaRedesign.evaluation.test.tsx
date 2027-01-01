import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { Routes, Route, MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { i18n } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { resetDraftDb } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { MediaEvaluationDetail } from "../mediaEvaluation/types/mediaEvaluationTypes";
import { MediaEvaluationPage } from "../mediaEvaluation/MediaEvaluationPage";
import { MediaEvaluationRecordPage } from "../mediaEvaluation/MediaEvaluationRecordPage";
import { MediaPage } from "./MediaPage";
import { MediaLotRecordPage } from "./MediaLotRecordPage";
import { MediaPreparationDialog } from "./dialogs/MediaPreparationDialog";
import { MarkOutOfStockDialog } from "./dialogs/MarkOutOfStockDialog";

import { originalAdapter, originalMatchMedia, setPhoneViewport, MATERIAL, makeLot, makeSummary, makeEval, installAdapter, seedAuth, assertNoRawKeys } from "./mediaRedesignSupport";

beforeEach(async () => {
  await resetDraftDb();
  setPhoneViewport(false);
  seedAuth([
    PERMISSIONS.MEDIA_PREPARE,
    PERMISSIONS.MEDIA_RELEASE,
    PERMISSIONS.TEST_WORKFLOW_EXECUTE,
    PERMISSIONS.CRYOVIALS_MANAGE,
    PERMISSIONS.AUDIT_VIEW
  ]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  window.matchMedia = originalMatchMedia;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("MediaEvaluationPage & MediaEvaluationRecordPage rules", () => {
  it("shows media name from server, locked step order, no recovery preview, whole-number count validation, and If-Match", async () => {
    const evalNotReady = makeEval({
      challenges: [
        {
          ...makeEval().challenges[0],
          cryovialId: 9,
          cryovial: { id: 9, code: "CV-104", organismId: 2, approvalStatus: "Approved", isDestroyed: false, isExpired: false } as unknown as NonNullable<MediaEvaluationDetail["challenges"][0]["cryovial"]>,
          incubationId: 500,
          incubation: {
            id: 500,
            testOrderId: null,
            stepNumber: 1,
            stepName: "GPT",
            startedAt: "2020-01-01T00:00:00Z",
            completedAt: null,
            completedByUserId: null,
            outcome: null,
            mediaId: 100,
            incubatorEquipmentId: 61,
            temperature: "30-35 °C",
            duration: "24 h",
            expectedReadingAt: "2020-01-02T00:00:00Z", // PAST date, but server says isReadyToRead: false!
            incubationStartUtc: "2020-01-01T00:00:00Z",
            incubationEndUtc: null,
            windowReceivedAtUtc: null,
            startedByUserId: 7,
            parentIncubationId: null,
            stageNumber: 1,
            isIncubationComplete: false
          },
          isReadyToRead: false,
          earliestReadingAt: "2020-01-02T00:00:00Z"
        }
      ]
    });

    const evalReady = makeEval({
      challenges: [{ ...evalNotReady.challenges[0], isReadyToRead: true, version: 12 }]
    });

    let currentEval = evalNotReady;
    const captured = installAdapter((url, method) => {
      if (method === "get" && url === "/media-evaluations") return [currentEval];
      if (method === "get" && url === "/media-evaluations/41") return currentEval;
      if (method === "get" && url === "/cryovials") return [];
      if (method === "get" && url === "/inventory/materials") return [];
      if (method === "get" && url === "/masterdata/equipment") return [{ id: 61, name: "Incubator 1" }];
      if (method === "get" && url === "/media/released") return [];
      if (method === "get" && url === "/masterdata/media-evaluation-photo-settings") return [];
      if (method === "get" && url === "/evidence-photos") return [];
      if (method === "post" && url === "/media-evaluations/challenges/88/result") return { ...evalReady.challenges[0], outcome: "Conform", recoveryPercent: 92.3 };
      return [];
    });

    // 1. Register shows real media name
    const reg = render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/laboratory-configuration/media-evaluation"]}>
              <MediaEvaluationPage />
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );
    expect(await screen.findByText("Tryptic Soy Agar")).toBeTruthy();
    reg.unmount();

    // 2. Record page locks result when server says isReadyToRead: false even if earliestReadingAt is in the past
    const user = userEvent.setup();
    render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/laboratory-configuration/media-evaluation/41"]}>
              <Routes>
                <Route path="/laboratory-configuration/media-evaluation/:id" element={<MediaEvaluationRecordPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );
    expect(await screen.findByText(/Incubation still in progress/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save result" })).toBeNull();

    // 3. Returning to the window re-asks the server and unlocks when server returns isReadyToRead: true
    currentEval = evalReady;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });

    const prevCount = await screen.findByLabelText(/Previous media count/i);
    const newCount = screen.getByLabelText(/New media count/i);
    const recovery = screen.getByLabelText(/Recovery %/i) as HTMLInputElement;
    expect(recovery.value).toBe("Calculated when you save");

    // Blank counts refused (never sent as 0)
    await user.click(screen.getByRole("button", { name: "Save result" }));
    expect(screen.getAllByText("Enter a whole number.")).toHaveLength(2);
    expect(captured.some((r) => r.method === "post")).toBe(false);

    // Decimal rejected
    await user.type(prevCount, "52.5");
    await user.type(newCount, "48");
    await user.click(screen.getByRole("button", { name: "Save result" }));
    expect(screen.getByText("Must be a non-negative whole number.")).toBeTruthy();

    // Valid whole numbers sent with If-Match: 12
    await user.clear(prevCount);
    await user.type(prevCount, "52");
    await user.type(screen.getByLabelText(/Reference lot code or description/i), "OLD-REF");
    await user.click(screen.getByRole("button", { name: "Save result" }));
    await waitFor(() => expect(captured.some((r) => r.method === "post" && r.url === "/media-evaluations/challenges/88/result")).toBe(true));
    const post = captured.find((r) => r.method === "post" && r.url === "/media-evaluations/challenges/88/result")!;
    expect(post.headers["If-Match"]).toBe('"12"');
    expect(post.body).toStrictEqual({
      oldMediaCount: 52,
      newMediaCount: 48,
      referenceMediaId: null,
      referenceMediaLabel: "OLD-REF"
    });
  });

  it("asks before discarding typed text in MarkOutOfStockDialog and MediaPreparationDialog", async () => {
    installAdapter(() => []);
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter>
              <MarkOutOfStockDialog open lot={makeLot(1, { status: "Active", isReleasedForUse: true })} onClose={onClose} onSuccess={vi.fn()} />
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );
    await user.type(screen.getByRole("textbox", { name: /Reason/i }), "Used up");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("heading", { name: "Discard entries?" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    cleanup();
    const onPrepClose = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter>
              <MediaPreparationDialog open onClose={onPrepClose} onSuccess={vi.fn()} />
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );
    await user.type(screen.getByRole("textbox", { name: /Total Volume/i }), "500 mL");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("heading", { name: "Discard entries?" })).toBeTruthy();
    expect(onPrepClose).not.toHaveBeenCalled();
  });

  it("renders cleanly on phone with zero raw translation keys across media and evaluations pages", async () => {
    setPhoneViewport(true);
    installAdapter((url) => {
      if (url === "/media") return [makeLot(10, { version: 4 })];
      if (url === "/media/10/summary") return makeSummary(makeLot(10));
      if (url === "/media/awaiting-approval") return [{ id: 10 }];
      if (url === "/media-evaluations") return [makeEval()];
      if (url === "/media-evaluations/41") return makeEval();
      if (url === "/actions/media/10") return [{ action: "media.release", allowed: true }];
      if (url === "/inventory/materials") return [MATERIAL];
      return [];
    });

    const p1 = render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/laboratory-configuration/media"]}>
              <MediaPage />
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );
    expect(await screen.findByText("TSA-10")).toBeTruthy();
    assertNoRawKeys(p1.container);
    p1.unmount();

    const p2 = render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/laboratory-configuration/media/10"]}>
              <Routes>
                <Route path="/laboratory-configuration/media/:id" element={<MediaLotRecordPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );
    expect(await screen.findByRole("heading", { level: 1, name: /TSA-10/i })).toBeTruthy();
    assertNoRawKeys(p2.container);
    p2.unmount();

    const p3 = render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/laboratory-configuration/media-evaluation"]}>
              <MediaEvaluationPage />
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );
    expect(await screen.findByText("Tryptic Soy Agar")).toBeTruthy();
    assertNoRawKeys(p3.container);
    p3.unmount();

    const p4 = render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/laboratory-configuration/media-evaluation/41"]}>
              <Routes>
                <Route path="/laboratory-configuration/media-evaluation/:id" element={<MediaEvaluationRecordPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );
    expect(await screen.findByRole("heading", { level: 1, name: /TSA-100/i })).toBeTruthy();
    assertNoRawKeys(p4.container);
  });
});

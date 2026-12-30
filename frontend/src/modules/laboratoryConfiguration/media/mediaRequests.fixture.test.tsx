import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeDateField } from "../../../components/DateField.testUtils";
import { resetDraftDb, signInForTest } from "../../../services/drafts/draftTestUtils";
import { apiClient } from "../../../services/apiClient";
import { PERMISSIONS } from "../../../routes/routes";
import { MediaPreparationDialog } from "./dialogs/MediaPreparationDialog";
import { MarkOutOfStockDialog } from "./dialogs/MarkOutOfStockDialog";
import { MediaStoragePanel } from "./components/MediaStoragePanel";
import type { MediaEvaluationDetail } from "../mediaEvaluation/types/mediaEvaluationTypes";

import { originalAdapter, DEHYDRATED_MATERIAL, ADDITIVE_MATERIAL, DISK_MATERIAL, AUTOCLAVE, AUTOCLAVE_PROGRAM, INCUBATOR, FRIDGE, BASE_LOT, PRIOR_LOT, CRYOVIAL, THAWED_OPTION, makeEvaluation, installAdapter, wrap, wrapRecord } from "./mediaRequestsFixtureSupport";

beforeEach(async () => {
  await resetDraftDb();
  signInForTest(7);
  localStorage.setItem(
    "microlims_permissions",
    JSON.stringify([PERMISSIONS.MEDIA_PREPARE, PERMISSIONS.MEDIA_RELEASE, PERMISSIONS.TEST_WORKFLOW_EXECUTE, PERMISSIONS.CRYOVIALS_MANAGE, PERMISSIONS.MATERIALS_MANAGE])
  );
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

describe("media request fixtures (baseline against current code)", () => {
  it("pins POST /media preparation payload with additive", async () => {
    const captured = installAdapter((url, method) => {
      if (method === "get" && url === "/inventory/materials") return [DEHYDRATED_MATERIAL, ADDITIVE_MATERIAL];
      if (method === "get" && url === "/masterdata/equipment") return [AUTOCLAVE];
      if (method === "get" && url === "/masterdata/equipment/41/autoclave-programs") return [AUTOCLAVE_PROGRAM];
      if (method === "get" && url === "/solution-preparations/usable") return [];
      if (method === "get" && url === "/entry-defaults") return { defaults: [] };
      if (method === "get" && url === "/instruments/connections") return [];
      if (method === "post" && url === "/media") return BASE_LOT;
      return [];
    });

    const user = userEvent.setup();
    wrap(<MediaPreparationDialog open onClose={vi.fn()} onSuccess={vi.fn()} />);

    const stockCombo = await screen.findByRole("combobox", { name: /Dehydrated/i });
    await user.click(stockCombo);
    await user.click(await screen.findByRole("option", { name: /Tryptic Soy Agar Powder/i }));

    await user.type(screen.getByRole("textbox", { name: /Total Weight/i }), "40");
    await user.type(screen.getByRole("textbox", { name: /Total Volume/i }), "1000 mL");

    const acCombo = screen.getByRole("combobox", { name: /^Autoclave$/i });
    await user.click(acCombo);
    await user.click(await screen.findByRole("option", { name: /Autoclave Alpha/i }));

    const progCombo = screen.getByRole("combobox", { name: /Autoclave program/i });
    await waitFor(() => expect(progCombo.getAttribute("aria-disabled")).not.toBe("true"));
    await user.click(progCombo);
    await user.click(await screen.findByRole("option", { name: /P01/i }));

    await user.type(screen.getByLabelText(/Cycle Number/i), "412");
    await user.type(screen.getByLabelText(/^pH/i), "7.3");
    changeDateField(/Expiry Date/i, "2099-06-30");

    await user.click(screen.getByRole("button", { name: /Save Prepared Lot/i }));

    await waitFor(() => expect(captured.some((r) => r.method === "post" && r.url === "/media")).toBe(true));
    const post = captured.find((r) => r.method === "post" && r.url === "/media")!;
    expect(post.body).toStrictEqual({
      materialId: 301,
      totalWeight: 40,
      totalVolume: "1000 mL",
      autoclaveEquipmentId: 41,
      autoclaveProgram: "P01: Prepared media",
      loadType: "Media",
      temperature: 121,
      cycleTime: 15,
      cycleNumber: 412,
      ph: 7.3,
      expiryDate: "2099-06-30",
      additives: []
    });
  }, 15000);

  it("pins POST /media/{id}/mark-out-of-stock", async () => {
    const captured = installAdapter(() => ({}));
    const user = userEvent.setup();
    wrap(<MarkOutOfStockDialog open lot={BASE_LOT} onClose={vi.fn()} onSuccess={vi.fn()} />);

    await user.type(screen.getByRole("textbox", { name: /Reason/i }), "Finished plates");
    await user.click(screen.getByRole("button", { name: /Confirm Out of Stock/i }));

    await waitFor(() => expect(captured).toHaveLength(1));
    expect(captured[0].method).toBe("post");
    expect(captured[0].url).toBe("/media/100/mark-out-of-stock");
    expect(captured[0].body).toStrictEqual({ comment: "Finished plates" });
  });

  it("pins GET/POST storage and move storage requests", async () => {
    const captured = installAdapter((url, method) => {
      if (method === "get" && url === "/media/100/storage") {
        return [{ id: 12, form: "Plates", quantity: 20, locationText: "Cold room A" }];
      }
      if (method === "get" && url === "/inventory/equipment") return [FRIDGE];
      if (method === "get" && url === "/laboratory-sections") return [{ id: 1, code: "MICRO", name: "Microbiology" }];
      if (method === "post" && url === "/media/100/storage") return { id: 13 };
      if (method === "post" && url === "/media/100/storage/12/move") return { id: 12 };
      return [];
    });

    const user = userEvent.setup();
    wrap(<MediaStoragePanel lot={BASE_LOT} />);

    expect(await screen.findByText("Cold room A")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Add storage/i }));
    const addDialog = await screen.findByRole("dialog");
    await user.type(within(addDialog).getByLabelText(/Quantity/i), "10");
    await user.click(within(addDialog).getByRole("button", { name: /Free-text area|Area/i }));
    await user.type(within(addDialog).getByRole("textbox", { name: /Area|Location/i }), "Media store");
    await user.click(within(addDialog).getByRole("button", { name: /^Add$/i }));

    await waitFor(() => expect(captured.some((r) => r.method === "post" && r.url === "/media/100/storage")).toBe(true));
    expect(captured.find((r) => r.method === "post" && r.url === "/media/100/storage")!.body).toStrictEqual({
      form: "Plates",
      quantity: 10,
      equipmentId: null,
      locationText: "Media store"
    });

    await user.click(await screen.findByRole("button", { name: /^Move$/i }));
    const moveDialog = await screen.findByRole("dialog");
    await user.click(within(moveDialog).getByRole("button", { name: /Free-text area|Area/i }));
    await user.type(within(moveDialog).getByRole("textbox", { name: /Area|Location/i }), "Bench B");
    await user.type(within(moveDialog).getByRole("textbox", { name: /Reason/i }), "Moved for routine run");
    await user.click(within(moveDialog).getByRole("button", { name: /^Move$/i }));

    await waitFor(() => expect(captured.some((r) => r.method === "post" && r.url === "/media/100/storage/12/move")).toBe(true));
    expect(captured.find((r) => r.method === "post" && r.url === "/media/100/storage/12/move")!.body).toStrictEqual({
      quantity: 20,
      equipmentId: null,
      locationText: "Bench B",
      reason: "Moved for routine run"
    });
  });

  it("pins evaluation select thawed vial, thaw-vial, lyophilized disk, and incubation requests", async () => {
    const evalDetail = makeEvaluation();
    // The record page locks incubation until the challenge has its organism source.
    let current = evalDetail;
    const withSource = makeEvaluation({
      challenges: [{ ...evalDetail.challenges[0], cryovialId: 9, cryovial: CRYOVIAL as unknown as MediaEvaluationDetail["challenges"][number]["cryovial"] }]
    });
    const captured = installAdapter((url, method) => {
      if (method === "get" && url === "/media-evaluations/31") return current;
      if (method === "get" && url === "/cryovials") return [CRYOVIAL];
      if (method === "get" && url === "/inventory/materials") return [DISK_MATERIAL];
      if (method === "get" && url === "/masterdata/equipment") return [INCUBATOR];
      if (method === "get" && url === "/media/released") return [PRIOR_LOT];
      if (method === "get" && url === "/media-evaluations/challenges/88/thawed-vials") return [THAWED_OPTION];
      if (method === "get" && url === "/masterdata/media-evaluation-photo-settings") return [];
      if (method === "get" && url === "/evidence-photos") return [];
      if (method === "post" && url === "/media-evaluations/challenges/88/thawed-vial") return {};
      if (method === "post" && url === "/media-evaluations/challenges/88/thaw-vial") {
        current = withSource;
        return { id: 302 };
      }
      if (method === "post" && url === "/media-evaluations/challenges/88/lyophilized-disk") return {};
      if (method === "post" && url === "/media-evaluations/challenges/88/incubation") return { id: 901 };
      return [];
    });

    const user = userEvent.setup();
    wrapRecord(31);

    const sourceSelect = await screen.findByRole("combobox", { name: /Thawed vial or disk/i });
    await user.click(sourceSelect);
    await user.click(await screen.findByRole("option", { name: /CV-104/i }));
    await user.click(screen.getByRole("button", { name: /^Assign$/i }));
    await waitFor(() => expect(captured.some((r) => r.method === "post" && r.url === "/media-evaluations/challenges/88/thawed-vial")).toBe(true));
    expect(captured.find((r) => r.url === "/media-evaluations/challenges/88/thawed-vial")!.body).toStrictEqual({ thawEventId: 301 });

    await user.click(sourceSelect);
    await user.click(await screen.findByRole("option", { name: /E. coli disk/i }));
    await user.click(screen.getByRole("button", { name: /^Assign$/i }));
    await waitFor(() => expect(captured.some((r) => r.method === "post" && r.url === "/media-evaluations/challenges/88/lyophilized-disk")).toBe(true));
    expect(captured.find((r) => r.url === "/media-evaluations/challenges/88/lyophilized-disk")!.body).toStrictEqual({ materialId: 410 });

    await user.click(screen.getByRole("button", { name: /Thaw a new vial/i }));
    await user.click(screen.getByRole("combobox", { name: /Cryovial batch to thaw from/i }));
    await user.click(await screen.findByRole("option", { name: /CV-104/i }));
    await user.type(screen.getByRole("textbox", { name: /Notes/i }), "Thawed for GPT");
    await user.click(screen.getByRole("button", { name: /Thaw & use/i }));
    await waitFor(() => expect(captured.some((r) => r.method === "post" && r.url === "/media-evaluations/challenges/88/thaw-vial")).toBe(true));
    expect(captured.find((r) => r.url === "/media-evaluations/challenges/88/thaw-vial")!.body).toStrictEqual({
      cryovialId: 9,
      notes: "Thawed for GPT"
    });

    await user.click(screen.getByRole("combobox", { name: /Incubator/i }));
    await user.click(await screen.findByRole("option", { name: "Incubator 1" }));
    await user.click(screen.getByRole("button", { name: /Record Incubation/i }));
    await waitFor(() => expect(captured.some((r) => r.method === "post" && r.url === "/media-evaluations/challenges/88/incubation")).toBe(true));
    expect(captured.find((r) => r.url === "/media-evaluations/challenges/88/incubation")!.body).toStrictEqual({
      incubatorEquipmentId: 61
    });
  }, 15000);

  it("pins evaluation record result payloads for GrowthPromotion (linked and free text) and photo upload", async () => {
    const evalDetail = makeEvaluation({
      challenges: [
        {
          ...makeEvaluation().challenges[0],
          cryovialId: 9,
          cryovial: CRYOVIAL as unknown as MediaEvaluationDetail["challenges"][number]["cryovial"],
          incubationId: 901,
          incubation: {
            id: 901,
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
            expectedReadingAt: "2020-01-02T00:00:00Z",
            incubationStartUtc: "2020-01-01T00:00:00Z",
            incubationEndUtc: null,
            windowReceivedAtUtc: null,
            startedByUserId: 7,
            parentIncubationId: null,
            stageNumber: 1,
            isIncubationComplete: true
          },
          isReadyToRead: true,
          earliestReadingAt: "2020-01-02T00:00:00Z"
        }
      ]
    });

    const captured = installAdapter((url, method) => {
      if (method === "get" && url === "/media-evaluations/31") return evalDetail;
      if (method === "get" && url === "/cryovials") return [CRYOVIAL];
      if (method === "get" && url === "/inventory/materials") return [];
      if (method === "get" && url === "/masterdata/equipment") return [INCUBATOR];
      if (method === "get" && url === "/media/released") return [PRIOR_LOT];
      if (method === "get" && url === "/masterdata/media-evaluation-photo-settings") return [];
      if (method === "get" && url === "/evidence-photos") return [];
      if (method === "post" && url === "/media-evaluations/challenges/88/result") return { ...evalDetail.challenges[0], outcome: "Conform" };
      if (method === "post" && url === "/evidence-photos") return { id: 77 };
      return [];
    });

    const user = userEvent.setup();
    wrapRecord(31);

    await user.type(await screen.findByLabelText(/Previous media count/i), "52");
    await user.type(screen.getByLabelText(/New media count/i), "48");
    await user.click(screen.getByRole("button", { name: /Save result/i }));

    await waitFor(() => expect(captured.some((r) => r.method === "post" && r.url === "/media-evaluations/challenges/88/result")).toBe(true));
    expect(captured.find((r) => r.method === "post" && r.url === "/media-evaluations/challenges/88/result")!.body).toStrictEqual({
      oldMediaCount: 52,
      newMediaCount: 48,
      referenceMediaId: 95,
      referenceMediaLabel: null
    });

    const refSelect = screen.getByRole("combobox", { name: /Reference lot/i });
    await user.click(refSelect);
    await user.click(await screen.findByRole("option", { name: /Enter manually/i }));
    await user.type(screen.getByLabelText(/Reference lot code or description/i), "OLD-REF-01");
    // The record page empties the entry after a confirmed save, so the counts are typed again.
    await user.type(screen.getByLabelText(/Previous media count/i), "52");
    await user.type(screen.getByLabelText(/New media count/i), "48");
    await user.click(screen.getByRole("button", { name: /Save result/i }));

    await waitFor(() =>
      expect(captured.filter((r) => r.method === "post" && r.url === "/media-evaluations/challenges/88/result")).toHaveLength(2)
    );
    expect(captured.filter((r) => r.method === "post" && r.url === "/media-evaluations/challenges/88/result")[1].body).toStrictEqual({
      oldMediaCount: 52,
      newMediaCount: 48,
      referenceMediaId: null,
      referenceMediaLabel: "OLD-REF-01"
    });

    expect(captured.some((r) => r.method === "get" && r.url === "/evidence-photos")).toBe(true);
  }, 15000);

  it("pins evaluation record result payloads for IndicationInhibition (both roles) and EnrichmentCharacteristics", async () => {
    const completedIncubation = {
      id: 901,
      testOrderId: null,
      stepNumber: 1,
      stepName: "Eval",
      startedAt: "2020-01-01T00:00:00Z",
      completedAt: null,
      completedByUserId: null,
      outcome: null,
      mediaId: 100,
      incubatorEquipmentId: 61,
      temperature: "30-35 °C",
      duration: "24 h",
      expectedReadingAt: "2020-01-02T00:00:00Z",
      incubationStartUtc: "2020-01-01T00:00:00Z",
      incubationEndUtc: null,
      windowReceivedAtUtc: null,
      startedByUserId: 7,
      parentIncubationId: null,
      stageNumber: 1,
      isIncubationComplete: true
    };
    const baseChallenge = makeEvaluation().challenges[0];
    const evalDetail = makeEvaluation({
      evaluationType: "IndicationInhibition",
      challenges: [
        {
          ...baseChallenge,
          id: 88,
          challengeRole: "Inhibition",
          cryovialId: 9,
          cryovial: CRYOVIAL as unknown as MediaEvaluationDetail["challenges"][number]["cryovial"],
          incubationId: 901,
          incubation: completedIncubation,
          isReadyToRead: true,
          earliestReadingAt: "2020-01-02T00:00:00Z"
        },
        {
          ...baseChallenge,
          id: 89,
          challengeRole: "Indication",
          cryovialId: 9,
          cryovial: CRYOVIAL as unknown as MediaEvaluationDetail["challenges"][number]["cryovial"],
          incubationId: 902,
          incubation: { ...completedIncubation, id: 902 },
          isReadyToRead: true,
          earliestReadingAt: "2020-01-02T00:00:00Z"
        }
      ]
    });

    let activeEval = evalDetail;
    const captured = installAdapter((url, method) => {
      if (method === "get" && url === "/media-evaluations/31") return activeEval;
      if (method === "get" && url === "/cryovials") return [CRYOVIAL];
      if (method === "get" && url === "/inventory/materials") return [];
      if (method === "get" && url === "/masterdata/equipment") return [INCUBATOR];
      if (method === "get" && url === "/masterdata/media-evaluation-photo-settings") return [];
      if (method === "get" && url === "/evidence-photos") return [];
      if (method === "post" && url.endsWith("/result")) return { ...baseChallenge, outcome: "Conform" };
      return [];
    });

    const user = userEvent.setup();
    const first = wrapRecord(31);
    await user.click(await screen.findByRole("combobox", { name: /Growth Observed/i }));
    await user.click(await screen.findByRole("option", { name: "No" }));
    const recordButtons = screen.getAllByRole("button", { name: /Save result/i });
    await user.click(recordButtons[0]);
    await waitFor(() => expect(captured.some((r) => r.url === "/media-evaluations/challenges/88/result")).toBe(true));
    expect(captured.find((r) => r.url === "/media-evaluations/challenges/88/result")!.body).toStrictEqual({
      growthObserved: false
    });

    await user.type(screen.getByRole("textbox", { name: /Observed Description/i }), "Pink colonies");
    await user.click(screen.getByRole("combobox", { name: /Judgement/i }));
    await user.click(await screen.findByRole("option", { name: "Conform" }));
    await user.click(screen.getAllByRole("button", { name: /Save result/i })[1]);
    await waitFor(() => expect(captured.some((r) => r.url === "/media-evaluations/challenges/89/result")).toBe(true));
    expect(captured.find((r) => r.url === "/media-evaluations/challenges/89/result")!.body).toStrictEqual({
      observedDescription: "Pink colonies",
      manualConform: true
    });
    first.unmount();

    activeEval = makeEvaluation({
      id: 32,
      evaluationType: "EnrichmentCharacteristics",
      challenges: [
        {
          ...baseChallenge,
          id: 90,
          cryovialId: 9,
          cryovial: CRYOVIAL as unknown as MediaEvaluationDetail["challenges"][number]["cryovial"],
          incubationId: 903,
          incubation: { ...completedIncubation, id: 903 },
          isReadyToRead: true,
          earliestReadingAt: "2020-01-02T00:00:00Z"
        }
      ]
    });
    const captured2 = installAdapter((url, method) => {
      if (method === "get" && url === "/media-evaluations/32") return activeEval;
      if (method === "get" && url === "/cryovials") return [CRYOVIAL];
      if (method === "get" && url === "/inventory/materials") return [];
      if (method === "get" && url === "/masterdata/equipment") return [INCUBATOR];
      if (method === "get" && url === "/masterdata/media-evaluation-photo-settings") return [];
      if (method === "get" && url === "/evidence-photos") return [];
      if (method === "post" && url.endsWith("/result")) return { ...baseChallenge, outcome: "Conform" };
      return [];
    });
    wrapRecord(32);
    await user.click(await screen.findByRole("combobox", { name: /Turbid or clear/i }));
    await user.click(await screen.findByRole("option", { name: "Turbid" }));
    await user.click(screen.getByRole("button", { name: /Save result/i }));
    await waitFor(() => expect(captured2.some((r) => r.url === "/media-evaluations/challenges/90/result")).toBe(true));
    expect(captured2.find((r) => r.url === "/media-evaluations/challenges/90/result")!.body).toStrictEqual({
      isTurbid: true
    });
  }, 15000);
});

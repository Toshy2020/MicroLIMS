// Shared setup of the media redesign tests.
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { expect, vi } from "vitest";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import commonEn from "../../../locales/en/common.json";
import labConfigEn from "../../../locales/en/labConfig.json";
import type { MediaEvaluationDetail, MediaLot } from "../mediaEvaluation/types/mediaEvaluationTypes";
import type { MediaSummary } from "./types/mediaSummaryTypes";

export const originalAdapter = apiClient.defaults.adapter;
export const originalMatchMedia = window.matchMedia;

export function setPhoneViewport(isPhone: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: isPhone && /max-width:\s*599/.test(query),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }));
}

export interface CapturedReq {
  method: string;
  url: string;
  headers: Record<string, unknown>;
  body: unknown;
}

export const MATERIAL = {
  id: 301,
  sectionId: 1,
  materialType: "DehydratedMedia" as const,
  customType: null,
  materialName: "Tryptic Soy Agar",
  manufacturerName: "Oxoid",
  batchNumber: "OX-9914",
  receivingDate: "2026-01-01",
  expiryDate: "2028-01-01",
  code: "DM-1",
  location: "Shelf A",
  mediaProductId: 9,
  organismId: null,
  atccNumber: null,
  quantityReceived: 500,
  quantityRemaining: 400,
  unit: "Gram" as const,
  minimumStockLevel: 50,
  status: "InStock" as const
};

export function makeLot(id: number, over: Partial<MediaLot> = {}): MediaLot {
  return {
    id,
    version: 5,
    materialId: 301,
    material: MATERIAL,
    lotNumber: `TSA-${id}`,
    manufacturerLot: "OX-9914",
    manufacturerName: "Oxoid",
    totalWeight: 40,
    totalVolume: "1000 mL",
    autoclaveEquipmentId: 41,
    autoclaveProgram: "P01 · Prepared media",
    loadType: "Media",
    temperature: 121,
    cycleTime: 15,
    cycleNumber: 412,
    ph: 7.3,
    expiryDate: "2020-01-01T00:00:00Z", // Deliberately in the past to prove browser clock is ignored!
    preparedAt: "2026-12-18T08:40:00Z",
    preparedByUserId: 1,
    status: "Prepared",
    approvalStatus: "PendingReview",
    approvedByUserId: null,
    approvedAt: null,
    isReleasedForUse: false,
    isExpired: false,
    ...over
  };
}

export function makeSummary(lot: MediaLot): MediaSummary {
  return {
    mediaId: lot.id,
    lotNumber: lot.lotNumber,
    mediaClass: "GrowthPromotion",
    materialName: "Tryptic Soy Agar",
    manufacturerName: "Oxoid",
    manufacturerLot: "OX-9914",
    totalWeight: lot.totalWeight,
    totalVolume: lot.totalVolume,
    autoclaveName: "AUT-TEST-001",
    autoclaveProgram: lot.autoclaveProgram,
    loadType: lot.loadType,
    temperature: lot.temperature,
    cycleTime: lot.cycleTime,
    cycleNumber: lot.cycleNumber,
    ph: lot.ph,
    expiryDate: lot.expiryDate,
    preparedAt: lot.preparedAt,
    preparedByName: "Test Analyst 1",
    status: lot.status,
    approvalStatus: lot.approvalStatus,
    isReleasedForUse: lot.isReleasedForUse,
    approvedByName: null,
    approvedAt: null,
    additives: [
      { kind: "StockLot", name: "Sheep blood", code: "MAT-09", quantity: 50, unit: "mL" }
    ],
    evaluation: {
      evaluationType: "GrowthPromotion",
      status: "Completed",
      outcome: "Conform",
      assignedAt: "2026-12-18T09:00:00Z",
      completedAt: "2026-12-20T09:00:00Z",
      completedByName: "Test Analyst 2",
      challenges: []
    },
    signatures: [],
    timeline: []
  };
}

export function makeEval(over: Partial<MediaEvaluationDetail> = {}): MediaEvaluationDetail {
  return {
    id: 41,
    mediaId: 100,
    media: makeLot(100),
    evaluationType: "GrowthPromotion",
    status: "InProgress",
    outcome: null,
    assignedAt: "2026-12-18T09:00:00Z",
    completedAt: null,
    completedByUserId: null,
    challenges: [
      {
        id: 88,
        version: 11,
        mediaEvaluationId: 41,
        organismId: 2,
        organism: { id: 2, scientificName: "Escherichia coli", atccNumber: "8739", commonName: null, description: null },
        cryovialId: null,
        cryovial: null,
        thawEventId: null,
        thawEvent: null,
        lyophilizedDiskId: null,
        lyophilizedDisk: null,
        challengeRole: null,
        initialInoculum: "~50 CFU",
        incubationId: null,
        incubation: null,
        oldMediaCount: null,
        newMediaCount: null,
        recoveryPercent: null,
        referenceMediaId: null,
        referenceMedia: null,
        referenceMediaLabel: null,
        growthObserved: null,
        observedDescription: null,
        expectedDescription: null,
        isTurbid: null,
        outcome: null,
        readAt: null,
        readByUserId: null,
        isReadyToRead: false,
        earliestReadingAt: null
      }
    ],
    ...over
  };
}

export function installAdapter(
  handler: (url: string, method: string, req: { headers: Record<string, unknown>; body: unknown }) => unknown | Promise<unknown>
) {
  const captured: CapturedReq[] = [];
  apiClient.defaults.adapter = async (config) => {
    const url = config.url ?? "";
    const method = (config.method ?? "get").toLowerCase();
    const headers = { ...config.headers.toJSON() };
    const body = config.data ? JSON.parse(String(config.data)) : undefined;
    captured.push({ method, url, headers, body });

    const result = await handler(url, method, { headers, body });
    if (result && typeof result === "object" && "__status" in result) {
      const r = result as { __status: number; __data: object };
      const resp: AxiosResponse = { config, data: r.__data, status: r.__status, statusText: String(r.__status), headers: new AxiosHeaders() };
      throw new AxiosError("Failed", undefined, config, undefined, resp);
    }
    return {
      config,
      data: { success: true, data: result },
      status: 200,
      statusText: "200",
      headers: new AxiosHeaders()
    };
  };
  return captured;
}

export function seedAuth(perms: string[]) {
  signInForTest(7);
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Nadia Head");
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_permissions", JSON.stringify(perms));
}

// A translation key that reached the screen: a top-level name of the text files followed by ".part", anywhere in a
// text (also with digits), and also in the attributes a screen reader speaks.
export const KEY_ROOTS = [...new Set([...Object.keys(labConfigEn), ...Object.keys(commonEn)])].join("|");
export const RAW_KEY = new RegExp(`(?<![\\w.@/-])(?:${KEY_ROOTS})(?:\\.[A-Za-z][A-Za-z0-9_]*)+`);

export function assertNoRawKeys(container: HTMLElement) {
  const bad: string[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (RAW_KEY.test(node.textContent ?? "")) bad.push(node.textContent ?? "");
  }
  container.querySelectorAll("[aria-label], [placeholder], [title]").forEach((element) => {
    for (const name of ["aria-label", "placeholder", "title"]) {
      const value = element.getAttribute(name) ?? "";
      if (RAW_KEY.test(value)) bad.push(value);
    }
  });
  expect(bad).toEqual([]);
}

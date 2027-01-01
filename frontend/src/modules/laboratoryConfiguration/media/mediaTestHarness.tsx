// Shared setup for the media page tests: the HTTP boundary (axios adapter) and data shaped as the server sends it.
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { render } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { i18n } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type {
  MediaEvaluationChallenge,
  MediaEvaluationDetail,
  MediaLot
} from "../mediaEvaluation/types/mediaEvaluationTypes";
import type { MediaSummary } from "./types/mediaSummaryTypes";

export interface CapturedReq {
  method: string;
  url: string;
  ifMatch: unknown;
  body: unknown;
}

export const ALL_PERMISSIONS = [
  PERMISSIONS.MEDIA_PREPARE,
  PERMISSIONS.MEDIA_RELEASE,
  PERMISSIONS.TEST_WORKFLOW_EXECUTE,
  PERMISSIONS.CRYOVIALS_MANAGE,
  PERMISSIONS.MATERIALS_MANAGE,
  PERMISSIONS.AUDIT_VIEW
];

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

export function seedAuth(permissions: string[] = ALL_PERMISSIONS) {
  signInForTest(7);
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Nadia Head");
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

export const fail = (status: number, message = "Server said no") => ({ __status: status, __data: { message } });

// Every request goes to the handler; a path it does not answer gets an empty list.
export function installAdapter(handler: (url: string, method: string, body: unknown) => unknown) {
  const captured: CapturedReq[] = [];
  apiClient.defaults.adapter = async (config) => {
    const url = config.url ?? "";
    const method = (config.method ?? "get").toLowerCase();
    const headers = config.headers.toJSON() as Record<string, unknown>;
    const body =
      typeof config.data === "string" ? (JSON.parse(config.data) as unknown) : (config.data as unknown);
    captured.push({ method, url, ifMatch: headers["If-Match"], body });
    const result = (await handler(url, method, body)) ?? [];
    if (result && typeof result === "object" && "__status" in result) {
      const r = result as { __status: number; __data: object };
      const response: AxiosResponse = {
        config, data: r.__data, status: r.__status, statusText: String(r.__status), headers: new AxiosHeaders()
      };
      throw new AxiosError("Failed", undefined, config, undefined, response);
    }
    return { config, data: { success: true, data: result }, status: 200, statusText: "200", headers: new AxiosHeaders() };
  };
  return captured;
}

export function renderRoutes(routes: RouteObject[], entry: string | { pathname: string; state: unknown }) {
  const router = createMemoryRouter(routes, { initialEntries: [entry] });
  const view = render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </PinnedLightTheme>
    </I18nextProvider>
  );
  return { router, ...view };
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

export function disk(id: number, over: Record<string, unknown> = {}) {
  return {
    ...MATERIAL,
    id,
    materialType: "LyophilizedMicroorganism",
    materialName: `Disk ${id}`,
    batchNumber: `LY-${id}`,
    organismId: 2,
    quantityRemaining: 5,
    status: "InStock",
    ...over
  };
}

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
    autoclaveProgram: "P01",
    loadType: "Media",
    temperature: 121,
    cycleTime: 15,
    cycleNumber: 412,
    ph: 7.3,
    expiryDate: "2027-12-01T00:00:00Z",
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

export function makeSummary(lot: MediaLot, over: Partial<MediaSummary> = {}): MediaSummary {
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
    additives: [],
    evaluation: null,
    signatures: [],
    timeline: [],
    ...over
  };
}

export function makeChallenge(over: Partial<MediaEvaluationChallenge> = {}): MediaEvaluationChallenge {
  return {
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
    earliestReadingAt: null,
    ...over
  };
}

export function makeEvaluation(challenges: MediaEvaluationChallenge[]): MediaEvaluationDetail {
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
    challenges
  };
}

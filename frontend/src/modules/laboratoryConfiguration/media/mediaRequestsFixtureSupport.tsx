// Shared setup of the media request fixture tests.
import { AxiosHeaders, type AxiosResponse } from "axios";
import { render } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { i18n } from "../../../i18n";
import { apiClient } from "../../../services/apiClient";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { MediaEvaluationRecordPage } from "../mediaEvaluation/MediaEvaluationRecordPage";
import type { MediaEvaluationDetail, MediaLot } from "../mediaEvaluation/types/mediaEvaluationTypes";

export interface CapturedRequest {
  method: string | undefined;
  url: string | undefined;
  params: unknown;
  headers: Record<string, unknown>;
  body: unknown;
}

export const originalAdapter = apiClient.defaults.adapter;

export const DEHYDRATED_MATERIAL = {
  id: 301,
  sectionId: 1,
  materialType: "DehydratedMedia",
  customType: null,
  materialName: "Tryptic Soy Agar Powder",
  manufacturerName: "Oxoid",
  batchNumber: "OX-2601",
  receivingDate: "2026-01-10",
  expiryDate: "2028-01-10",
  code: "DM-001",
  location: "Shelf A",
  mediaProductId: 9,
  organismId: null,
  atccNumber: null,
  quantityReceived: 500,
  quantityRemaining: 400,
  unit: "Gram",
  minimumStockLevel: 50,
  status: "InStock"
};

export const ADDITIVE_MATERIAL = {
  id: 305,
  sectionId: 1,
  materialType: "Supplement",
  customType: null,
  materialName: "Sheep Blood Defibrinated",
  manufacturerName: "Oxoid",
  batchNumber: "SB-01",
  receivingDate: "2026-01-10",
  expiryDate: "2028-01-10",
  code: "MAT-09",
  location: "Fridge A",
  mediaProductId: null,
  organismId: null,
  atccNumber: null,
  quantityReceived: 100,
  quantityRemaining: 80,
  unit: "mL",
  minimumStockLevel: 10,
  status: "InStock",
  approvalStatus: "Approved"
};

export const DISK_MATERIAL = {
  id: 410,
  sectionId: 1,
  materialType: "LyophilizedMicroorganism",
  customType: null,
  materialName: "E. coli disk",
  manufacturerName: "Thermo",
  batchNumber: "LD-410",
  receivingDate: "2026-01-10",
  expiryDate: "2099-12-31",
  code: "LD-01",
  location: "Fridge",
  mediaProductId: null,
  organismId: 2,
  atccNumber: "8739",
  quantityReceived: 10,
  quantityRemaining: 5,
  unit: "Disk",
  minimumStockLevel: 1,
  status: "InStock"
};

export const AUTOCLAVE = {
  id: 41,
  name: "Autoclave Alpha",
  code: "AC-01",
  type: "Autoclave",
  sectionId: 1
};

export const AUTOCLAVE_PROGRAM = {
  id: 501,
  equipmentId: 41,
  programCode: "P01",
  programName: "Prepared media",
  loadType: "Media",
  temperature: 121,
  cycleTimeMinutes: 15,
  isActive: true
};

export const INCUBATOR = {
  id: 61,
  name: "Incubator 1",
  code: "INC-01",
  type: "Incubator",
  sectionId: 1
};

export const FRIDGE = {
  id: 71,
  code: "FR-01",
  instrumentType: "Refrigerator",
  manufacturerName: "Liebherr",
  location: "Room 2",
  sectionId: 1,
  status: "Active"
};

export const BASE_LOT: MediaLot = {
  id: 100,
  version: 7,
  materialId: 301,
  material: DEHYDRATED_MATERIAL as unknown as MediaLot["material"],
  lotNumber: "TSA-100",
  manufacturerLot: "OX-2601",
  manufacturerName: "Oxoid",
  totalWeight: 40,
  totalVolume: "1000 mL",
  autoclaveEquipmentId: 41,
  autoclaveProgram: "P01: Prepared media",
  loadType: "Media",
  temperature: 121,
  cycleTime: 15,
  cycleNumber: 412,
  ph: 7.3,
  expiryDate: "2099-06-30T00:00:00Z",
  preparedAt: "2026-12-18T08:00:00Z",
  preparedByUserId: 1,
  status: "Active",
  approvalStatus: "Approved",
  approvedByUserId: 2,
  approvedAt: "2026-12-19T08:00:00Z",
  isReleasedForUse: true
};

export const PRIOR_LOT: MediaLot = {
  ...BASE_LOT,
  id: 95,
  lotNumber: "TSA-095",
  preparedAt: "2026-12-05T08:00:00Z"
};

export const CRYOVIAL = {
  id: 9,
  version: 3,
  code: "CV-104",
  organismId: 2,
  approvalStatus: "Approved",
  isDestroyed: false,
  isExpired: false,
  expiryDate: "2099-01-01T00:00:00Z",
  vialsRemaining: 4,
  numberOfVialsPrepared: 10
};

export const THAWED_OPTION = {
  thawEventId: 301,
  cryovialId: 9,
  cryovialCode: "CV-104",
  thawedAt: "2026-12-29T10:00:00Z",
  thawedByUserId: 7,
  thawedByName: "Alice Analyst",
  notes: null,
  usedInMediaLots: []
};

export function makeEvaluation(over: Partial<MediaEvaluationDetail> = {}): MediaEvaluationDetail {
  return {
    id: 31,
    mediaId: 100,
    media: { ...BASE_LOT, status: "Prepared", approvalStatus: "PendingReview", isReleasedForUse: false },
    evaluationType: "GrowthPromotion",
    status: "InProgress",
    outcome: null,
    assignedAt: "2026-12-20T08:00:00Z",
    completedAt: null,
    completedByUserId: null,
    challenges: [
      {
        id: 88,
        version: 11,
        mediaEvaluationId: 31,
        organismId: 2,
        organism: { id: 2, scientificName: "E. coli", atccNumber: "8739", commonName: null, description: null },
        cryovialId: null,
        cryovial: null,
        thawEventId: null,
        thawEvent: null,
        lyophilizedDiskId: null,
        lyophilizedDisk: null,
        challengeRole: null,
        initialInoculum: "10-100 CFU",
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
        expectedDescription: "Metallic sheen colonies",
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

export function installAdapter(handler: (url: string, method: string, config: { params?: unknown; data?: unknown }) => unknown) {
  const captured: CapturedRequest[] = [];
  apiClient.defaults.adapter = (config) => {
    const url = config.url ?? "";
    const method = (config.method ?? "get").toLowerCase();
    const body = config.data instanceof FormData
      ? Array.from(config.data.entries()).map(([k, v]) => [k, v instanceof File ? `File:${v.name}` : v])
      : config.data ? JSON.parse(String(config.data)) : undefined;
    captured.push({
      method,
      url,
      params: config.params,
      headers: { ...config.headers.toJSON() },
      body
    });
    const data = handler(url, method, { params: config.params, data: body });
    const response: AxiosResponse = {
      config,
      data: { success: true, data },
      status: 200,
      statusText: "200",
      headers: new AxiosHeaders()
    };
    return Promise.resolve(response);
  };
  return captured;
}

export function wrap(node: React.ReactElement) {
  return render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter>{node}</MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    </I18nextProvider>
  );
}

// The evaluation steps on their record page, at its real address.
export function wrapRecord(id: number) {
  const router = createMemoryRouter(
    [{ path: "/laboratory-configuration/media-evaluation/:id", element: <MediaEvaluationRecordPage /> }],
    { initialEntries: [`/laboratory-configuration/media-evaluation/${id}`] }
  );
  return render(
    <I18nextProvider i18n={i18n}>
      <PinnedLightTheme>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </PinnedLightTheme>
    </I18nextProvider>
  );
}

import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import type {
  DisposalItemDto,
  DisposalRequestDetailDto,
  DisposalRequestSummaryDto,
  RetainedSampleDetailDto,
  RetainedSampleSummaryDto,
  RetentionRuleDto,
  StorageLocationDto
} from "../../services/retentionService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";

export const sampleLocationRoom: StorageLocationDto = {
  id: 1,
  code: "RM-01",
  name: "Archive Room",
  level: "Room",
  parentId: null,
  parentCode: null,
  parentName: null,
  equipmentId: null,
  equipmentCode: null,
  equipmentStatus: null,
  gridRows: null,
  gridColumns: null,
  sectionId: 2,
  sectionName: "Physicochemical",
  isActive: true,
  notes: null,
  occupiedCount: 0,
  version: 1,
  storageCondition: "15–25 °C"
};

export const sampleLocationBox: StorageLocationDto = {
  id: 2,
  code: "BX-01",
  name: "Box A",
  level: "Box",
  parentId: 1,
  parentCode: "RM-01",
  parentName: "Archive Room",
  equipmentId: null,
  equipmentCode: null,
  equipmentStatus: null,
  gridRows: 8,
  gridColumns: 12,
  sectionId: 2,
  sectionName: "Physicochemical",
  isActive: true,
  notes: null,
  occupiedCount: 1,
  version: 3,
  storageCondition: "2–8 °C"
};

export const retainedSummary: RetainedSampleSummaryDto = {
  id: 10,
  number: "RS-2026-00010",
  sampleId: 100,
  sampleReferenceNumber: "FP-2026-0100",
  sampleCategory: "FinishedProduct",
  itemName: "Paracetamol 500 mg",
  batchNumber: "B-42",
  controlNumber: "CTRL-10",
  initialQuantity: 50,
  remainingQuantity: 40,
  unit: "g",
  locationId: 2,
  locationCode: "BX-01",
  locationName: "Box A",
  position: "A1",
  status: "InStorage",
  retentionEndDate: "2027-06-30",
  lastCheckedOutAtUtc: null,
  lastCheckedOutByUserId: null,
  lastCheckedOutByName: null,
  createdAtUtc: "2026-06-30T10:00:00Z",
  version: 4,
  sectionId: 2
};

export const retainedDetail: RetainedSampleDetailDto = {
  summary: retainedSummary,
  events: [
    {
      id: 101,
      kind: "Registered",
      actorUserId: 12,
      actorName: "Sam Section",
      occurredAtUtc: "2026-06-30T10:00:00Z",
      fromLocationId: null,
      fromLocationCode: null,
      fromPosition: null,
      toLocationId: 2,
      toLocationCode: "BX-01",
      toPosition: "A1",
      quantityDelta: 50,
      reason: "Registered at sample review.",
      oosInvestigationId: null,
      oosNumber: null,
      fromUserId: null,
      toUserId: null,
      toSectionId: 2,
      purpose: null,
      correctsEventId: null
    }
  ]
};

export const retentionRule: RetentionRuleDto = {
  id: 5,
  sectionId: 2,
  category: "FinishedProduct",
  itemId: null,
  basis: "MonthsAfterReceipt",
  months: 24,
  isActive: true,
  version: 2
};

export const disposalRequestSummary: DisposalRequestSummaryDto = {
  id: 30,
  number: "DR-2026-0001",
  sectionId: 2,
  status: "Draft",
  requestedByUserId: null,
  approvedByUserId: null,
  version: 1
};

export const disposalItem = (over: Partial<DisposalItemDto> = {}): DisposalItemDto => ({
  retainedSampleId: 10,
  number: "RS-2026-00010",
  removedReason: null,
  disposedAtUtc: null,
  disposedByUserId: null,
  method: null,
  sampleReferenceNumber: "FP-2026-0100",
  itemName: "Paracetamol 500 mg",
  batchNumber: "B-42",
  remainingQuantity: 40,
  unit: "g",
  retentionEndDate: "2027-06-30",
  locationCode: "BX-01",
  position: "A1",
  ...over
});

export const disposalRequestDetail: DisposalRequestDetailDto = {
  summary: disposalRequestSummary,
  items: [disposalItem()],
  signatures: [],
  signatureMeanings: {
    DisposalRequested: "Disposal requested",
    DisposalApproved: "Disposal approved"
  }
};

export const refusal = (message: string) => ({ response: { data: { message } } });

export function renderRetention(
  node: ReactNode,
  permissions: string[] = [],
  userId = 12,
  path = "/retention/samples"
) {
  localStorage.setItem("microlims_user_id", String(userId));
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="*" element={node} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import type { Chamber, ProtocolDetail, Pull, Signature, StorageCondition } from "../../services/stabilityService";

export const chamber: Chamber = { id: 24, code: "CH-01", name: "Chamber A", version: 8, calibrationCurrent: true, storageConditionId: 8 };
export const storage: StorageCondition = {
  id: 8, code: "25/60", name: "25 C / 60% RH", temperatureC: 25, temperatureToleranceC: 2,
  relativeHumidityPct: 60, relativeHumidityTolerancePct: 5, isActive: true, version: 5
};
export const signature: Signature = {
  id: 1, entityType: "StabilityReport", entityId: 2, signer: "Rina Read",
  signedAtUtc: "2036-09-08T10:15:00Z", meaning: "StabilityReportApproved", meaningText: "Report approved for issue", comment: null
};
export const detail: ProtocolDetail = {
  protocol: {
    id: 42, title: "Lots in storage", number: "STB-2036-042", itemId: 3, sectionId: 2, reason: "Ongoing programme",
    studyType: "Ongoing", status: "Draft", authoredByUserId: null, authoredAtUtc: null, authorSignatureId: null,
    approvedByUserId: null, approvedAtUtc: null, approvalSignatureId: null, discontinuedReason: null, version: 19
  },
  batches: [], conditions: [], timePoints: [], tests: [], amendments: [], discontinuations: [], limitSets: [], limits: [], signatures: [],
  signatureMeanings: {
    StabilityProtocolAuthored: "Server author statement",
    StabilityProtocolApproved: "Server approval statement",
    StabilityAmendmentAuthored: "Server amendment author statement",
    StabilityAmendmentApproved: "Server amendment approval statement",
    StabilityDiscontinued: "Server discontinuation statement",
    StabilityTimeZeroLinked: "Server time zero statement",
    StabilityPullJustified: "Server calibration statement",
    StabilityPullReplacedLate: "Server late replacement statement",
    StabilityPullClosedMissed: "Server closed as missed statement",
    StabilityConclusionSigned: "Server conclusion statement",
    StabilityReportApproved: "Server report approval statement"
  },
  chambers: [chamber], testCodes: ["ASSAY"]
};
export const pull: Pull = {
  id: 7, placementId: 8, timePointId: 6, targetDate: "2036-09-09", windowStart: "2036-09-08", windowEnd: "2036-09-10",
  status: "Scheduled", limitSetId: null, sampleId: null, pulledByUserId: null, pulledAtUtc: null, unitsTaken: null,
  equipmentId: null, calibrationJustification: null, justificationSignatureId: null, timeZeroSignatureId: null,
  deviationRecordId: null, version: 3, canPullNow: true, pullBlockedReason: null
};
export const refusal = (message: string) => ({ response: { data: { message } } });

export function renderStability(node: ReactNode, permissions: string[] = [], id = 12, path = "/stability/studies/42") {
  localStorage.setItem("microlims_user_id", String(id));
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(<PinnedLightTheme><AuthProvider><MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/stability/studies/:id/*" element={node} />
      <Route path="*" element={node} />
    </Routes>
  </MemoryRouter></AuthProvider></PinnedLightTheme>);
}

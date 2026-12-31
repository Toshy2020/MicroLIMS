import type { BatchReceiveRequest, SampleCategoryKey } from "../types/receivingTypes";
import { effective, type ItemDetails, type LabMode, type SampleRow, type SharedValues } from "./model";
import { isChemistryCleaning, retentionLabChoices } from "./checks";
import { afterCleaningPreparation, emPreparation, waterPreparation } from "./locations";

// The sampling time is optional; the server checks it is not after the receipt.
const iso = (value: string) => (value ? new Date(value).toISOString() : null);

// Every sample is sent with its own values; the server never sees "shared" ones.
export function buildBatchRequest(
  category: SampleCategoryKey,
  rows: SampleRow[],
  shared: SharedValues,
  labMode: LabMode,
  // What is known about each chosen item, to tell whether the retention laboratory is offered.
  details: Record<number, ItemDetails>
): BatchReceiveRequest {
  const sectionId = labMode.kind === "fixed" ? labMode.sectionId : undefined;
  switch (category) {
    case "product":
    case "rm":
    case "pm":
      return {
        category: "Product",
        items: rows.map((r) => {
          const values = effective(r, shared);
          // Sent only when the choice is on the screen for this sample.
          const offered = labMode.kind === "choose" ? retentionLabChoices(r, details[r.itemId as number]?.labs) : [];
          return {
            itemId: r.itemId as number,
            ...(values.customerId != null ? { customerId: values.customerId } : {}),
            causeOfTestingId: values.causeOfTestingId as number,
            sampleQuantity: r.sampleQuantity ?? "",
            sampledBy: values.sampledBy,
            batchNumber: r.batchNumber ?? "",
            controlNumber: r.controlNumber ?? "",
            mfgDate: r.mfgDate || null,
            expDate: r.expDate || null,
            productionStage: category === "product" ? r.productionStage || null : null,
            targetSectionIds: sectionId !== undefined ? [sectionId] : r.targetSectionIds ?? [],
            grade: r.gradeOptions?.length ? r.grade || null : null,
            ...(r.retentionQuantity?.trim() && r.retentionQuantityUnit?.trim()
              ? {
                  retentionQuantity: Number(r.retentionQuantity.trim()),
                  retentionQuantityUnit: r.retentionQuantityUnit.trim(),
                  ...(offered.some((lab) => lab.sectionId === r.retentionSectionId)
                    ? { retentionSectionId: r.retentionSectionId }
                    : {})
                }
              : {})
          };
        })
      };
    case "water":
      return {
        category: "Water",
        water: rows.map((r) => {
          const values = effective(r, shared);
          return {
            waterDepartmentId: r.departmentId as number,
            causeOfTestingId: values.causeOfTestingId as number,
            sampleQuantity: r.sampleQuantity ?? "",
            sampledBy: values.sampledBy,
            controlNumber: r.controlNumber ?? "",
            sampledAt: iso(values.sampledAt),
            labSectionId: sectionId,
            ...(r.choice && !r.chooseLater ? { preparation: waterPreparation(r) } : {})
          };
        })
      };
    case "em":
      return {
        category: "EM",
        em: rows.map((r) => {
          const values = effective(r, shared);
          return {
            departmentId: r.departmentId as number,
            causeOfTestingId: values.causeOfTestingId as number,
            sampledBy: values.sampledBy,
            controlNumber: r.controlNumber ?? "",
            sampledAt: iso(values.sampledAt),
            ...(r.choice && !r.chooseLater ? { preparation: emPreparation(r) } : {})
          };
        })
      };
    case "ac":
      return {
        category: "AfterCleaning",
        afterCleaning: rows.map((r) => {
          const values = effective(r, shared);
          return {
            machineId: r.machineId as number,
            causeOfTestingId: values.causeOfTestingId as number,
            sampledBy: values.sampledBy,
            controlNumber: r.controlNumber ?? "",
            previousProductName: r.previousProductName?.trim() || null,
            previousProductBatchNumber: (r.previousProductBatchNumber ?? "").trim(),
            sampledAt: iso(values.sampledAt),
            labSectionId: sectionId,
            previousProductItemId: r.previousProductItemId ?? null,
            techniques: isChemistryCleaning(labMode) && r.techniques ? r.techniques : null,
            ...(r.choice && !r.chooseLater ? { preparation: afterCleaningPreparation(r) } : {})
          };
        })
      };
  }
}

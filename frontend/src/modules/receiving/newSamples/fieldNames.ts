import type { TFunction } from "i18next";

// Server and check field names to the control that shows them.
export function controlOf(field: string): string {
  if (field === "previousProductItemId" || field === "previousProductName") return "previousProduct";
  if (field === "waterDepartmentId") return "departmentId";
  if (field === "mfgDateIncomplete") return "mfgDate";
  if (field === "expDateIncomplete") return "expDate";
  if (field === "monitoringOccurrenceIds") return "preparation";
  return field;
}

// The caption of a control, as the error summary, the column head and the paste window name it.
export function fieldLabel(control: string, t: TFunction<"receiving">): string {
  switch (control) {
    case "itemId": return t("grid.headers.item");
    case "targetSectionIds": return t("grid.headers.laboratories");
    case "grade": return t("grid.headers.grade");
    case "coaFile": return t("grid.headers.supplierCoa");
    case "previousProduct": return t("grid.headers.previousProduct");
    case "techniques": return t("grid.headers.techniques");
    case "previousProductBatchNumber": return t("paste.columns.previousProductBatchNumber");
    case "productionStage": return t("grid.headers.productionStage");
    case "departmentId": return t("grid.headers.department");
    case "preparation": return t("newSamples.locations.label");
    case "storageCondition": return t("newSamples.locations.storageCondition");
    case "storageTimeHours": return t("newSamples.locations.storageHours");
    case "machineId": return t("grid.headers.machine");
    case "causeOfTestingId": return t("paste.choiceColumns.causeOfTestingId");
    case "sampleQuantity": return t("paste.columns.sampleQuantity");
    case "sampledBy": return t("paste.columns.sampledBy");
    case "customerId": return t("newSamples.customer");
    case "sampledAt": return t("paste.columns.sampledAt");
    case "batchNumber": return t("paste.columns.batchNumber");
    case "controlNumber": return t("paste.columns.controlNumber");
    case "mfgDate": return t("paste.columns.mfgDate");
    case "expDate": return t("paste.columns.expDate");
    case "retentionQuantity": return t("grid.headers.retentionQuantity");
    case "retentionQuantityUnit": return t("newSamples.retentionUnit");
    default: return t("newSamples.sample");
  }
}

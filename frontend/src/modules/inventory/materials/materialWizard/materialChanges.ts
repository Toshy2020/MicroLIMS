import { formatLabCalendarDate } from "../../../../utils/formatDate";
import type { SaveMaterialPayload } from "../services/MaterialService";
import type { MaterialItem } from "../types/materialTypes";
import { toMaterialPayload, type MaterialFormModel, type MaterialModelContext } from "./materialFormModel";
import { typeText, wizardText } from "./wizardText";

export interface MaterialChange {
  // The field of the step summaries this change belongs to.
  field: string;
  label: string;
  before: string;
  after: string;
}

type Key = keyof SaveMaterialPayload;

/**
 * What an edit would send differently from the record as it is. The two request bodies are compared,
 * so nothing that would be saved can be missing: numbers compare by value, dates are whole calendar
 * days, and "no value" differs from zero.
 */
export function materialChanges(
  original: MaterialFormModel,
  model: MaterialFormModel,
  context: (model: MaterialFormModel) => MaterialModelContext,
  stored: MaterialItem
): MaterialChange[] {
  const before = toMaterialPayload(original, context(original));
  const after = toMaterialPayload(model, context(model));
  const rows: MaterialChange[] = [];
  const differs = (key: Key) => !Object.is(before[key] ?? null, after[key] ?? null);
  const text = (value: unknown) => (value === null || value === undefined || value === "" ? "—" : String(value));

  const add = (field: string, label: string, show: (body: SaveMaterialPayload, form: MaterialFormModel) => string) =>
    rows.push({ field, label, before: show(before, original), after: show(after, model) });
  const plain = (key: Key, label: string, field: string = key) => {
    if (differs(key)) add(field, wizardText(label), (body) => text(body[key]));
  };
  const day = (key: "receivingDate" | "expiryDate", label: string) => {
    if (differs(key)) add(key, wizardText(label), (body) => (body[key] ? formatLabCalendarDate(body[key]) : "—"));
  };
  // A quantity is read with its unit, so a changed unit changes both.
  const amount = (key: "quantityReceived" | "minimumStockLevel", label: string) => {
    if (differs(key) || (differs("unit") && (before[key] ?? after[key]) !== null)) {
      add(key, wizardText(label), (body) => (body[key] === null ? "—" : `${body[key]} ${body.unit}`));
    }
  };
  // A linked record is named by the material it gave the lot, with its number when the name is the same.
  const link = (key: "mediaProductId" | "referenceOrganismId" | "materialMasterEntryId" | "organismId", label: string) => {
    if (!differs(key)) return;
    const sameName = original.materialName === model.materialName;
    add(key, wizardText(label), (body, form) => {
      if (body[key] === null || body[key] === undefined) return "—";
      const known = body[key] === stored[key] ? stored.materialName : form.materialName;
      return sameName ? `${known} (#${body[key]})` : known;
    });
  };

  if (differs("materialType")) add("materialType", wizardText("wizard.material.type"), (body) => typeText(body.materialType));
  plain("customType", "wizard.changes.customType", "materialType");
  plain("materialName", "wizard.material.name");
  plain("code", "wizard.material.code");
  plain("manufacturerName", "wizard.material.manufacturer");
  plain("purity", "wizard.material.purity");
  plain("moisturePercent", "wizard.material.moisture");
  link("mediaProductId", "wizard.changes.mediaProduct");
  link("referenceOrganismId", "wizard.changes.referenceOrganism");
  link("organismId", "wizard.changes.organism");
  plain("atccNumber", "wizard.changes.atccNumber");
  link("materialMasterEntryId", "wizard.changes.masterEntry");
  plain("batchNumber", "wizard.lot.batchLot");
  plain("location", "wizard.lot.storageLocation");
  amount("quantityReceived", "wizard.lot.quantity");
  amount("minimumStockLevel", "wizard.lot.minLevel");
  plain("storageCondition", "wizard.lot.storageCondition");
  day("receivingDate", "wizard.dates.receiving");
  day("expiryDate", "wizard.dates.expiry");
  return rows;
}

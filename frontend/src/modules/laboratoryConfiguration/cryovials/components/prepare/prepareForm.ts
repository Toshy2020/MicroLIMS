import type { TFunction } from "i18next";
import type { PanelRow, PrepareCryovialPayload } from "../../types/cryovialTypes";
import type { EquipmentItem } from "../../../../inventory/equipment/types/equipmentTypes";

export interface PrepareForm {
  materialId: number | "";
  numberOfVialsPrepared: string;
  discsUsed: string;
  expiryDate: string;
  storageEquipmentId: number | "";
  physicalCheckConfirmed: boolean;
  physicalCheckText: string;
}

export const EMPTY_FORM: PrepareForm = {
  materialId: "",
  numberOfVialsPrepared: "",
  discsUsed: "",
  expiryDate: "",
  storageEquipmentId: "",
  physicalCheckConfirmed: false,
  physicalCheckText: ""
};

export const emptyRow = (): PanelRow => ({
  mediaId: "",
  incubatorEquipmentId: "",
  incubationStart: "",
  incubationEnd: "",
  observationText: ""
});

export const isDirtyForm = (form: PrepareForm, panel: PanelRow[]) =>
  Object.entries(form).some(([key, value]) => value !== EMPTY_FORM[key as keyof PrepareForm]) ||
  panel.length > 1 ||
  Object.values(panel[0] ?? {}).some((value) => value !== "");

// Eligible storage equipment: a freezer or deep freezer in service.
export const isEligibleFreezer = (e: EquipmentItem) => {
  const type = (e.instrumentType || "").trim().toLowerCase();
  const status = String(e.status);
  return type.includes("freezer") && (status === "InService" || status === "0");
};

export function validatePrepare(t: TFunction<"labConfig">, form: PrepareForm, panel: PanelRow[]): string | null {
  if (!form.materialId) return t("cryovials.prepare.errors.material");
  if (!form.numberOfVialsPrepared || Number(form.numberOfVialsPrepared) <= 0) return t("cryovials.prepare.errors.vials");
  if (form.discsUsed === "" || Number(form.discsUsed) < 0) return t("cryovials.prepare.errors.discs");
  if (!form.expiryDate) return t("cryovials.prepare.errors.expiry");
  if (!form.storageEquipmentId) return t("cryovials.prepare.errors.storage");
  if (!form.physicalCheckConfirmed) return t("cryovials.prepare.errors.physical");
  if (panel.length === 0) return t("cryovials.prepare.errors.panelRequired");
  for (let i = 0; i < panel.length; i++) {
    const r = panel[i];
    if (!r.mediaId) return t("cryovials.prepare.errors.rowMedia", { row: i + 1 });
    if (!r.incubatorEquipmentId) return t("cryovials.prepare.errors.rowIncubator", { row: i + 1 });
    if (!r.incubationStart) return t("cryovials.prepare.errors.rowStart", { row: i + 1 });
    if (!r.incubationEnd) return t("cryovials.prepare.errors.rowEnd", { row: i + 1 });
  }
  return null;
}

export function preparePayload(form: PrepareForm, panel: PanelRow[], storage: EquipmentItem | undefined): PrepareCryovialPayload {
  return {
    materialId: Number(form.materialId),
    numberOfVialsPrepared: Number(form.numberOfVialsPrepared),
    expiryDate: form.expiryDate,
    storageCondition: storage ? `${storage.instrumentType}, ${storage.manufacturerName} (${storage.code})` : "",
    physicalCheckConfirmed: form.physicalCheckConfirmed,
    physicalCheckText: form.physicalCheckText,
    discsUsed: Number(form.discsUsed),
    panel: panel.map((r) => ({
      mediaId: Number(r.mediaId),
      incubatorEquipmentId: Number(r.incubatorEquipmentId),
      incubationStart: r.incubationStart,
      incubationEnd: r.incubationEnd,
      observationText: r.observationText || ""
    }))
  };
}

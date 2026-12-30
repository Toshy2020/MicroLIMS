import type { AdditiveRow } from "../components/mediaAdditives";

export interface MediaPreparationFormState {
  materialId?: number | "";
  totalWeight?: string;
  totalVolume?: string;
  autoclaveEquipmentId?: number | "";
  autoclaveProgramId?: number | "";
  autoclaveProgram?: string;
  loadType?: string;
  temperature?: number | "";
  cycleTime?: number | "";
  cycleNumber?: string;
  ph?: string;
  expiryDate?: string;
}

export interface MediaDraftValues extends MediaPreparationFormState {
  additives?: AdditiveRow[];
}

// The server stamps the lot's preparation date from its UTC clock and checks
// the expiry against that date, so compare against the UTC date here too.
export function utcTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// Explicit allow-list of fields stored in the tablet draft.
export function pickMediaDraft(v: MediaDraftValues): Partial<MediaDraftValues> {
  return {
    materialId: v.materialId,
    totalWeight: v.totalWeight,
    totalVolume: v.totalVolume,
    autoclaveEquipmentId: v.autoclaveEquipmentId,
    autoclaveProgramId: v.autoclaveProgramId,
    autoclaveProgram: v.autoclaveProgram,
    loadType: v.loadType,
    temperature: v.temperature,
    cycleTime: v.cycleTime,
    cycleNumber: v.cycleNumber,
    ph: v.ph,
    expiryDate: v.expiryDate,
    additives: (v.additives ?? []).map((a) => ({
      key: a.key,
      kind: a.kind,
      sourceId: a.sourceId,
      quantity: a.quantity,
      unit: a.unit
    }))
  };
}

export type MediaFieldKey =
  | "materialId"
  | "totalWeight"
  | "totalVolume"
  | "autoclaveEquipmentId"
  | "autoclaveProgram"
  | "cycleNumber"
  | "ph"
  | "expiryDate";

export const MEDIA_FIELD_MAP: Record<string, MediaFieldKey> = {
  materialid: "materialId",
  totalweight: "totalWeight",
  totalvolume: "totalVolume",
  autoclaveequipmentid: "autoclaveEquipmentId",
  autoclaveprogram: "autoclaveProgram",
  cyclenumber: "cycleNumber",
  ph: "ph",
  expirydate: "expiryDate"
};

export function matchMediaField(text: string): MediaFieldKey | null {
  if (/\bweight\b/i.test(text)) return "totalWeight";
  if (/\bvolume\b/i.test(text)) return "totalVolume";
  if (/\bcycle\s*number\b/i.test(text)) return "cycleNumber";
  if (/\bph\b/i.test(text)) return "ph";
  if (/\bexpiry/i.test(text)) return "expiryDate";
  if (/\bprogram\b/i.test(text)) return "autoclaveProgram";
  if (/\bautoclave\b/i.test(text)) return "autoclaveEquipmentId";
  if (/\bmaterial|dehydrated/i.test(text)) return "materialId";
  return null;
}

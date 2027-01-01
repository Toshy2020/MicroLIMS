import type { TFunction } from "i18next";
import type {
  EquipmentActivity,
  EquipmentInUse,
  EquipmentItem,
  EquipmentUseStatus
} from "./types/equipmentTypes";

// Filter values an older address or saved view may still carry.
export const LEGACY_KPI: Record<string, EquipmentUseStatus | undefined> = {
  in_service: "ReadyToUse",
  out_of_service: "OutOfService",
  calibration_overdue: "CalibrationOverdue"
};

export const LEGACY_STATUS: Record<string, EquipmentUseStatus | undefined> = {
  InService: "ReadyToUse",
  OutOfService: "OutOfService",
  Retired: "Retired"
};

export const CALIBRATION_RANGES = ["overdue", "due_30", "due_60", "valid"] as const;

// Due, overdue and "soon" are the server's answers; the browser clock is never used.
export function matchesCalibrationRange(item: EquipmentItem, range: string): boolean {
  const days = item.daysToCalibrationDue;
  switch (range) {
    case "overdue":
      return item.isCalibrationOverdue;
    case "due_30":
      return item.calibrationDueSoon;
    case "due_60":
      return item.useStatus !== "Retired" && days !== null && days >= 0 && days <= 60;
    case "valid":
      return !item.isCalibrationOverdue;
    default:
      return true;
  }
}

/** "1 incubation", "12 media lots": one entry per kind of thing now inside the instrument. */
export function inUseParts(entry: EquipmentInUse, t: TFunction): string[] {
  return entry.kinds.map((k) => t(`equipment.inUse.${k.kind}`, { count: k.count }));
}

export function activityKindLabel(activity: EquipmentActivity, t: TFunction): string {
  return t(`equipment.activityKind.${activity.kind}`);
}

/** The page of the record an activity is about, when the app has one. */
export function activityRoute(activity: EquipmentActivity): string | null {
  if (activity.entityId == null) return null;
  switch (activity.entityType) {
    case "Sample":
      return "/receiving-testing";
    case "Media":
      return "/laboratory-configuration/media";
    case "Cryovial":
      return "/laboratory-configuration/cryovials";
    default:
      return null;
  }
}

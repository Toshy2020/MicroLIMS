import type { TFunction } from "i18next";
import type { LimitValues } from "../../../components/configHierarchy";
import { formatLimitConflict } from "./placeErrors";

export interface LimitGroup {
  alertLimit: string;
  actionLimit: string;
  specLimit: string;
  unit: string;
  limitType: LimitValues["limitType"];
  lowerLimit: number | null;
  upperLimit: number | null;
  lowerInclusive: boolean;
  upperInclusive: boolean;
  expectedResultText: string;
}

export function toLimitGroup(v?: Partial<LimitValues> | null): LimitGroup {
  return {
    alertLimit: v?.alertLimit ?? "",
    actionLimit: v?.actionLimit ?? "",
    specLimit: v?.specLimit ?? "",
    unit: v?.unit ?? "",
    limitType: v?.limitType ?? null,
    lowerLimit: v?.lowerLimit ?? null,
    upperLimit: v?.upperLimit ?? null,
    lowerInclusive: v?.lowerInclusive ?? true,
    upperInclusive: v?.upperInclusive ?? true,
    expectedResultText: v?.expectedResultText ?? ""
  };
}

export function sameLimitGroup(a: LimitGroup, b: LimitGroup, isCount: boolean): boolean {
  if (isCount) {
    return (
      a.alertLimit === b.alertLimit &&
      a.actionLimit === b.actionLimit &&
      a.specLimit === b.specLimit &&
      a.unit === b.unit
    );
  }
  return (
    (a.limitType ?? "Range") === (b.limitType ?? "Range") &&
    Object.is(a.lowerLimit ?? null, b.lowerLimit ?? null) &&
    Object.is(a.upperLimit ?? null, b.upperLimit ?? null) &&
    (a.lowerInclusive ?? true) === (b.lowerInclusive ?? true) &&
    (a.upperInclusive ?? true) === (b.upperInclusive ?? true) &&
    (a.expectedResultText ?? "") === (b.expectedResultText ?? "") &&
    a.unit === b.unit
  );
}

/**
 * Merges a limit type and all its bounds as ONE atomic group so two users'
 * limits are never mixed. Auto-filled defaults ("Range", "No peaks") are not
 * treated as user changes when `userTouched` is false.
 */
export function mergeLimitGroup(params: {
  current: LimitGroup;
  before: LimitGroup;
  fresh: LimitGroup;
  isCount: boolean;
  removedByOther?: boolean;
  userTouched: boolean;
  t: TFunction<"labConfig">;
}): { merged: LimitGroup; conflict?: string } {
  const { current, before, fresh, isCount, removedByOther = false, userTouched, t } = params;
  const userChanged = userTouched && !sameLimitGroup(current, before, isCount);
  const serverChanged = removedByOther || !sameLimitGroup(fresh, before, isCount);

  if (!serverChanged) {
    return { merged: current };
  }
  if (!userChanged) {
    return removedByOther
      ? { merged: fresh, conflict: t("places.limitRemovedByOther") }
      : { merged: fresh };
  }
  return {
    merged: current,
    conflict: removedByOther
      ? t("places.limitRemovedByOther")
      : formatLimitConflict(
          isCount ? null : fresh.limitType,
          fresh.lowerLimit,
          fresh.upperLimit,
          fresh.expectedResultText,
          fresh.unit,
          fresh.alertLimit,
          fresh.actionLimit,
          fresh.specLimit,
          t
        )
  };
}

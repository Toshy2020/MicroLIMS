import type { TFunction } from "i18next";
import type { LimitValues } from "../../../../components/configHierarchy";
import { mergeReloadedFields } from "../../conflictMerge";
import { mergeLimitGroup, toLimitGroup } from "../../places";
import type { PartConfig } from "../acConfigTypes";

export function mergeAcCountConfig(
  current: { testType: string; testCode: string; limits: LimitValues },
  before: PartConfig,
  fresh: PartConfig | null,
  isPhyschem: boolean,
  userTouchedLimit: boolean,
  t: TFunction<"labConfig">
) {
  if (!fresh) {
    return {
      merged: {
        testType: current.testType,
        testCode: current.testCode,
        ...toLimitGroup(current.limits)
      },
      conflicts: { limits: t("places.limitRemovedByOther") } as Partial<Record<"testType" | "testCode" | "limits", string>>
    };
  }

  const { merged: meta, conflicts: metaConflicts } = mergeReloadedFields(
    { testType: current.testType, testCode: current.testCode },
    { testType: before.testType ?? "", testCode: before.testCode ?? "" },
    { testType: fresh.testType ?? "", testCode: fresh.testCode ?? "" },
    ["testType", "testCode"]
  );

  const isCount = !(isPhyschem || fresh.limitType != null || before.limitType != null);
  const { merged: limMerged, conflict: limConflict } = mergeLimitGroup({
    current: toLimitGroup(current.limits),
    before: toLimitGroup(before),
    fresh: toLimitGroup(fresh),
    isCount,
    userTouched: userTouchedLimit,
    t
  });

  const nextConflicts: Partial<Record<"testType" | "testCode" | "limits", string>> = {};
  for (const c of metaConflicts) {
    if (c.field === "testType") nextConflicts.testType = String(c.savedValue);
    else if (c.field === "testCode") nextConflicts.testCode = String(c.savedValue);
  }
  if (limConflict) nextConflicts.limits = limConflict;

  return {
    merged: { testType: meta.testType, testCode: meta.testCode, ...limMerged },
    conflicts: nextConflicts
  };
}

export function validateAcPhyschemLimit(
  limits: LimitValues,
  isUv: boolean,
  t: TFunction<"labConfig">
): string | null {
  const type = limits.limitType ?? (isUv ? "Qualitative" : "Range");
  if (type === "Range") {
    if (
      (typeof limits.lowerLimit === "number" && !Number.isFinite(limits.lowerLimit)) ||
      (typeof limits.upperLimit === "number" && !Number.isFinite(limits.upperLimit))
    ) {
      return t("components.limitFields.invalidNumber", { ns: "common", defaultValue: "Enter a valid number." });
    }
    if (limits.lowerLimit == null && limits.upperLimit == null) return t("afterCleaning.count.rangeNeedsOne");
    if (limits.lowerLimit != null && limits.upperLimit != null && limits.lowerLimit > limits.upperLimit) {
      return t("afterCleaning.count.lowerGtUpper");
    }
  } else if (type === "NotMoreThan") {
    if (typeof limits.upperLimit === "number" && !Number.isFinite(limits.upperLimit)) {
      return t("components.limitFields.invalidNumber", { ns: "common", defaultValue: "Enter a valid number." });
    }
    if (limits.upperLimit == null) return t("afterCleaning.count.upperRequired");
  } else if (type === "NotLessThan") {
    if (typeof limits.lowerLimit === "number" && !Number.isFinite(limits.lowerLimit)) {
      return t("components.limitFields.invalidNumber", { ns: "common", defaultValue: "Enter a valid number." });
    }
    if (limits.lowerLimit == null) return t("afterCleaning.count.lowerRequired");
  } else if (type === "Qualitative") {
    if (!limits.expectedResultText || limits.expectedResultText.trim() === "") {
      return t("afterCleaning.count.expectedRequired");
    }
  }
  return null;
}

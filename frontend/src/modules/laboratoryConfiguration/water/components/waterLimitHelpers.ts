import type { TFunction } from "i18next";
import type { LimitValues } from "../../../../components/configHierarchy";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import type { SamplingConfig } from "../waterConfigTypes";

export type WaterTestKind = "count" | "chemistry" | "unknown";

export function classifyWaterTest(
  code: string,
  options: TestDefinitionOption[],
  isCountTest: (code: string) => boolean,
  existing?: SamplingConfig,
  testDefsUnavailable = false
): WaterTestKind {
  const def = options.find((o) => o.code === code);
  if (def?.workflowType) {
    // Exactly as HEAD: only CountTest gets count fields; every other test (including Observation) gets chemistry fields.
    return def.workflowType === "CountTest" ? "count" : "chemistry";
  }
  if (isCountTest(code)) return "count";
  if (!testDefsUnavailable) {
    // When the list loaded but a code is not in it: use the stored record (limitType == null = count), as HEAD.
    if (existing) return existing.limitType == null ? "count" : "chemistry";
    return "chemistry";
  }
  if (existing?.limitType != null) return "chemistry";
  return "unknown";
}

export function getInitialLimits(existing?: SamplingConfig, isCount?: boolean): LimitValues {
  if (existing) {
    return {
      alertLimit: existing.alertLimit ?? "",
      actionLimit: existing.actionLimit ?? "",
      specLimit: existing.specLimit ?? "",
      unit: existing.unit ?? "",
      limitType: existing.limitType ?? (isCount ? null : "Range"),
      lowerLimit: existing.lowerLimit ?? null,
      upperLimit: existing.upperLimit ?? null,
      lowerInclusive: existing.lowerInclusive ?? true,
      upperInclusive: existing.upperInclusive ?? true,
      expectedResultText: existing.expectedResultText ?? ""
    };
  }
  return {
    alertLimit: "",
    actionLimit: "",
    specLimit: "",
    unit: "",
    limitType: isCount ? null : "Range",
    lowerLimit: null,
    upperLimit: null,
    lowerInclusive: true,
    upperInclusive: true,
    expectedResultText: ""
  };
}

export function sameLimits(a: LimitValues, c: SamplingConfig, isCount: boolean): boolean {
  if (isCount) {
    return (
      a.alertLimit === (c.alertLimit ?? "") &&
      a.actionLimit === (c.actionLimit ?? "") &&
      a.specLimit === (c.specLimit ?? "") &&
      a.unit === (c.unit ?? "")
    );
  }
  return (
    (a.limitType ?? null) === (c.limitType ?? null) &&
    (a.lowerLimit ?? null) === (c.lowerLimit ?? null) &&
    (a.upperLimit ?? null) === (c.upperLimit ?? null) &&
    (a.lowerInclusive ?? true) === (c.lowerInclusive ?? true) &&
    (a.upperInclusive ?? true) === (c.upperInclusive ?? true) &&
    (a.expectedResultText ?? "") === (c.expectedResultText ?? "") &&
    a.unit === (c.unit ?? "")
  );
}

export function hasAnyLimitValue(v: LimitValues, isCount: boolean): boolean {
  if (isCount) {
    return [v.alertLimit, v.actionLimit, v.specLimit].some((x) => (x ?? "").trim() !== "");
  }
  if (!v.limitType) return false;
  if (v.limitType === "Range") return v.lowerLimit != null || v.upperLimit != null;
  if (v.limitType === "NotMoreThan") return v.upperLimit != null;
  if (v.limitType === "NotLessThan") return v.lowerLimit != null;
  if (v.limitType === "Qualitative") return Boolean(v.expectedResultText && v.expectedResultText.trim() !== "");
  return false;
}

export function formatSpecLimit(v: LimitValues): string {
  if (v.limitType === "Range") {
    if (v.lowerLimit != null && v.upperLimit != null) return `${v.lowerLimit}-${v.upperLimit}`;
    if (v.lowerLimit != null) return `NLT ${v.lowerLimit}`;
    if (v.upperLimit != null) return `NMT ${v.upperLimit}`;
    return "";
  }
  if (v.limitType === "NotMoreThan") return v.upperLimit != null ? `NMT ${v.upperLimit}` : "";
  if (v.limitType === "NotLessThan") return v.lowerLimit != null ? `NLT ${v.lowerLimit}` : "";
  if (v.limitType === "Qualitative") return v.expectedResultText ?? "";
  return v.specLimit ?? "";
}

export function validateChemistryLimit(testCode: string, v: LimitValues, t: TFunction<"labConfig">): string | null {
  const type = v.limitType ?? "Range";
  if (type === "Range") {
    if (typeof v.lowerLimit === "number" && !Number.isFinite(v.lowerLimit)) {
      return t("water.panel.invalidNumber", { code: testCode, defaultValue: `${testCode}: Enter a valid number.` });
    }
    if (typeof v.upperLimit === "number" && !Number.isFinite(v.upperLimit)) {
      return t("water.panel.invalidNumber", { code: testCode, defaultValue: `${testCode}: Enter a valid number.` });
    }
    if (v.lowerLimit == null && v.upperLimit == null) {
      return t("water.panel.rangeNeedsOne", { code: testCode });
    }
    if (v.lowerLimit != null && v.upperLimit != null && v.lowerLimit > v.upperLimit) {
      return t("water.panel.lowerGtUpper", { code: testCode });
    }
  } else if (type === "NotMoreThan") {
    if (typeof v.upperLimit === "number" && !Number.isFinite(v.upperLimit)) {
      return t("water.panel.invalidNumber", { code: testCode, defaultValue: `${testCode}: Enter a valid number.` });
    }
    if (v.upperLimit == null) {
      return t("water.panel.upperRequired", { code: testCode });
    }
  } else if (type === "NotLessThan") {
    if (typeof v.lowerLimit === "number" && !Number.isFinite(v.lowerLimit)) {
      return t("water.panel.invalidNumber", { code: testCode, defaultValue: `${testCode}: Enter a valid number.` });
    }
    if (v.lowerLimit == null) {
      return t("water.panel.lowerRequired", { code: testCode });
    }
  } else if (type === "Qualitative") {
    if (!v.expectedResultText || v.expectedResultText.trim() === "") {
      return t("water.panel.expectedRequired", { code: testCode });
    }
  }
  return null;
}

export interface LabSectionGroup {
  id: number;
  code: string;
  name: string;
  testCodes: string[];
}

export function buildWaterLabSections(testCodes: string[], options: TestDefinitionOption[]): LabSectionGroup[] {
  const map = new Map<number, LabSectionGroup>();
  for (const code of testCodes) {
    const def = options.find((o) => o.code === code);
    let sectionId: number | undefined = def?.section?.id ?? def?.sectionId;
    let sectionCode: string | undefined = def?.section?.code;
    let sectionName: string | undefined = def?.section?.name;

    if (sectionId == null) {
      const microOpt = options.find((o) => o.section?.code?.toUpperCase() === "MICRO");
      if (microOpt) {
        sectionId = microOpt.section?.id ?? microOpt.sectionId;
        sectionCode = microOpt.section?.code;
        sectionName = microOpt.section?.name;
      }
    }

    if (sectionId != null) {
      if (!sectionCode) {
        sectionCode = sectionId === 1 ? "MICRO" : sectionId === 2 ? "FP" : `Section ${sectionId}`;
      }
      if (!sectionName) {
        sectionName = sectionCode;
      }
      if (!map.has(sectionId)) {
        map.set(sectionId, { id: sectionId, code: sectionCode, name: sectionName, testCodes: [code] });
      } else {
        map.get(sectionId)!.testCodes.push(code);
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
}

export function lockedLabNamesForPoint(
  assignedTestCodes: readonly string[],
  editableCodes: Set<string> | undefined,
  options: TestDefinitionOption[]
): { knownNames: string[]; hasUnknownLab: boolean } {
  if (editableCodes === undefined) return { knownNames: [], hasUnknownLab: false };
  const known = new Set<string>();
  let hasUnknownLab = false;
  for (const code of assignedTestCodes) {
    if (!editableCodes.has(code)) {
      const def = options.find((o) => o.code === code);
      if (def?.section?.name) known.add(def.section.name);
      else hasUnknownLab = true;
    }
  }
  return { knownNames: Array.from(known), hasUnknownLab };
}

export function getWaterPointBadge(
  status: "loading" | "loaded" | "failed",
  noTests: boolean,
  hasMissingLimits: boolean,
  testDefsUnavailable: boolean,
  t: TFunction<"labConfig">
): { label: string; tone: "detected" | "info" | "inconclusive" | "notDetected"; shape: "attention" | "waiting" | "warning" | "done" } | undefined {
  if (status === "failed") return { label: t("places.failedToLoad"), tone: "detected", shape: "attention" };
  if (status === "loading") return { label: t("water.page.loading"), tone: "info", shape: "waiting" };
  // A point without any tests is "No tests" even when the test list failed.
  if (noTests) return { label: t("water.list.noTests"), tone: "inconclusive", shape: "warning" };
  if (testDefsUnavailable) return undefined;
  if (hasMissingLimits) return { label: t("water.page.tiles.missingLimits"), tone: "inconclusive", shape: "warning" };
  return { label: t("water.page.complete"), tone: "notDetected", shape: "done" };
}

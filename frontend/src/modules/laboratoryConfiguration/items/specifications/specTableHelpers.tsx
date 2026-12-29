import React from "react";
import { Chip } from "@mui/material";
import type { TFunction } from "i18next";
import { useTranslation } from "../../../../i18n";
import type { PendingBatchColumn } from "../../../../components/entry/PendingBatchList";
import { monospaceFontFamily } from "../../../../theme/palette";
import type { SpecificationDto } from "../../specifications/services/SpecificationService";
import type { PendingItemSpecification } from "../components/itemSpecificationPaste";

export type SpecStatusFilter = "all" | "active" | "retired";

export const LIMIT_TYPE_KEYS: Record<string, string> = {
  Range: "items.specifications.limitTypes.Range",
  NotMoreThan: "items.specifications.limitTypes.NotMoreThan",
  NotLessThan: "items.specifications.limitTypes.NotLessThan",
  TargetWithTolerance: "items.specifications.limitTypes.TargetWithTolerance",
  CountTiered: "items.specifications.limitTypes.CountTiered",
  Qualitative: "items.specifications.limitTypes.Qualitative",
  PresenceAbsence: "items.specifications.limitTypes.PresenceAbsence",
  MultiStage: "items.specifications.limitTypes.MultiStage",
  StageCriteria: "items.specifications.limitTypes.StageCriteria",
  DissolutionQ: "items.specifications.limitTypes.DissolutionQ",
  DisintegrationTime: "items.specifications.limitTypes.DisintegrationTime",
  WeightVariation: "items.specifications.limitTypes.WeightVariation"
};

export const LimitTypeBadge: React.FC<{ type: string; labelOverride?: string }> = ({
  type,
  labelOverride
}) => {
  const { t } = useTranslation("labConfig");
  const key = LIMIT_TYPE_KEYS[type];
  return (
    <Chip
      size="small"
      variant="outlined"
      label={labelOverride ?? (key ? t(key) : type)}
      sx={{
        height: 22,
        fontSize: 12,
        fontWeight: 600,
        color: "text.secondary",
        borderColor: "divider",
        borderRadius: "4px"
      }}
    />
  );
};

export function getSpecPendingColumns(t: TFunction<"labConfig">): PendingBatchColumn<PendingItemSpecification>[] {
  return [
    {
      key: "testCode",
      label: t("items.specifications.pendingColumns.testCode"),
      sx: { fontFamily: monospaceFontFamily, fontWeight: 600 },
      render: (r) => r.testCode
    },
    { key: "parameterName", label: t("items.specifications.pendingColumns.parameterName"), render: (r) => r.parameterName || "—" },
    { key: "limitTypeLabel", label: t("items.specifications.pendingColumns.limitType"), render: (r) => r.limitTypeLabel },
    {
      key: "lowerLimit",
      label: t("items.specifications.pendingColumns.lowerLimit"),
      sx: { fontVariantNumeric: "tabular-nums" },
      render: (r) => (r.lowerLimit !== null ? String(r.lowerLimit) : "—")
    },
    {
      key: "upperLimit",
      label: t("items.specifications.pendingColumns.upperLimit"),
      sx: { fontVariantNumeric: "tabular-nums" },
      render: (r) => (r.upperLimit !== null ? String(r.upperLimit) : "—")
    },
    {
      key: "target",
      label: t("items.specifications.pendingColumns.target"),
      sx: { fontVariantNumeric: "tabular-nums" },
      render: (r) => (r.target !== null ? String(r.target) : "—")
    },
    {
      key: "tolerance",
      label: t("items.specifications.pendingColumns.tolerance"),
      sx: { fontVariantNumeric: "tabular-nums" },
      render: (r) => (r.tolerance !== null ? String(r.tolerance) : "—")
    },
    {
      key: "toleranceModeLabel",
      label: t("items.specifications.pendingColumns.toleranceMode"),
      render: (r) => r.toleranceModeLabel || "—"
    },
    {
      key: "alertLimit",
      label: t("items.specifications.pendingColumns.alertLimit"),
      sx: { fontVariantNumeric: "tabular-nums" },
      render: (r) => r.alertLimit || "—"
    },
    {
      key: "actionLimit",
      label: t("items.specifications.pendingColumns.actionLimit"),
      sx: { fontVariantNumeric: "tabular-nums" },
      render: (r) => r.actionLimit || "—"
    },
    {
      key: "specLimit",
      label: t("items.specifications.pendingColumns.specLimit"),
      sx: { fontVariantNumeric: "tabular-nums" },
      render: (r) => r.specLimit || "—"
    },
    { key: "expectedResultText", label: t("items.specifications.pendingColumns.expectedResultText"), render: (r) => r.expectedResultText || "—" },
    { key: "unit", label: t("items.specifications.pendingColumns.unit"), render: (r) => r.unit || "—" }
  ];
}

export interface ApprovedNotApplicableRecord {
  testCode: string;
  grade?: string | null;
}

export interface PartialGradeCoverageGap {
  testCode: string;
  openGrades: string[];
}

export interface SpecCoverageSummary {
  setCount: number;
  naCount: number;
  openCount: number;
  totalCount: number;
  partialGaps: PartialGradeCoverageGap[];
  allCovered: boolean;
}

const normGrade = (g: string | null | undefined): string | null => {
  const trimmed = g?.trim();
  return trimmed ? trimmed.toLowerCase() : null;
};

const normTestCode = (code: string | null | undefined): string => (code ?? "").trim().toLowerCase();

/**
 * Matches ProductWorkflowEngine.IsApprovedNotApplicableFor:
 * an approved record covers a grade when its grade is null/empty or equals the grade (case-insensitive).
 * An approval WITH a grade does NOT cover an ungraded ("no grade") item.
 */
export function isGradeApprovedNotApplicable(
  approvedNa: readonly ApprovedNotApplicableRecord[],
  testCode: string,
  grade: string | null | undefined
): boolean {
  const code = normTestCode(testCode);
  const g = normGrade(grade);
  return approvedNa.some((na) => {
    if (normTestCode(na.testCode) !== code) return false;
    const naGrade = normGrade(na.grade);
    return naGrade === null || (g !== null && naGrade === g);
  });
}

/**
 * Row mark: only when every grade represented by the row is covered by an approved N/A record.
 */
export function isRowApprovedNotApplicable(
  rowGrades: readonly string[],
  testCode: string,
  approvedNa: readonly ApprovedNotApplicableRecord[]
): boolean {
  if (approvedNa.length === 0) return false;
  if (rowGrades.length === 0) {
    return isGradeApprovedNotApplicable(approvedNa, testCode, null);
  }
  return rowGrades.every((g) => isGradeApprovedNotApplicable(approvedNa, testCode, g));
}

/**
 * Matches ProductWorkflowEngine.ResolveGrade & TestAppliesToGrade:
 * - Item grades = distinct non-empty grades (case-insensitive) of its non-retired specifications,
 *   or [null] ("no grade") when it has none.
 * - For each assigned test and each item grade: covered by a non-retired limit (ungraded limit
 *   covers all grades, or matching grade ignoring case), covered by an approved N/A record, or open.
 * - Test is "not applicable" when it has no active limit and all grades are approved N/A.
 * - Test is "set" when no grade is open and it has at least one active limit.
 * - Otherwise the test is not set / open; if some grades are covered (by limit or approval) and
 *   others are open, it is listed in partialGaps with its open grades.
 */
export function computeSpecCoverage(
  assignedTests: readonly { testCode: string }[],
  specs: readonly SpecificationDto[],
  approvedNa: readonly ApprovedNotApplicableRecord[]
): SpecCoverageSummary {
  const activeSpecs = specs.filter((s) => !s.isRetired);
  const seenGrades = new Set<string>();
  const itemGrades: (string | null)[] = [];
  for (const s of activeSpecs) {
    const gRaw = s.grade?.trim();
    if (!gRaw) continue;
    const key = gRaw.toLowerCase();
    if (!seenGrades.has(key)) {
      seenGrades.add(key);
      itemGrades.push(gRaw);
    }
  }
  if (itemGrades.length === 0) {
    itemGrades.push(null);
  }

  let setCount = 0;
  let naCount = 0;
  const partialGaps: PartialGradeCoverageGap[] = [];

  for (const test of assignedTests) {
    // As on the server (AppliesToGrade): limits match the code exactly, approvals ignore case.
    const testActiveSpecs = activeSpecs.filter((s) => s.testCode === test.testCode);
    const hasActiveLimit = testActiveSpecs.length > 0;

    const openGrades: string[] = [];
    let coveredGradeCount = 0;

    for (const grade of itemGrades) {
      const gNorm = normGrade(grade);
      const coveredByLimit = testActiveSpecs.some((s) => {
        const sGrade = normGrade(s.grade);
        return sGrade === null || (gNorm !== null && sGrade === gNorm);
      });
      const coveredByNa = isGradeApprovedNotApplicable(approvedNa, test.testCode, grade);
      if (coveredByLimit || coveredByNa) {
        coveredGradeCount += 1;
      } else {
        openGrades.push(grade ?? "");
      }
    }

    if (openGrades.length === 0) {
      if (hasActiveLimit) setCount += 1;
      else naCount += 1;
    } else if (coveredGradeCount > 0) {
      partialGaps.push({
        testCode: test.testCode,
        openGrades: openGrades.filter((g) => g.length > 0)
      });
    }
  }

  const totalCount = assignedTests.length;
  const openCount = totalCount - setCount - naCount;
  return {
    setCount,
    naCount,
    openCount,
    totalCount,
    partialGaps,
    allCovered: totalCount > 0 && openCount === 0
  };
}

/**
 * Groups rows by testCode in order of first appearance, preserving order inside each group.
 */
export function groupByTestCodeOrder<T extends { testCode: string }>(rows: readonly T[]): T[] {
  const order: string[] = [];
  const buckets = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.testCode;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
      order.push(key);
    }
    list.push(row);
  }
  const out: T[] = [];
  for (const key of order) {
    const list = buckets.get(key);
    if (list) out.push(...list);
  }
  return out;
}

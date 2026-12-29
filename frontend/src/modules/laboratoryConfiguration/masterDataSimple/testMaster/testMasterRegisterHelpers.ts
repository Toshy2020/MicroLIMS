import type { TFunction } from "i18next";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { FP_SECTION_CODE, WORKFLOW_TYPE_LABELS, type TestMasterLab } from "./testMasterConstants";

export type TestStatusTab = "all" | "active" | "frozen";
export const TEST_STATUS_TABS: readonly TestStatusTab[] = ["all", "active", "frozen"];

export function parseStatusTab(value: string | null): TestStatusTab {
  if (value === "active" || value === "frozen" || value === "all") return value;
  return "all";
}

export function isChemistryLabCode(code: string | null | undefined): boolean {
  return (code ?? "").toUpperCase() === FP_SECTION_CODE;
}

export function labKindForSectionCode(code: string | null | undefined): TestMasterLab {
  return isChemistryLabCode(code) ? "fp" : "micro";
}

export function workflowTypeLabel(workflowType: string, t: TFunction): string {
  return t(`testMaster.constants.workflowTypes.${workflowType}`, {
    defaultValue: WORKFLOW_TYPE_LABELS[workflowType] ?? workflowType
  });
}

export function matchesStatusTab(test: TestDefinitionOption, tab: TestStatusTab): boolean {
  if (tab === "active") return test.isActive;
  if (tab === "frozen") return !test.isActive;
  return true;
}

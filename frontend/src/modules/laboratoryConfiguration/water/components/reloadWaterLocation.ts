import type { TFunction } from "i18next";
import { frequencyFrom, frequencyLabel, type FrequencyValue, type LimitValues } from "../../../../components/configHierarchy";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { mergeLimitGroup, toLimitGroup } from "../../places";
import { mergeReloadedFields } from "../../conflictMerge";
import { WaterConfigService } from "../services/WaterConfigService";
import type { SamplingConfig, SamplingPoint, WaterDept } from "../waterConfigTypes";
import { classifyWaterTest, getInitialLimits } from "./waterLimitHelpers";

export type WaterPointConflictField = "code" | "location" | "departmentId" | "testCodes" | "frequency";

export interface ReloadWaterLocationResult {
  deleted: boolean;
  freshPoint?: SamplingPoint;
  freshConfigs?: SamplingConfig[];
  mergedCode?: string;
  mergedLocation?: string;
  mergedDepartmentId?: number | "";
  mergedTestCodes?: string[];
  mergedFrequency?: FrequencyValue;
  mergedLimits?: Record<string, LimitValues>;
  conflicts: Partial<Record<WaterPointConflictField, string>>;
  limitConflicts: Record<string, string>;
}

const freqKey = (f: FrequencyValue) => JSON.stringify(f);

export async function reloadWaterLocationAndLimits(params: {
  t: TFunction<"labConfig">;
  pointId: number;
  beforePoint: SamplingPoint;
  beforeConfigs: SamplingConfig[];
  departments: WaterDept[];
  options: TestDefinitionOption[];
  isCountTest: (code: string) => boolean;
  testDefsUnavailable: boolean;
  touchedLimits: Set<string>;
  current: {
    code: string;
    location: string;
    departmentId: number | "";
    testCodes: string[];
    frequency: FrequencyValue;
    limits: Record<string, LimitValues>;
  };
}): Promise<ReloadWaterLocationResult> {
  const {
    t, pointId, beforePoint, beforeConfigs, departments, options,
    isCountTest, testDefsUnavailable, touchedLimits, current
  } = params;
  const [freshList, freshConfigs] = await Promise.all([
    WaterConfigService.getSamplingPoints() as Promise<SamplingPoint[]>,
    WaterConfigService.getSamplingConfigurations(pointId) as Promise<SamplingConfig[]>
  ]);

  const fresh = freshList.find((x) => x.id === pointId);
  if (!fresh) {
    return { deleted: true, conflicts: {}, limitConflicts: {} };
  }

  const beforeFreq = frequencyFrom(beforePoint);
  const freshFreq = frequencyFrom(fresh);
  const { merged, conflicts: found } = mergeReloadedFields<{
    code: string;
    location: string;
    departmentId: number | "";
    testCodes: string[];
    frequencyKey: string;
  }>(
    {
      code: current.code,
      location: current.location,
      departmentId: current.departmentId,
      testCodes: current.testCodes,
      frequencyKey: freqKey(current.frequency)
    },
    {
      code: beforePoint.code ?? "",
      location: beforePoint.location ?? "",
      departmentId: beforePoint.waterDepartmentId ?? "",
      testCodes: beforePoint.assignedTestCodes ?? [],
      frequencyKey: freqKey(beforeFreq)
    },
    {
      code: fresh.code ?? "",
      location: fresh.location ?? "",
      departmentId: fresh.waterDepartmentId ?? "",
      testCodes: fresh.assignedTestCodes ?? [],
      frequencyKey: freqKey(freshFreq)
    },
    ["code", "location", "departmentId", "testCodes", "frequencyKey"]
  );

  const conflicts: Partial<Record<WaterPointConflictField, string>> = {};
  for (const c of found) {
    if (c.field === "code") conflicts.code = String(c.savedValue);
    else if (c.field === "location") conflicts.location = String(c.savedValue);
    else if (c.field === "departmentId") {
      conflicts.departmentId = departments.find((d) => d.id === c.savedValue)?.name ?? String(c.savedValue);
    } else if (c.field === "testCodes") {
      conflicts.testCodes = Array.isArray(c.savedValue) ? c.savedValue.join(", ") : String(c.savedValue);
    } else if (c.field === "frequencyKey") {
      conflicts.frequency = frequencyLabel(fresh) || t("water.panel.noFrequency");
    }
  }

  const allCodes = Array.from(
    new Set([...merged.testCodes, ...freshConfigs.map((c) => c.testCode), ...beforeConfigs.map((c) => c.testCode)])
  );
  const mergedLimits: Record<string, LimitValues> = { ...current.limits };
  const limitConflicts: Record<string, string> = {};

  for (const testCode of allCodes) {
    const beforeCfg = beforeConfigs.find((c) => c.testCode === testCode);
    const freshCfg = freshConfigs.find((c) => c.testCode === testCode);
    const kind = classifyWaterTest(testCode, options, isCountTest, freshCfg ?? beforeCfg, testDefsUnavailable);
    const isCount = kind === "count" || (kind === "unknown" && (freshCfg ?? beforeCfg)?.limitType == null);
    const beforeVal = getInitialLimits(beforeCfg, isCount);
    const freshVal = getInitialLimits(freshCfg, isCount);
    const curVal = current.limits[testCode] ?? beforeVal;
    const removedByOther = Boolean(beforeCfg && !freshCfg);

    const { merged: mGroup, conflict } = mergeLimitGroup({
      current: toLimitGroup(curVal),
      before: toLimitGroup(beforeVal),
      fresh: toLimitGroup(freshVal),
      isCount,
      removedByOther,
      userTouched: touchedLimits.has(testCode),
      t
    });
    mergedLimits[testCode] = mGroup;
    if (conflict) limitConflicts[testCode] = conflict;
  }

  return {
    deleted: false,
    freshPoint: fresh,
    freshConfigs,
    mergedCode: merged.code,
    mergedLocation: merged.location,
    mergedDepartmentId: merged.departmentId,
    mergedTestCodes: merged.testCodes,
    mergedFrequency: merged.frequencyKey === freqKey(freshFreq) ? freshFreq : current.frequency,
    mergedLimits,
    conflicts,
    limitConflicts
  };
}

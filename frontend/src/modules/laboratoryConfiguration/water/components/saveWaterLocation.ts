import type { TFunction } from "i18next";
import { frequencyLabel, frequencyRule, type FrequencyValue, type LimitValues } from "../../../../components/configHierarchy";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { noteOwnSave } from "../../../../hooks/useRecordChanged";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { isConflictError } from "../../places";
import { WaterConfigService } from "../services/WaterConfigService";
import type { SamplingConfig, SamplingPoint } from "../waterConfigTypes";
import {
  classifyWaterTest,
  formatSpecLimit,
  getInitialLimits,
  hasAnyLimitValue,
  sameLimits,
  validateChemistryLimit
} from "./waterLimitHelpers";

export interface PointFormFields {
  code: string;
  location: string;
  departmentId: number | "";
  testCodes: string[];
  frequencyKey: string;
}

export const isSamePointFields = (a: PointFormFields, b: PointFormFields) =>
  a.code === b.code &&
  a.location === b.location &&
  a.departmentId === b.departmentId &&
  a.frequencyKey === b.frequencyKey &&
  a.testCodes.length === b.testCodes.length &&
  a.testCodes.every((c, i) => c === b.testCodes[i]);

export interface SaveWaterLocationParams {
  t: TFunction<"labConfig">;
  code: string;
  location: string;
  departmentId: number;
  frequency: FrequencyValue;
  testCodes: string[];
  limits: Record<string, LimitValues>;
  options: TestDefinitionOption[];
  isCountTest: (code: string) => boolean;
  editableCodes?: Set<string>;
  ownershipUnknown?: boolean;
  testDefsUnavailable?: boolean;
  savedPointId: number | null;
  pointVersion: number | undefined;
  pointSavedSnapshot: PointFormFields | null;
  savedKeys: Set<string>;
  savedConfigs: SamplingConfig[];
}

export interface SaveWaterLocationResult {
  validationError?: string;
  pointSaveError?: string;
  pointSaveErrorRaw?: unknown;
  savedPointId: number | null;
  pointVersion: number | undefined;
  pointSavedSnapshot: PointFormFields | null;
  savedKeys: Set<string>;
  didSaveAny: boolean;
  savedConfigs: SamplingConfig[];
  savedNames: string[];
  failed: string[];
  hadConflict: boolean;
}

export async function saveWaterLocationAndLimits(params: SaveWaterLocationParams): Promise<SaveWaterLocationResult> {
  const {
    t,
    code,
    location,
    departmentId,
    frequency,
    testCodes,
    limits,
    options,
    isCountTest,
    editableCodes,
    ownershipUnknown = false,
    testDefsUnavailable = false
  } = params;

  let activePointId = params.savedPointId;
  let activePointVersion = params.pointVersion;
  let nextPointSnapshot = params.pointSavedSnapshot;
  const savedKeys = new Set(params.savedKeys);
  const updatedConfigs = [...params.savedConfigs];
  const savedNames: string[] = [];
  let didSaveAny = false;
  let hadConflict = false;

  const canEditTest = (testCode: string) =>
    !ownershipUnknown && (editableCodes === undefined || editableCodes.has(testCode));

  for (const testCode of testCodes) {
    if (!canEditTest(testCode)) continue;
    const existing = updatedConfigs.find((c) => c.testCode === testCode);
    const kind = classifyWaterTest(testCode, options, isCountTest, existing, testDefsUnavailable);
    if (kind === "unknown") continue;
    if (kind === "chemistry") {
      const value = limits[testCode] ?? getInitialLimits(existing, false);
      if (existing || hasAnyLimitValue(value, false)) {
        const err = validateChemistryLimit(testCode, value, t);
        if (err) {
          return {
            validationError: err,
            savedPointId: activePointId,
            pointVersion: activePointVersion,
            pointSavedSnapshot: nextPointSnapshot,
            savedKeys,
            didSaveAny,
            savedConfigs: updatedConfigs,
            savedNames,
            failed: [],
            hadConflict: false
          };
        }
      }
    }
  }

  const currentFields: PointFormFields = {
    code: code.trim(),
    location,
    departmentId,
    testCodes,
    frequencyKey: JSON.stringify(frequency)
  };

  const needPointSave =
    activePointId == null ||
    nextPointSnapshot == null ||
    !isSamePointFields(currentFields, nextPointSnapshot) ||
    !savedKeys.has("point");

  if (needPointSave) {
    try {
      if (activePointId != null) {
        const updated = (await WaterConfigService.updateSamplingPoint(
          activePointId,
          code.trim(),
          location,
          frequencyLabel(frequency),
          testCodes,
          departmentId,
          activePointVersion,
          frequencyRule(frequency)
        )) as SamplingPoint | undefined;
        activePointVersion = updated?.version ?? activePointVersion;
        noteOwnSave("waterSamplingPoint", activePointId);
      } else {
        const created = (await WaterConfigService.createSamplingPoint(
          code.trim(),
          location,
          frequencyLabel(frequency),
          testCodes,
          departmentId,
          frequencyRule(frequency)
        )) as SamplingPoint;
        activePointId = created.id;
        activePointVersion = created?.version ?? activePointVersion;
      }
      nextPointSnapshot = currentFields;
      savedKeys.add("point");
      didSaveAny = true;
      savedNames.push(code.trim());
    } catch (e: unknown) {
      return {
        pointSaveError: getErrorMessage(e, t("water.panel.saveError")),
        pointSaveErrorRaw: e,
        savedPointId: activePointId,
        pointVersion: activePointVersion,
        pointSavedSnapshot: nextPointSnapshot,
        savedKeys,
        didSaveAny,
        savedConfigs: updatedConfigs,
        savedNames,
        failed: [],
        hadConflict: false
      };
    }
  }

  const failed: string[] = [];
  for (const testCode of testCodes) {
    if (!canEditTest(testCode)) continue;
    const existing = updatedConfigs.find((c) => c.testCode === testCode);
    const kind = classifyWaterTest(testCode, options, isCountTest, existing, testDefsUnavailable);
    if (kind === "unknown") continue;
    const isCount = kind === "count";
    const value = limits[testCode] ?? getInitialLimits(existing, isCount);
    const itemKey = `limit:${testCode}`;

    // Skip already-saved items if unchanged since that save succeeded.
    if (savedKeys.has(itemKey) && existing && sameLimits(value, existing, isCount)) continue;

    try {
      if (isCount) {
        if (existing) {
          if (!sameLimits(value, existing, true)) {
            const res = (await WaterConfigService.updateSamplingConfiguration(
              existing.id, testCode, value.alertLimit, value.actionLimit, value.specLimit, value.unit, existing.version
            )) as SamplingConfig | undefined;
            const idx = updatedConfigs.findIndex((c) => c.id === existing.id);
            if (idx >= 0) {
              updatedConfigs[idx] = {
                ...existing,
                ...value,
                ...(res ?? {}),
                version: res?.version ?? existing.version
              };
            }
            savedKeys.add(itemKey);
            didSaveAny = true;
            savedNames.push(testCode);
          }
        } else if (hasAnyLimitValue(value, true)) {
          const res = (await WaterConfigService.createSamplingConfiguration(
            activePointId!, testCode, value.alertLimit, value.actionLimit, value.specLimit, value.unit
          )) as SamplingConfig | undefined;
          updatedConfigs.push({
            id: res?.id ?? -Date.now(),
            version: res?.version,
            waterSamplingPointId: activePointId!,
            testCode,
            alertLimit: value.alertLimit,
            actionLimit: value.actionLimit,
            specLimit: value.specLimit,
            unit: value.unit
          });
          savedKeys.add(itemKey);
          didSaveAny = true;
          savedNames.push(testCode);
        }
      } else {
        const specLimit = formatSpecLimit(value);
        if (existing) {
          if (!sameLimits(value, existing, false)) {
            const res = (await WaterConfigService.updateSamplingConfiguration(
              existing.id, testCode, null, null, specLimit, value.unit, existing.version,
              value.limitType ?? "Range", value.lowerLimit, value.upperLimit,
              value.lowerInclusive ?? true, value.upperInclusive ?? true, value.expectedResultText
            )) as SamplingConfig | undefined;
            const idx = updatedConfigs.findIndex((c) => c.id === existing.id);
            if (idx >= 0) {
              updatedConfigs[idx] = {
                ...existing, alertLimit: "", actionLimit: "", specLimit, unit: value.unit,
                limitType: value.limitType ?? "Range", lowerLimit: value.lowerLimit ?? null,
                upperLimit: value.upperLimit ?? null, lowerInclusive: value.lowerInclusive ?? true,
                upperInclusive: value.upperInclusive ?? true, expectedResultText: value.expectedResultText ?? null,
                ...(res ?? {}),
                version: res?.version ?? existing.version
              };
            }
            savedKeys.add(itemKey);
            didSaveAny = true;
            savedNames.push(testCode);
          }
        } else if (hasAnyLimitValue(value, false)) {
          const res = (await WaterConfigService.createSamplingConfiguration(
            activePointId!, testCode, null, null, specLimit, value.unit,
            value.limitType ?? "Range", value.lowerLimit, value.upperLimit,
            value.lowerInclusive ?? true, value.upperInclusive ?? true, value.expectedResultText
          )) as SamplingConfig | undefined;
          updatedConfigs.push({
            id: res?.id ?? -Date.now(),
            version: res?.version,
            waterSamplingPointId: activePointId!,
            testCode,
            alertLimit: "", actionLimit: "", specLimit, unit: value.unit,
            limitType: value.limitType ?? "Range", lowerLimit: value.lowerLimit ?? null,
            upperLimit: value.upperLimit ?? null, lowerInclusive: value.lowerInclusive ?? true,
            upperInclusive: value.upperInclusive ?? true, expectedResultText: value.expectedResultText ?? null
          });
          savedKeys.add(itemKey);
          didSaveAny = true;
          savedNames.push(testCode);
        }
      }
    } catch (e: unknown) {
      if (isConflictError(e)) hadConflict = true;
      failed.push(`${testCode}: ${getErrorMessage(e, t("water.panel.couldNotBeSaved"))}`);
    }
  }

  return {
    savedPointId: activePointId,
    pointVersion: activePointVersion,
    pointSavedSnapshot: nextPointSnapshot,
    savedKeys,
    didSaveAny,
    savedConfigs: updatedConfigs,
    savedNames,
    failed,
    hadConflict
  };
}

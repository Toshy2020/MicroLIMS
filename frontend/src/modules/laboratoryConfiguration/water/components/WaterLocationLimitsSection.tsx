import { Stack, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import {
  ChemistryLimitFields,
  LimitFields,
  LimitPills,
  type LimitValues
} from "../../../../components/configHierarchy";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { PlaceConflictNote } from "../../places";
import type { SamplingConfig } from "../waterConfigTypes";
import { classifyWaterTest, getInitialLimits } from "./waterLimitHelpers";

interface WaterLocationLimitsSectionProps {
  testCodes: string[];
  options: TestDefinitionOption[];
  configs: SamplingConfig[];
  limits: Record<string, LimitValues>;
  limitConflicts?: Record<string, string>;
  isCountTest: (code: string) => boolean;
  editableCodes?: Set<string>;
  ownershipUnknown?: boolean;
  testDefsUnavailable?: boolean;
  resetKey?: string | number;
  showErrors?: boolean;
  onChangeLimit: (testCode: string, next: LimitValues) => void;
}

export function WaterLocationLimitsSection({
  testCodes,
  options,
  configs,
  limits,
  limitConflicts = {},
  isCountTest,
  editableCodes,
  ownershipUnknown = false,
  testDefsUnavailable = false,
  resetKey,
  showErrors = false,
  onChangeLimit
}: WaterLocationLimitsSectionProps) {
  const { t } = useTranslation("labConfig");

  const readOnlyLabLabel = (testCode: string) => {
    const name = options.find((o) => o.code === testCode)?.section?.name;
    return name ? t("water.panel.labReadOnly", { lab: name }) : t("water.panel.labReadOnlyUnknown");
  };

  if (testCodes.length === 0) {
    return (
      <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
        {t("water.panel.assignToSetLimits")}
      </Typography>
    );
  }

  return (
    <Stack spacing={2}>
      {testCodes.map((testCode) => {
        const existing = configs.find((c) => c.testCode === testCode);
        const kind = classifyWaterTest(testCode, options, isCountTest, existing, testDefsUnavailable);
        const isEditable = !ownershipUnknown && (editableCodes === undefined || editableCodes.has(testCode));
        const val = limits[testCode] ?? getInitialLimits(existing, kind === "count");
        const conflictText = limitConflicts[testCode];

        if (ownershipUnknown) {
          return (
            <Stack key={testCode} spacing={1} sx={{ p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 1.5, bgcolor: "action.hover" }}>
              <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{testCode}</Typography>
                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                  {t("places.editableCodesUnknown")}
                </Typography>
              </Stack>
              <LimitPills {...val} />
              {conflictText && <PlaceConflictNote label={t("water.panel.savedValue")} value={conflictText} />}
            </Stack>
          );
        }

        if (!isEditable) {
          return (
            <Stack key={testCode} spacing={1} sx={{ p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 1.5, bgcolor: "action.hover" }}>
              <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{testCode}</Typography>
                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                  {readOnlyLabLabel(testCode)}
                </Typography>
              </Stack>
              <LimitPills {...val} />
              {conflictText && <PlaceConflictNote label={t("water.panel.savedValue")} value={conflictText} />}
            </Stack>
          );
        }

        if (kind === "unknown") {
          return (
            <Stack key={testCode} spacing={1} sx={{ p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 1.5, bgcolor: "action.hover" }}>
              <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 0.5 }}>
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{testCode}</Typography>
                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                  {t("places.unknownTestTypeLocked")}
                </Typography>
              </Stack>
              {existing && <LimitPills {...val} />}
            </Stack>
          );
        }

        return (
          <Stack key={testCode} spacing={1} sx={{ p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 1.5 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{testCode}</Typography>
            {kind === "count" ? (
              <LimitFields
                idPrefix={`water-limit-${testCode}`}
                value={val}
                onChange={(v) => onChangeLimit(testCode, v)}
                unitPlaceholder={t("water.panel.unitCount")}
              />
            ) : (
              <ChemistryLimitFields
                idPrefix={`water-limit-${testCode}`}
                value={val}
                resetKey={resetKey != null ? `${resetKey}:${testCode}` : testCode}
                showErrors={showErrors}
                onChange={(v) => onChangeLimit(testCode, v)}
                unitPlaceholder={t("water.panel.unitChem")}
              />
            )}
            {conflictText && <PlaceConflictNote label={t("water.panel.savedValue")} value={conflictText} />}
          </Stack>
        );
      })}
    </Stack>
  );
}

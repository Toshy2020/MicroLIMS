import { Button, Checkbox, FormControlLabel, FormHelperText, Stack, TextField } from "@mui/material";
import type { TFunction } from "i18next";
import { useTranslation } from "../../i18n";
import type { LimitType, ResultBasis, UpdateSpecificationPayload } from "../laboratoryConfiguration/specifications/services/SpecificationService";
import { getLimitTypeOptions, getToleranceModeOptions } from "../laboratoryConfiguration/items/specWizard/specHelpers";
import { Choice, NumberField } from "./StabilityFields";

const bases: ResultBasis[] = ["MgPerKg", "MgPerUnit", "PercentLabelClaim", "PercentAsIs", "PercentDriedBasis", "PercentAnhydrousBasis", "Ppm"];
const relatedRows = ["Named", "UnspecifiedEach", "Total", "TotalOthers"] as const;
const dosageForms = ["Tablet", "HardCapsule", "SoftCapsule"] as const;

type LimitText = "parameterName" | "unit" | "referenceStandard" | "expectedResultText" | "sampleQuantityUnit" |
  "alertLimit" | "actionLimit" | "specLimit" | "labelClaimUnit";
type LimitNumber = "lowerLimit" | "upperLimit" | "target" | "tolerance" | "sampleQuantity" | "dilutionFactor" |
  "displayOrder" | "labelClaim" | "hplcMethodAnalyteId" | "hplcMethodImpurityId" | "icpTestElementId";

export function validateAmendmentLimit(
  value: UpdateSpecificationPayload,
  t: TFunction<"stability">,
  spec: TFunction<"labConfig">,
  msg: TFunction<"serverMessages">,
  includeRequired = true
): Record<string, string> {
  const errors: Record<string, string> = {};
  const invalidNum = (n: number | null | undefined) => n == null || Number.isNaN(n);

  if (includeRequired) {
    if (!value.testCode) errors.testCode = spec("specWizard.errors.testRequired");
    if (!value.parameterName?.trim()) errors.parameterName = msg("Specification.ParameterNameRequired");
    if (!value.limitType) errors.limitType = t("chooseLimitType");
  }

  switch (value.limitType) {
    case "Range":
      if (includeRequired && invalidNum(value.lowerLimit)) errors.lowerLimit = msg("Specification.RangeLimitsRequired");
      if (includeRequired && invalidNum(value.upperLimit)) errors.upperLimit = msg("Specification.RangeLimitsRequired");
      if (!invalidNum(value.lowerLimit) && !invalidNum(value.upperLimit) && (value.lowerLimit as number) > (value.upperLimit as number)) {
        errors.lowerLimit = msg("Specification.LowerLimitCannotExceedUpper");
      }
      break;
    case "NotMoreThan":
      if (includeRequired && invalidNum(value.upperLimit)) errors.upperLimit = msg("Specification.UpperLimitRequiredForNotMoreThan");
      break;
    case "NotLessThan":
      if (includeRequired && invalidNum(value.lowerLimit)) errors.lowerLimit = msg("Specification.LowerLimitRequiredForNotLessThan");
      break;
    case "TargetWithTolerance":
      if (includeRequired && invalidNum(value.target)) errors.target = msg("Specification.TargetAndToleranceRequired");
      if (includeRequired && invalidNum(value.tolerance)) errors.tolerance = msg("Specification.TargetAndToleranceRequired");
      else if (!invalidNum(value.tolerance) && (value.tolerance as number) <= 0) errors.tolerance = msg("Specification.ToleranceMustBePositive");
      if (includeRequired && !value.toleranceMode) errors.toleranceMode = msg("Specification.ToleranceModeRequired");
      break;
    case "Qualitative":
      if (includeRequired && !value.expectedResultText?.trim()) errors.expectedResultText = msg("Specification.ExpectedResultTextRequiredForQualitative");
      break;
    case "PresenceAbsence":
      if (includeRequired && !value.expectedState) errors.expectedState = msg("Specification.ExpectedStateRequiredForPresenceAbsence");
      break;
    case "MultiStage": {
      const stages = value.stages ?? [];
      if (includeRequired && stages.length === 0) errors.stages = msg("Specification.MultiStageAtLeastOneStage");
      else if (includeRequired && stages.some(s => !s.stageLabel.trim())) errors.stages = msg("Specification.StageLabelRequiredForStages");
      else if (includeRequired && stages.some(s => !s.acceptanceCriteriaText.trim())) errors.stages = msg("Specification.AcceptanceCriteriaRequiredForStages");
      break;
    }
    case "DissolutionQ":
      if (value.lowerLimit != null && !Number.isNaN(value.lowerLimit) ? (value.lowerLimit <= 0 || value.lowerLimit > 100) : includeRequired) {
        errors.lowerLimit = spec("specWizard.errors.dissolutionQRange");
      }
      if (value.labelClaim != null && !Number.isNaN(value.labelClaim) ? value.labelClaim <= 0 : includeRequired) {
        errors.labelClaim = spec("specWizard.errors.dissolutionLabelClaimPositive");
      }
      break;
    case "DisintegrationTime":
      if (value.upperLimit != null && !Number.isNaN(value.upperLimit) ? value.upperLimit <= 0 : includeRequired) {
        errors.upperLimit = spec("specWizard.errors.disintegrationTimePositive");
      }
      break;
    case "WeightVariation":
      if (includeRequired && !value.dosageForm) errors.dosageForm = spec("specWizard.errors.weightVariationDosageForm");
      break;
    default:
      break;
  }

  if (value.resultBasis === "MgPerUnit") {
    if (value.labelClaim != null && !Number.isNaN(value.labelClaim) ? value.labelClaim <= 0 : includeRequired) {
      errors.labelClaim = spec("specWizard.errors.labelClaimPositive");
    }
    if (includeRequired && !value.labelClaimUnit?.trim()) {
      errors.labelClaimUnit = spec("specWizard.errors.labelClaimUnitRequired");
    }
  }
  if (value.resultBasis === "Ppm" && !value.hplcMethodAnalyteId) {
    errors.resultBasis = msg("Specification.PpmOnlyResidualSolvent");
  }
  if (value.relatedSubstanceRow === "Named" && !value.hplcMethodImpurityId) {
    errors.hplcMethodImpurityId = spec("specWizard.errors.impurityRequired");
  }

  return errors;
}

function withLimitType(value: UpdateSpecificationPayload, limitType: LimitType | undefined): UpdateSpecificationPayload {
  return {
    testCode: value.testCode, parameterName: value.parameterName, displayOrder: value.displayOrder,
    referenceStandard: value.referenceStandard, productionStageRole: value.productionStageRole,
    resultBasis: value.resultBasis, hplcMethodAnalyteId: value.hplcMethodAnalyteId,
    hplcMethodImpurityId: value.hplcMethodImpurityId, relatedSubstanceRow: value.relatedSubstanceRow,
    icpTestElementId: value.icpTestElementId, limitType,
    unit: limitType === "WeightVariation" ? "mg" : limitType === "DisintegrationTime" ? "min" : value.unit,
    labelClaimUnit: limitType === "DissolutionQ" ? "mg" : null,
    toleranceMode: limitType === "TargetWithTolerance" ? "Absolute" : null,
    expectedState: limitType === "PresenceAbsence" ? "Absence" : null,
    stages: limitType === "MultiStage" ? [{ stageNumber: 1, stageLabel: "", acceptanceCriteriaText: "" }] : undefined
  };
}

export function AmendmentLimitFields({ value, testCodes, errors = {}, onChange }: {
  value: UpdateSpecificationPayload; testCodes: string[]; errors?: Record<string, string>;
  onChange: (value: UpdateSpecificationPayload) => void;
}) {
  const { t } = useTranslation("stability");
  const { t: spec } = useTranslation("labConfig");
  const limitTypes = getLimitTypeOptions(spec);
  const type = value.limitType;
  const fixedUnit = type === "WeightVariation" || type === "DisintegrationTime";
  const stages = value.stages ?? [];
  const stringField = (key: LimitText, label: string, required = false, disabled = false) =>
    <TextField label={label} required={required} disabled={disabled} value={value[key] ?? ""}
      error={Boolean(errors[key])} helperText={errors[key]}
      onChange={e => onChange({ ...value, [key]: e.target.value || null })} />;
  const numberField = (key: LimitNumber, label: string, required = false) =>
    <NumberField label={label} optional={!required} value={value[key] ?? null}
      error={Boolean(errors[key])} helperText={errors[key]}
      onChange={next => onChange({ ...value, [key]: next })} />;
  const updateStage = (index: number, patch: Partial<(typeof stages)[number]>) =>
    onChange({ ...value, stages: stages.map((stage, i) => i === index ? { ...stage, ...patch } : stage) });

  return <>
    <Choice optional label={t("test")} value={value.testCode}
      error={Boolean(errors.testCode)} helperText={errors.testCode}
      items={testCodes.map(code => ({ value: code, label: code }))}
      onChange={testCode => onChange({ ...value, testCode })} />
    {stringField("parameterName", t("parameter"), true)}
    <Choice label={spec("specWizard.limitStep.summary.limitType")} value={type ?? ""} items={limitTypes}
      error={Boolean(errors.limitType)} helperText={errors.limitType}
      onChange={next => onChange(withLimitType(value, limitTypes.find(option => option.value === next)?.value))} />
    {type && <>
      {(type === "Range" || type === "NotLessThan") && numberField("lowerLimit", t("lowerLimitField"), true)}
      {(type === "Range" || type === "NotMoreThan") && numberField("upperLimit", t("upperLimitField"), true)}
      {type === "Range" && <>
        <FormControlLabel label={spec("specWizard.numericLimits.lowerInclusive")} control={
          <Checkbox checked={value.lowerInclusive ?? true} onChange={e => onChange({ ...value, lowerInclusive: e.target.checked })} />} />
        <FormControlLabel label={spec("specWizard.numericLimits.upperInclusive")} control={
          <Checkbox checked={value.upperInclusive ?? true} onChange={e => onChange({ ...value, upperInclusive: e.target.checked })} />} />
      </>}
      {type === "TargetWithTolerance" && <>
        {numberField("target", spec("specWizard.numericLimits.targetLabel"), true)}
        {numberField("tolerance", spec("specWizard.numericLimits.toleranceLabel"), true)}
        <Choice label={spec("specWizard.numericLimits.modeLabel")} value={value.toleranceMode ?? ""}
          error={Boolean(errors.toleranceMode)} helperText={errors.toleranceMode}
          items={[...getToleranceModeOptions(spec)]}
          onChange={next => onChange({ ...value, toleranceMode: next === "Absolute" || next === "Percent" ? next : null })} />
      </>}
      {type === "CountTiered" && <>
        {stringField("alertLimit", spec("specWizard.countTieredLimits.alertLabel"))}
        {stringField("actionLimit", spec("specWizard.countTieredLimits.actionLabel"))}
        {stringField("specLimit", spec("specWizard.countTieredLimits.specLabel"))}
        {numberField("dilutionFactor", spec("specWizard.unitStep.dilutionLabel"))}
      </>}
      {type === "Qualitative" && stringField("expectedResultText", spec("specWizard.qualitativeLimits.expectedTextLabel"), true)}
      {type === "PresenceAbsence" && <>
        <Choice label={spec("specWizard.qualitativeLimits.expectedStateLabel")} value={value.expectedState ?? ""}
          error={Boolean(errors.expectedState)} helperText={errors.expectedState}
          items={[{ value: "Absence", label: spec("specWizard.qualitativeLimits.absence") },
            { value: "Presence", label: spec("specWizard.qualitativeLimits.presence") }]}
          onChange={next => onChange({ ...value, expectedState: next === "Absence" || next === "Presence" ? next : null })} />
        {numberField("sampleQuantity", spec("specWizard.qualitativeLimits.sampleQtyLabel"))}
        {stringField("sampleQuantityUnit", spec("specWizard.qualitativeLimits.qtyUnitLabel"))}
      </>}
      {type === "MultiStage" && <>
        {stages.map((stage, index) => <Stack component="fieldset" key={stage.stageNumber} spacing={1} sx={{ borderColor: "divider" }}>
          <legend>{spec("specWizard.stageLimits.stageNumLabel")} {stage.stageNumber}</legend>
          <TextField required label={spec("specWizard.stageLimits.stageLabelLabel")} value={stage.stageLabel}
            onChange={e => updateStage(index, { stageLabel: e.target.value })} />
          <TextField required multiline label={spec("specWizard.stageLimits.criteriaLabel")} value={stage.acceptanceCriteriaText}
            onChange={e => updateStage(index, { acceptanceCriteriaText: e.target.value })} />
          <Button disabled={stages.length <= 1} onClick={() => onChange({ ...value, stages: stages.filter((_, i) => i !== index)
            .map((entry, i) => ({ ...entry, stageNumber: i + 1 })) })}>
            {spec("specWizard.stageLimits.removeAriaLabel", { index: index + 1 })}
          </Button>
        </Stack>)}
        {errors.stages && <FormHelperText error>{errors.stages}</FormHelperText>}
        <Button onClick={() => onChange({ ...value, stages: [...stages, {
          stageNumber: stages.length + 1, stageLabel: "", acceptanceCriteriaText: ""
        }] })}>{spec("specWizard.stageLimits.addStage")}</Button>
      </>}
      {type === "DissolutionQ" && numberField("lowerLimit", spec("specWizard.stageLimits.qLabel"), true)}
      {type === "DisintegrationTime" && numberField("upperLimit", spec("specWizard.stageLimits.timeLimitLabel"), true)}
      {type === "WeightVariation" && <Choice label={spec("specWizard.stageLimits.dosageFormLabel")} value={value.dosageForm ?? ""}
        error={Boolean(errors.dosageForm)} helperText={errors.dosageForm}
        items={dosageForms.map(form => ({ value: form, label: spec(`specWizard.stageLimits.dosageForms.${form}`) }))}
        onChange={next => onChange({ ...value, dosageForm: dosageForms.find(form => form === next) ?? null })} />}
      {stringField("unit", spec("specWizard.unitStep.unitLabel"), fixedUnit, fixedUnit)}
      {stringField("referenceStandard", spec("specWizard.unitStep.referenceLabel"))}
      {type === "DissolutionQ" && <>
        {numberField("labelClaim", spec("specWizard.methodStep.summary.labelClaim"), true)}
        {stringField("labelClaimUnit", spec("specWizard.methodStep.summary.labelClaimUnit"), true, true)}
      </>}
      <Choice optional label={spec("specWizard.testStep.productionStageLabel")} value={value.productionStageRole ?? ""}
        items={[{ value: "Stability", label: t("stabilityStage") }]}
        onChange={next => onChange({ ...value, productionStageRole: next === "Stability" ? next : null })} />
      <details>
        <summary>{t("limitMethodDetails")}</summary>
        <Stack spacing={2} sx={{ mt: 2 }}>
          {<NumberField optional label={t("limitDisplayOrder")} value={value.displayOrder ?? null}
            onChange={displayOrder => onChange({ ...value, displayOrder: displayOrder ?? undefined })} />}
          <Choice optional label={spec("specWizard.methodStep.summary.resultBasis")} value={value.resultBasis ?? ""}
            error={Boolean(errors.resultBasis)} helperText={errors.resultBasis}
            items={bases.map(basis => ({ value: basis, label: t(`limitBasis.${basis}`) }))}
            onChange={next => onChange({ ...value, resultBasis: bases.find(basis => basis === next) ?? null })} />
          {!["DissolutionQ", "DisintegrationTime", "WeightVariation"].includes(type) && <>
            {numberField("labelClaim", spec("specWizard.methodStep.summary.labelClaim"))}
            {stringField("labelClaimUnit", spec("specWizard.methodStep.summary.labelClaimUnit"))}
          </>}
          {numberField("hplcMethodAnalyteId", t("limitAnalyteId"))}
          <Choice optional label={spec("specWizard.methodStep.summary.relatedSubstanceRow")} value={value.relatedSubstanceRow ?? ""}
            items={relatedRows.map(row => ({ value: row, label: spec(`specWizard.methodStep.relatedRowLabels.${row}`) }))}
            onChange={next => onChange({ ...value, relatedSubstanceRow: relatedRows.find(row => row === next) ?? null })} />
          {numberField("hplcMethodImpurityId", t("limitImpurityId"))}
          {numberField("icpTestElementId", t("limitElementId"))}
        </Stack>
      </details>
    </>}
  </>;
}

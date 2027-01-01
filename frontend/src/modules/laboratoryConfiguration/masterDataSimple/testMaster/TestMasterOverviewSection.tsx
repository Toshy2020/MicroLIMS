import { Box, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { tableHeadSx } from "../../../../theme";
import { EQUATION_TYPE_LABELS } from "./testMasterConstants";
import { workflowTypeLabel } from "./testMasterRegisterHelpers";

interface FactItem {
  label: string;
  value: string | number | boolean | null | undefined;
}

function FactGroup({ title, items }: { title: string; items: FactItem[] }) {
  const { t } = useTranslation("masterData");
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
        {title}
      </Typography>
      <Box
        component="dl"
        sx={{
          m: 0,
          display: "grid",
          gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 1fr))", md: "repeat(3, minmax(0, 1fr))" },
          columnGap: 3,
          rowGap: 1.5
        }}
      >
        {items.map((item) => {
          const display =
            typeof item.value === "boolean"
              ? item.value
                ? t("testMasterRecord.yes")
                : t("testMasterRecord.no")
              : item.value === null || item.value === undefined || item.value === ""
                ? t("common.dash")
                : String(item.value);
          return (
            <Box key={item.label} sx={{ minWidth: 0 }}>
              <Typography component="dt" variant="caption" color="text.secondary" sx={{ display: "block" }}>
                {item.label}
              </Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 600, overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" }}>
                {display}
              </Typography>
            </Box>
          );
        })}
      </Box>
    </Paper>
  );
}

function formatAreaLabel(area: TestDefinitionOption["physchemArea"], t: (k: string) => string): string {
  if (area === "FinishedProduct") return t("testMastersRegister.areaFp");
  if (area === "RawPackaging") return t("testMastersRegister.areaRmPm");
  return t("testMastersRegister.areaBoth");
}

function formatMoistureRole(role: TestDefinitionOption["moistureRole"], t: (k: string) => string): string {
  if (role === "LossOnDrying") return t("testWizard.typeBlocks.gravimetric.moistureLod");
  if (role === "Water") return t("titration.moistureRoleWater");
  return t("testWizard.typeBlocks.gravimetric.moistureNone");
}

function resolveLookupName(
  id: number | null | undefined,
  names: Record<number, string>,
  t: (k: string, opts?: Record<string, unknown>) => string
): string | null {
  if (id == null) return null;
  return names[id] ?? t("testMasterRecord.nameNotAvailable", { id });
}

export function TestMasterOverviewSection({
  test,
  labName,
  isFp,
  hplcMethodName,
  solutionNames = {},
  materialNames = {}
}: {
  test: TestDefinitionOption;
  labName: string;
  isFp: boolean;
  hplcMethodName?: string | null;
  solutionNames?: Record<number, string>;
  materialNames?: Record<number, string>;
}) {
  const { t } = useTranslation("masterData");
  const equationLabel = test.equationType
    ? t(`testMaster.constants.equationTypes.${test.equationType}`, {
        defaultValue: EQUATION_TYPE_LABELS[test.equationType] ?? test.equationType
      })
    : t("common.dash");

  const basicsItems: FactItem[] = [
    { label: t("testWizard.basics.summary.code"), value: test.code },
    { label: t("testWizard.basics.summary.displayName"), value: test.displayName },
    { label: t("testWizard.basics.summary.section"), value: labName },
    { label: t("testWizard.basics.summary.workflowType"), value: workflowTypeLabel(test.workflowType, t) },
    { label: t("testMasterPage.columns.status"), value: test.isActive ? t("testMasterPage.statusActive") : t("testMasterPage.statusFrozen") },
    { label: t("testWizard.basics.summary.coaOrder"), value: test.coaDisplayOrder },
    { label: t("testWizard.basics.summary.requalificationMonths"), value: test.requalificationMonths },
    ...(isFp ? [{ label: t("testWizard.typeSettings.summary.area"), value: formatAreaLabel(test.physchemArea, t) }] : []),
    ...(test.cleaningGroup && test.physchemArea !== "RawPackaging"
      ? [{ label: t("testWizard.basics.cleaningGroup.label"), value: t(`testWizard.basics.cleaningGroup.${test.cleaningGroup}`) }]
      : [])
  ];

  const wf = test.workflowType;

  return (
    <Stack spacing={2}>
      <FactGroup title={t("testMasterRecord.groups.basics")} items={basicsItems} />

      {isFp && (
        <FactGroup
          title={t("testMasterRecord.groups.equation")}
          items={[
            { label: t("testWizard.typeSettings.summary.equationType"), value: equationLabel },
            { label: t("testMasterRecord.fields.perContainer"), value: Boolean(test.perContainer) },
            { label: t("testMasterRecord.fields.moistureRole"), value: formatMoistureRole(test.moistureRole, t) }
          ]}
        />
      )}

      {(wf === "HplcMethodAssay" || wf === "Dissolution") && (
        <FactGroup
          title={t("testMasterRecord.groups.hplcSst")}
          items={[
            { label: t("testWizard.typeSettings.summary.hplcMethod"), value: hplcMethodName ?? (test.hplcMethodId ? `#${test.hplcMethodId}` : null) },
            { label: t("testMaster.workflowSteps.hplc.methodAbbreviation"), value: test.methodAbbreviation },
            { label: t("testMasterRecord.fields.requiresSst"), value: Boolean(test.requiresSystemSuitability) },
            { label: t("testMasterRecord.fields.sstMaxRsdPercent"), value: test.sstMaxRsdPercent },
            { label: t("testMasterRecord.fields.sstMinResolution"), value: test.sstMinResolution },
            { label: t("testMasterRecord.fields.sstMaxTailingFactor"), value: test.sstMaxTailingFactor },
            { label: t("testMasterRecord.fields.sstMinTheoreticalPlates"), value: test.sstMinTheoreticalPlates }
          ]}
        />
      )}

      {wf === "IcpMethodAssay" && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
            {t("testMaster.workflowSteps.icp.title")}
          </Typography>
          <Box
            component="dl"
            sx={{
              m: 0,
              mb: (test.icpElements ?? []).length > 0 ? 2 : 0,
              display: "grid",
              gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 1fr))", md: "repeat(5, minmax(0, 1fr))" },
              columnGap: 3,
              rowGap: 1.5
            }}
          >
            {[
              [t("testMaster.workflowSteps.hplc.methodAbbreviation"), test.methodAbbreviation],
              [t("testMaster.workflowSteps.icp.testType"), test.icpMode ? t(`testMaster.icp.modes.${test.icpMode.toLowerCase()}`, { defaultValue: test.icpMode }) : null],
              [t("testMasterRecord.fields.icpSampleForm"), test.icpSampleForm ? t(`testMaster.icp.sampleForms.${test.icpSampleForm.toLowerCase()}`, { defaultValue: test.icpSampleForm }) : null],
              [t("testMasterRecord.fields.icpTheoreticalAmount"), test.icpTheoreticalAmount],
              [t("testMasterRecord.fields.icpSpecificGravity"), test.icpSpecificGravity]
            ].map(([label, val]) => (
              <Box key={String(label)}>
                <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
                <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                  {val === null || val === undefined || val === "" ? t("common.dash") : String(val)}
                </Typography>
              </Box>
            ))}
          </Box>
          {(test.icpElements ?? []).length > 0 && (
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow sx={tableHeadSx}>
                    <TableCell>{t("testMasterRecord.fields.icpElementSymbol")}</TableCell>
                    <TableCell>{t("testMasterRecord.fields.icpTargetPpm")}</TableCell>
                    <TableCell>{t("testMasterRecord.fields.icpCleaningLimitPpm")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(test.icpElements ?? []).map((el) => (
                    <TableRow key={el.id ?? `${el.displayOrder}-${el.symbol}`}>
                      <TableCell sx={{ fontWeight: 600 }}>{el.symbol}</TableCell>
                      <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{el.targetPpm ?? t("common.dash")}</TableCell>
                      <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{el.cleaningLimitPpm ?? t("common.dash")}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Paper>
      )}

      {wf === "Measurement" && (
        <FactGroup
          title={t("testMaster.workflowSteps.measurement.title")}
          items={[
            {
              label: t("testMaster.workflowSteps.measurement.evaluationBasis"),
              value: test.evaluationBasis
                ? t(`testWizard.typeBlocks.measurement.basis${test.evaluationBasis}`, { defaultValue: test.evaluationBasis })
                : null
            },
            { label: t("testMaster.workflowSteps.measurement.replicateCount"), value: test.replicateCount },
            { label: t("testMaster.workflowSteps.gravimetric.conditionFields"), value: test.conditionFields }
          ]}
        />
      )}

      {wf === "Gravimetric" && (
        <FactGroup
          title={t("testMaster.workflowSteps.gravimetric.title")}
          items={[
            { label: t("testMaster.workflowSteps.measurement.replicateCount"), value: test.replicateCount },
            { label: t("testMaster.workflowSteps.gravimetric.usesTare"), value: Boolean(test.usesTare) },
            { label: t("testMaster.workflowSteps.gravimetric.conditionFields"), value: test.conditionFields },
            { label: t("testMasterRecord.fields.moistureRole"), value: formatMoistureRole(test.moistureRole, t) }
          ]}
        />
      )}

      {wf === "Titration" && (
        <FactGroup
          title={t("testMaster.workflowSteps.titration.title")}
          items={[
            {
              label: t("testMaster.workflowSteps.titration.type"),
              value: test.titrationType ? t(`titration.types.${test.titrationType}`, { defaultValue: test.titrationType }) : null
            },
            { label: t("testMasterRecord.fields.titrationNonAqueous"), value: test.titrationNonAqueous },
            {
              label: t("testMaster.workflowSteps.titration.mode"),
              value: test.titrationMode ? t(`titration.modes.${test.titrationMode}`, { defaultValue: test.titrationMode }) : null
            },
            {
              label: t("testMaster.workflowSteps.titration.calculation"),
              value: test.titrationCalculation ? t(`titration.calculations.${test.titrationCalculation}`, { defaultValue: test.titrationCalculation }) : null
            },
            {
              label: t("titration.titrantLabel"),
              value: resolveLookupName(test.titrantSolutionMasterId, solutionNames, t)
            },
            { label: t("testMasterRecord.fields.titrationEquivalencyFactor"), value: test.titrationEquivalencyFactor },
            { label: t("testMasterRecord.fields.titrationBlankRequired"), value: test.titrationBlankRequired },
            {
              label: t("titration.excessTitrantLabel"),
              value: resolveLookupName(test.titrationExcessSolutionMasterId, solutionNames, t)
            },
            { label: t("testMasterRecord.fields.titrationExcessVolumeMl"), value: test.titrationExcessVolumeMl },
            { label: t("testMasterRecord.fields.titrationMaxRsdPercent"), value: test.titrationMaxRsdPercent },
            {
              label: t("testMaster.workflowSteps.titration.endpoint"),
              value: test.titrationEndpoint ? t(`titration.endpoints.${test.titrationEndpoint}`, { defaultValue: test.titrationEndpoint }) : null
            },
            {
              label: t("testMasterRecord.fields.titrationIndicator"),
              value: test.titrationIndicator ?? resolveLookupName(test.titrationIndicatorEntryId, materialNames, t)
            },
            { label: t("testMasterRecord.fields.titrationTempCorrection"), value: test.titrationTempCorrection },
            { label: t("testMasterRecord.fields.titrationExpansionCoefficient"), value: test.titrationExpansionCoefficient },
            {
              label: t("titration.referenceStandardLabel"),
              value: resolveLookupName(test.titrationStandardEntryId, materialNames, t)
            },
            { label: t("testMaster.workflowSteps.titration.replicates"), value: test.replicateCount }
          ]}
        />
      )}

      {wf === "UvSpectrophotometry" && (
        <FactGroup
          title={t("testMaster.workflowSteps.uv.title")}
          items={[
            {
              label: t("testMaster.workflowSteps.uv.calculationMode"),
              value: test.uvCalculationMode ? t(`testMaster.uv.modes.${test.uvCalculationMode}.label`, { defaultValue: test.uvCalculationMode }) : null
            },
            { label: t("testMaster.workflowSteps.uv.specificAbsorbance"), value: test.uvSpecificAbsorbance },
            { label: t("testMaster.workflowSteps.uv.totalVolume"), value: test.uvTotalVolumeMl },
            { label: t("testMaster.workflowSteps.uv.standardVolume"), value: test.uvStandardVolumeMl },
            {
              label: t("testMaster.workflowSteps.uv.standardMaterial"),
              value: test.uvStandardEntryName ?? resolveLookupName(test.uvStandardEntryId, materialNames, t)
            },
            { label: t("testMaster.workflowSteps.titration.replicates"), value: test.replicateCount }
          ]}
        />
      )}

      {wf === "Dissolution" && (
        <FactGroup
          title={t("testMaster.workflowSteps.dissolution.title")}
          items={[
            { label: t("testMaster.workflowSteps.dissolution.s1Offset"), value: test.dissolutionS1Offset },
            { label: t("testMaster.workflowSteps.dissolution.s2MinOffset"), value: test.dissolutionS2MinOffset },
            { label: t("testMaster.workflowSteps.dissolution.s3MinOffset"), value: test.dissolutionS3MinOffset },
            { label: t("testMaster.workflowSteps.dissolution.s3MaxBelowS2"), value: test.dissolutionS3MaxBelowS2Min },
            { label: t("testMaster.workflowSteps.gravimetric.conditionFields"), value: test.conditionFields }
          ]}
        />
      )}

      {wf === "Disintegration" && (
        <FactGroup
          title={t("testMaster.workflowSteps.disintegration.title")}
          items={[
            { label: t("testMaster.workflowSteps.disintegration.stage1Units"), value: test.disintegrationStage1Units },
            { label: t("testMaster.workflowSteps.disintegration.stage2Units"), value: test.disintegrationStage2Units },
            { label: t("testMaster.workflowSteps.disintegration.maxS1Failures"), value: test.disintegrationMaxStage1Failures },
            { label: t("testMaster.workflowSteps.disintegration.minPassTotal"), value: test.disintegrationMinPassTotal },
            { label: t("testMaster.workflowSteps.gravimetric.conditionFields"), value: test.conditionFields }
          ]}
        />
      )}

      {wf === "WeightVariation" && (
        <FactGroup
          title={t("testMaster.workflowSteps.weightVariation.title")}
          items={[
            { label: t("testMaster.workflowSteps.weightVariation.unitCount"), value: test.wvUnitCount },
            { label: t("testMasterRecord.fields.wvTabletBand1MaxMg"), value: test.wvTabletBand1MaxMg },
            { label: t("testMasterRecord.fields.wvTabletBand1Percent"), value: test.wvTabletBand1Percent },
            { label: t("testMasterRecord.fields.wvTabletBand2MaxMg"), value: test.wvTabletBand2MaxMg },
            { label: t("testMasterRecord.fields.wvTabletBand2Percent"), value: test.wvTabletBand2Percent },
            { label: t("testMasterRecord.fields.wvTabletBand3Percent"), value: test.wvTabletBand3Percent },
            { label: t("testMasterRecord.fields.wvTabletMaxOutside"), value: test.wvTabletMaxOutside },
            { label: t("testMasterRecord.fields.wvCapsuleInnerPercent"), value: test.wvCapsuleInnerPercent },
            { label: t("testMasterRecord.fields.wvCapsuleOuterPercent"), value: test.wvCapsuleOuterPercent },
            { label: t("testMasterRecord.fields.wvCapsuleS1MaxOutside"), value: test.wvCapsuleS1MaxOutside },
            { label: t("testMasterRecord.fields.wvCapsuleS1MaxForRetest"), value: test.wvCapsuleS1MaxForRetest },
            { label: t("testMasterRecord.fields.wvCapsuleS2ExtraUnits"), value: test.wvCapsuleS2ExtraUnits },
            { label: t("testMasterRecord.fields.wvCapsuleS2MaxOutside"), value: test.wvCapsuleS2MaxOutside },
            { label: t("testMaster.workflowSteps.gravimetric.conditionFields"), value: test.conditionFields }
          ]}
        />
      )}

      {wf === "Qualitative" && (
        <FactGroup
          title={t("testMaster.workflowSteps.qualitative.title")}
          items={[{ label: t("testMasterRecord.fields.perContainer"), value: Boolean(test.perContainer) }]}
        />
      )}
    </Stack>
  );
}

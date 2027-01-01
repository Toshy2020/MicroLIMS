import { Box, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { EQUATION_TYPE_LABELS } from "./testMasterConstants";

export function WorkflowTypeSummary({ test }: { test: TestDefinitionOption }) {
  const { t } = useTranslation("masterData");

  if (test.workflowType === "HplcMethodAssay") {
    return (
      <>
        <Box sx={{ mb: 2, p: 1.5, bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
          <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "primary.main" }}>{t("testMaster.workflowSteps.hplc.title")}</Typography>
          <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap", alignItems: "center" }}>
            <Box>
              <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.hplc.equationType")}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{t(`testMaster.constants.equationTypes.${test.equationType ?? "HplcMethodAssay"}`, { defaultValue: EQUATION_TYPE_LABELS[test.equationType ?? "HplcMethodAssay"] ?? test.equationType ?? "" })}</Typography>
            </Box>
            <Box>
              <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.hplc.methodAbbreviation")}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{test.methodAbbreviation ?? "—"}</Typography>
            </Box>
            <Box>
              <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.hplc.systemSuitability")}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{t("testMaster.workflowSteps.hplc.systemSuitabilityValue")}</Typography>
            </Box>
          </Stack>
        </Box>
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 1 }}>
          {t("testMaster.workflowSteps.hplc.noStepsNote")}
        </Typography>
      </>
    );
  }

  if (test.workflowType === "IcpMethodAssay") {
    return (
      <>
        <Box sx={{ mb: 2, p: 1.5, bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
          <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "primary.main" }}>{t("testMaster.workflowSteps.icp.title")}</Typography>
          <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap", alignItems: "center" }}>
            <Box>
              <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.icp.testType")}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {test.icpMode === "Impurity" ? t("testMaster.workflowSteps.icp.impurity") : test.icpMode === "Assay" ? t("testMaster.workflowSteps.icp.assay") : t("testMaster.workflowSteps.icp.notConfigured")}
              </Typography>
            </Box>
            {test.icpMode === "Assay" && (
              <Box>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.icp.sampleBasis")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {test.icpSampleForm === "Liquid"
                    ? t("testMaster.workflowSteps.icp.thVol", { amount: test.icpTheoreticalAmount ?? "—", sg: test.icpSpecificGravity ?? "—" })
                    : t("testMaster.workflowSteps.icp.thWt", { amount: test.icpTheoreticalAmount ?? "—" })}
                </Typography>
              </Box>
            )}
            <Box>
              <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.icp.elements")}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {(test.icpElements ?? []).length === 0
                  ? t("testMaster.workflowSteps.icp.noElements")
                  : (test.icpElements ?? [])
                      .map((e) => (test.icpMode === "Assay" && e.targetPpm != null ? `${e.symbol} (${e.targetPpm} ppm)` : e.symbol))
                      .join(", ")}
              </Typography>
            </Box>
          </Stack>
        </Box>
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 1 }}>
          {t("testMaster.workflowSteps.icp.noStepsNote")}
        </Typography>
      </>
    );
  }

  if (test.workflowType === "Measurement") {
    return (
      <Box sx={{ p: 2, bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
        <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "primary.main" }}>{t("testMaster.workflowSteps.measurement.title")}</Typography>
        <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap", alignItems: "center", mb: 1 }}>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.hplc.equationType")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{t(`testMaster.constants.equationTypes.${test.equationType ?? "Measurement"}`, { defaultValue: EQUATION_TYPE_LABELS[test.equationType ?? "Measurement"] ?? test.equationType ?? "" })}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.measurement.evaluationBasis")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{test.evaluationBasis ?? "Mean"}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.measurement.replicateCount")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{test.replicateCount ?? 1}</Typography>
          </Box>
        </Stack>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("testMaster.workflowSteps.measurement.noStepsNote")}</Typography>
      </Box>
    );
  }

  if (test.workflowType === "Gravimetric") {
    return (
      <Box sx={{ p: 2, bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
        <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "primary.main" }}>{t("testMaster.workflowSteps.gravimetric.title")}</Typography>
        <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap", alignItems: "center", mb: 1 }}>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.hplc.equationType")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{t(`testMaster.constants.equationTypes.${test.equationType ?? "GravimetricLoss"}`, { defaultValue: EQUATION_TYPE_LABELS[test.equationType ?? "GravimetricLoss"] ?? test.equationType ?? "" })}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.measurement.replicateCount")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{test.replicateCount ?? 1}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.gravimetric.usesTare")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{test.usesTare ? t("testMaster.workflowSteps.gravimetric.yes") : t("testMaster.workflowSteps.gravimetric.no")}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.gravimetric.conditionFields")}</Typography>
            <Typography variant="body2">{test.conditionFields || t("testMaster.workflowSteps.gravimetric.noneConfigured")}</Typography>
          </Box>
        </Stack>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("testMaster.workflowSteps.gravimetric.noStepsNote")}</Typography>
      </Box>
    );
  }

  if (test.workflowType === "Titration") {
    return (
      <Box sx={{ p: 2, bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
        <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "primary.main" }}>{t("testMaster.workflowSteps.titration.title")}</Typography>
        <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap", alignItems: "center", mb: 1 }}>
          {[
            [t("testMaster.workflowSteps.titration.type"), test.titrationType],
            [t("testMaster.workflowSteps.titration.mode"), test.titrationMode],
            [t("testMaster.workflowSteps.titration.calculation"), test.titrationCalculation],
            [t("testMaster.workflowSteps.titration.endpoint"), test.titrationEndpoint],
            [t("testMaster.workflowSteps.titration.replicates"), test.replicateCount]
          ].map(([label, value]) => (
            <Box key={String(label)}>
              <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{label}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{value ?? "-"}</Typography>
            </Box>
          ))}
        </Stack>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("testMaster.workflowSteps.titration.noStepsNote")}</Typography>
      </Box>
    );
  }

  if (test.workflowType === "UvSpectrophotometry") {
    return (
      <Box sx={{ p: 2, bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
        <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "primary.main" }}>{t("testMaster.workflowSteps.uv.title")}</Typography>
        <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap", alignItems: "center", mb: 1 }}>
          {[
            [t("testMaster.workflowSteps.uv.calculationMode"), test.uvCalculationMode],
            [t("testMaster.workflowSteps.uv.specificAbsorbance"), test.uvSpecificAbsorbance],
            [t("testMaster.workflowSteps.uv.totalVolume"), test.uvTotalVolumeMl],
            [t("testMaster.workflowSteps.uv.standardVolume"), test.uvStandardVolumeMl],
            [t("testMaster.workflowSteps.uv.standardMaterial"), test.uvStandardEntryName],
            [t("testMaster.workflowSteps.titration.replicates"), test.replicateCount]
          ].filter(([, value]) => value !== undefined && value !== null && value !== "").map(([label, value]) => (
            <Box key={String(label)}>
              <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{label}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{String(value)}</Typography>
            </Box>
          ))}
        </Stack>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("testMaster.workflowSteps.uv.noStepsNote")}</Typography>
      </Box>
    );
  }

  if (test.workflowType === "Qualitative") {
    return (
      <Box sx={{ p: 2, bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
        <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "primary.main" }}>{t("testMaster.workflowSteps.qualitative.title")}</Typography>
        <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap", alignItems: "center", mb: 1 }}>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.hplc.equationType")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{t(`testMaster.constants.equationTypes.${test.equationType ?? "Qualitative"}`, { defaultValue: EQUATION_TYPE_LABELS[test.equationType ?? "Qualitative"] ?? test.equationType ?? "" })}</Typography>
          </Box>
        </Stack>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("testMaster.workflowSteps.qualitative.noStepsNote")}</Typography>
      </Box>
    );
  }

  if (test.workflowType === "Dissolution") {
    return (
      <Box sx={{ p: 2, bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
        <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "primary.main" }}>{t("testMaster.workflowSteps.dissolution.title")}</Typography>
        <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap", alignItems: "center", mb: 1 }}>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.hplc.equationType")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{t(`testMaster.constants.equationTypes.${test.equationType ?? "Dissolution"}`, { defaultValue: EQUATION_TYPE_LABELS[test.equationType ?? "Dissolution"] ?? test.equationType ?? "" })}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.hplc.systemSuitability")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {test.requiresSystemSuitability ? t("testMaster.workflowSteps.dissolution.requiredWithAbbr", { abbr: test.methodAbbreviation ?? t("testMaster.workflowSteps.dissolution.noAbbr") }) : t("testMaster.workflowSteps.dissolution.required")}
            </Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.dissolution.s1Offset")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>≥ Q + {test.dissolutionS1Offset ?? 5} %</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.dissolution.s2MinOffset")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>&lt; Q − {test.dissolutionS2MinOffset ?? 15} %</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.dissolution.s3MinOffset")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>&lt; Q − {test.dissolutionS3MinOffset ?? 25} %</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.dissolution.s3MaxBelowS2")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{t("testMaster.workflowSteps.dissolution.unitsCount", { count: test.dissolutionS3MaxBelowS2Min ?? 2 })}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.gravimetric.conditionFields")}</Typography>
            <Typography variant="body2">{test.conditionFields || t("testMaster.workflowSteps.gravimetric.noneConfigured")}</Typography>
          </Box>
        </Stack>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("testMaster.workflowSteps.dissolution.noStepsNote")}</Typography>
      </Box>
    );
  }

  if (test.workflowType === "Disintegration") {
    return (
      <Box sx={{ p: 2, bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
        <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "primary.main" }}>{t("testMaster.workflowSteps.disintegration.title")}</Typography>
        <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap", alignItems: "center", mb: 1 }}>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.hplc.equationType")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{t(`testMaster.constants.equationTypes.${test.equationType ?? "Disintegration"}`, { defaultValue: EQUATION_TYPE_LABELS[test.equationType ?? "Disintegration"] ?? test.equationType ?? "" })}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.disintegration.stage1Units")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{test.disintegrationStage1Units ?? 6}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.disintegration.stage2Units")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{test.disintegrationStage2Units ?? 12}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.disintegration.maxS1Failures")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{test.disintegrationMaxStage1Failures ?? 2}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.disintegration.minPassTotal")}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{test.disintegrationMinPassTotal ?? 16}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.gravimetric.conditionFields")}</Typography>
            <Typography variant="body2">{test.conditionFields || t("testMaster.workflowSteps.gravimetric.noneConfigured")}</Typography>
          </Box>
        </Stack>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {t("testMaster.workflowSteps.disintegration.noStepsNote", { s1: test.disintegrationStage1Units ?? 6, s2: test.disintegrationStage2Units ?? 12 })}
        </Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2, bgcolor: "background.paper", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
      <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "primary.main" }}>{t("testMaster.workflowSteps.weightVariation.title")}</Typography>
      <Stack useFlexGap direction="row" spacing={3} sx={{ flexWrap: "wrap", alignItems: "center", mb: 1 }}>
        <Box>
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.hplc.equationType")}</Typography>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{t(`testMaster.constants.equationTypes.${test.equationType ?? "WeightVariation"}`, { defaultValue: EQUATION_TYPE_LABELS[test.equationType ?? "WeightVariation"] ?? test.equationType ?? "" })}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.weightVariation.unitCount")}</Typography>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{test.wvUnitCount ?? 20}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.weightVariation.tabletsLabel")}</Typography>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {t("testMaster.workflowSteps.weightVariation.tabletsSummary", {
              b1Mg: test.wvTabletBand1MaxMg ?? 130,
              b1Pct: test.wvTabletBand1Percent ?? 10,
              b2Mg: test.wvTabletBand2MaxMg ?? 324,
              b2Pct: test.wvTabletBand2Percent ?? 7.5,
              b3Pct: test.wvTabletBand3Percent ?? 5,
              maxOut: test.wvTabletMaxOutside ?? 2
            })}
          </Typography>
        </Box>
        <Box>
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.weightVariation.capsulesLabel")}</Typography>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {t("testMaster.workflowSteps.weightVariation.capsulesSummary", {
              inner: test.wvCapsuleInnerPercent ?? 10,
              outer: test.wvCapsuleOuterPercent ?? 25,
              s1Out: test.wvCapsuleS1MaxOutside ?? 2,
              s1Retest: test.wvCapsuleS1MaxForRetest ?? 6,
              s2Extra: test.wvCapsuleS2ExtraUnits ?? 40,
              s2Out: test.wvCapsuleS2MaxOutside ?? 6
            })}
          </Typography>
        </Box>
        <Box>
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>{t("testMaster.workflowSteps.gravimetric.conditionFields")}</Typography>
          <Typography variant="body2">{test.conditionFields || t("testMaster.workflowSteps.gravimetric.noneConfigured")}</Typography>
        </Box>
      </Stack>
      <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("testMaster.workflowSteps.weightVariation.noStepsNote")}</Typography>
    </Box>
  );
}

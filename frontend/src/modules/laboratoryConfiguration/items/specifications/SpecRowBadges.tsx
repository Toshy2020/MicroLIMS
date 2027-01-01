import { Box, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { productionStageRoleLabel, type SpecificationDto } from "../../specifications/services/SpecificationService";
import { gradesOf } from "../../specifications/services/gradeGroups";
import { formatResultBasis } from "../components/copySpecifications";
import type { TestDefinitionSummary } from "../specWizard/SpecificationWizard";

interface SpecRowMetaLineProps {
  spec: SpecificationDto;
  workflowTypeByCode: Record<string, string>;
  testDefinitionByCode: Record<string, TestDefinitionSummary>;
  hplcAnalyteById: Record<number, { name: string }>;
  icpElementById: Record<number, { symbol: string }>;
  approvedNotApplicable?: boolean;
}

export function SpecRowMetaLine({
  spec,
  workflowTypeByCode,
  testDefinitionByCode,
  hplcAnalyteById,
  icpElementById,
  approvedNotApplicable = false
}: SpecRowMetaLineProps) {
  const { t } = useTranslation("labConfig");
  const parts: string[] = [];

  if (spec.isRetired) parts.push(t("items.specifications.badges.retired"));
  if (approvedNotApplicable) parts.push(t("itemsRecord.notApplicableApprovedTag"));
  if (spec.grade) parts.push(t("items.specifications.badges.grade", { grades: gradesOf(spec).join(", ") }));
  if (spec.productionStageRole) {
    parts.push(t("items.specifications.badges.stage", { stage: productionStageRoleLabel(spec.productionStageRole) }));
  }
  if (spec.canEdit === false) {
    parts.push(spec.sectionName || t("items.specifications.badges.otherLab"));
  }
  if (spec.hplcMethodAnalyteId && hplcAnalyteById[spec.hplcMethodAnalyteId]) {
    parts.push(t("items.specifications.badges.analyte", { name: hplcAnalyteById[spec.hplcMethodAnalyteId].name }));
  }
  if (spec.icpTestElementId && icpElementById[spec.icpTestElementId]) {
    parts.push(t("items.specifications.badges.element", { symbol: icpElementById[spec.icpTestElementId].symbol }));
  }
  if (spec.resultBasis) {
    parts.push(
      t("items.specifications.badges.basis", {
        basis: formatResultBasis(
          spec.resultBasis as string,
          workflowTypeByCode[spec.testCode] === "IcpMethodAssay" ||
            testDefinitionByCode[spec.testCode]?.equationType === "IcpMethodAssay",
          t
        )
      })
    );
  }
  if (spec.limitType === "CountTiered" && spec.dilutionFactor != null) {
    parts.push(t("items.specifications.badges.dilutionFactor", { factor: spec.dilutionFactor }));
  }
  if (spec.limitType === "DissolutionQ" && spec.labelClaim != null) {
    parts.push(t("items.specifications.badges.labelClaim", { claim: spec.labelClaim, unit: spec.labelClaimUnit || "mg" }));
  }

  if (parts.length === 0) return null;

  return (
    <Box sx={{ mt: 0.25 }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflowWrap: "anywhere" }}>
        {parts.join(" · ")}
      </Typography>
    </Box>
  );
}

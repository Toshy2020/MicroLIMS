import { Box, Button, Paper, Stack, Typography } from "@mui/material";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import { useTranslation } from "../../../../i18n";
import { monospaceFontFamily } from "../../../../theme/palette";
import type { SpecificationDto } from "../../specifications/services/SpecificationService";
import { gradesOf } from "../../specifications/services/gradeGroups";
import { formatLimitCell } from "../components/copySpecifications";
import type { TestDefinitionSummary } from "../specWizard/SpecificationWizard";
import { SpecRowMetaLine } from "./SpecRowBadges";
import { isRowApprovedNotApplicable, LimitTypeBadge, type ApprovedNotApplicableRecord } from "./specTableHelpers";

interface SpecPhoneCardsProps {
  specs: SpecificationDto[];
  readOnly: boolean;
  workflowTypeByCode: Record<string, string>;
  testDefinitionByCode: Record<string, TestDefinitionSummary>;
  hplcAnalyteById: Record<number, { name: string }>;
  icpElementById: Record<number, { symbol: string }>;
  approvedNaRecords: readonly ApprovedNotApplicableRecord[];
  getTestLabel: (testCode: string) => string;
  emptyText: string;
  onEdit: (spec: SpecificationDto, trigger: HTMLElement | null) => void;
  onRetire: (spec: SpecificationDto, trigger: HTMLElement | null) => void;
  onReinstate: (spec: SpecificationDto, trigger: HTMLElement | null) => void;
}

export function SpecPhoneCards({
  specs,
  readOnly,
  workflowTypeByCode,
  testDefinitionByCode,
  hplcAnalyteById,
  icpElementById,
  approvedNaRecords,
  getTestLabel,
  emptyText,
  onEdit,
  onRetire,
  onReinstate
}: SpecPhoneCardsProps) {
  const { t } = useTranslation("labConfig");

  if (specs.length === 0) {
    return (
      <Paper variant="outlined" sx={{ p: 3, textAlign: "center", color: "text.secondary" }}>
        <Typography variant="body2">{emptyText}</Typography>
      </Paper>
    );
  }

  return (
    <Stack spacing={1.25}>
      {specs.map((spec) => {
        const isMultiStage = spec.limitType === "MultiStage";
        const isLocked = readOnly || spec.canEdit === false;
        const paramTitle = spec.parameterName || getTestLabel(spec.testCode);
        const rowName = `${spec.testCode} · ${paramTitle}`;

        return (
          <Paper key={spec.id ?? `${spec.testCode}-${spec.parameterName ?? ""}`} variant="outlined" sx={{ p: 1.5, opacity: spec.isRetired ? 0.8 : 1 }}>
            <Stack spacing={1}>
              <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1 }}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
                    <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>
                      {spec.testCode}
                    </Box>
                    {" · "}
                    {paramTitle}
                  </Typography>
                  <SpecRowMetaLine
                    spec={spec}
                    workflowTypeByCode={workflowTypeByCode}
                    testDefinitionByCode={testDefinitionByCode}
                    hplcAnalyteById={hplcAnalyteById}
                    icpElementById={icpElementById}
                    approvedNotApplicable={isRowApprovedNotApplicable(gradesOf(spec), spec.testCode, approvedNaRecords)}
                  />
                </Box>
                <Box sx={{ flexShrink: 0 }}>
                  <LimitTypeBadge type={spec.limitType ?? "CountTiered"} />
                </Box>
              </Box>

              <Box
                component="dl"
                sx={{
                  m: 0,
                  display: "grid",
                  gridTemplateColumns: "92px minmax(0, 1fr)",
                  columnGap: 1.5,
                  rowGap: 0.5,
                  fontSize: 13
                }}
              >
                <Box component="dt" sx={{ color: "text.secondary" }}>{t("itemsSpecs.colLimit")}</Box>
                <Box component="dd" sx={{ m: 0, fontVariantNumeric: "tabular-nums" }}>{formatLimitCell(spec, t)}</Box>
                <Box component="dt" sx={{ color: "text.secondary" }}>{t("itemsSpecs.colUnit")}</Box>
                <Box component="dd" sx={{ m: 0 }}>{spec.unit || "—"}</Box>
                <Box component="dt" sx={{ color: "text.secondary" }}>{t("itemsSpecs.colReference")}</Box>
                <Box component="dd" sx={{ m: 0 }}>{spec.referenceStandard || "—"}</Box>
              </Box>

              {isMultiStage && (spec.stages ?? []).length > 0 && (
                <Stack spacing={0.5} sx={{ pl: 1.5, borderLeft: "2px solid", borderColor: "divider" }}>
                  {spec.stages?.map((stage, idx) => (
                    <Typography key={idx} variant="caption" color="text.secondary">
                      {stage.stageLabel}: {stage.acceptanceCriteriaText}
                    </Typography>
                  ))}
                </Stack>
              )}

              {isLocked ? (
                <Box
                  sx={{
                    alignSelf: "flex-start",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 0.5,
                    px: 1.25,
                    minHeight: 36,
                    border: "1px solid",
                    borderColor: "divider",
                    borderRadius: 99,
                    color: "text.secondary"
                  }}
                >
                  <LockOutlinedIcon sx={{ fontSize: 14 }} />
                  <Typography variant="caption" sx={{ fontWeight: 600 }}>
                    {t("itemsSpecs.readOnly")}
                  </Typography>
                </Box>
              ) : spec.isRetired ? (
                <Button
                  size="small"
                  variant="outlined"
                  aria-label={`${t("itemsSpecs.reinstate")}: ${rowName}`}
                  onClick={(e) => onReinstate(spec, e.currentTarget)}
                  sx={{ textTransform: "none", fontWeight: 600, minHeight: 44 }}
                >
                  {t("itemsSpecs.reinstate")}
                </Button>
              ) : (
                <Stack direction="row" spacing={1}>
                  <Button
                    size="small"
                    variant="outlined"
                    aria-label={`${t("itemsSpecs.edit")}: ${rowName}`}
                    onClick={(e) => onEdit(spec, e.currentTarget)}
                    sx={{ flex: 1, textTransform: "none", fontWeight: 600, minHeight: 44 }}
                  >
                    {t("itemsSpecs.edit")}
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    color="error"
                    aria-label={`${t("itemsSpecs.retire")}: ${rowName}`}
                    onClick={(e) => onRetire(spec, e.currentTarget)}
                    sx={{ flex: 1, textTransform: "none", fontWeight: 600, minHeight: 44 }}
                  >
                    {t("itemsSpecs.retire")}
                  </Button>
                </Stack>
              )}
            </Stack>
          </Paper>
        );
      })}
    </Stack>
  );
}

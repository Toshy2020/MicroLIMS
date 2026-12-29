import React from "react";
import {
  Box,
  Button,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography
} from "@mui/material";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import { useTranslation } from "../../../../i18n";
import { tableHeadSx } from "../../../../theme";
import { monospaceFontFamily } from "../../../../theme/palette";
import type { SpecificationDto } from "../../specifications/services/SpecificationService";
import { gradesOf } from "../../specifications/services/gradeGroups";
import { formatLimitCell } from "../components/copySpecifications";
import type { TestDefinitionSummary } from "../specWizard/SpecificationWizard";
import { SpecRowMetaLine } from "./SpecRowBadges";
import { isRowApprovedNotApplicable, LimitTypeBadge, type ApprovedNotApplicableRecord } from "./specTableHelpers";

interface SpecDesktopTableProps {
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

export function SpecDesktopTable({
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
}: SpecDesktopTableProps) {
  const { t } = useTranslation("labConfig");

  return (
    <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 1.5 }}>
      <Table size="small">
        <TableHead>
          <TableRow sx={tableHeadSx}>
            <TableCell sx={{ fontWeight: 700, fontSize: 12, minWidth: 240 }}>
              {t("itemsSpecs.colParameter")}
            </TableCell>
            <TableCell sx={{ fontWeight: 700, fontSize: 12, width: 140 }}>
              {t("itemsSpecs.colLimitType")}
            </TableCell>
            <TableCell sx={{ fontWeight: 700, fontSize: 12, minWidth: 190 }}>
              {t("itemsSpecs.colLimit")}
            </TableCell>
            <TableCell sx={{ fontWeight: 700, fontSize: 12, width: 90 }}>
              {t("itemsSpecs.colUnit")}
            </TableCell>
            <TableCell sx={{ fontWeight: 700, fontSize: 12, minWidth: 140 }}>
              {t("itemsSpecs.colReference")}
            </TableCell>
            <TableCell align="right" sx={{ fontWeight: 700, fontSize: 12, width: 150 }}>
              {t("itemsSpecs.colActions")}
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {specs.length === 0 ? (
            <TableRow>
              <TableCell colSpan={6} sx={{ py: 3, textAlign: "center", color: "text.secondary" }}>
                {emptyText}
              </TableCell>
            </TableRow>
          ) : (
            specs.map((spec) => {
              const isMultiStage = spec.limitType === "MultiStage";
              const isLocked = readOnly || spec.canEdit === false;
              const paramTitle = spec.parameterName || getTestLabel(spec.testCode);
              const rowName = `${spec.testCode} · ${paramTitle}`;

              return (
                <React.Fragment key={spec.id ?? `${spec.testCode}-${spec.parameterName ?? ""}`}>
                  <TableRow hover sx={{ opacity: spec.isRetired ? 0.8 : 1 }}>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>
                          {spec.testCode}
                        </Box>
                        {" · "}
                        <Box component="span">{paramTitle}</Box>
                      </Typography>
                      <SpecRowMetaLine
                        spec={spec}
                        workflowTypeByCode={workflowTypeByCode}
                        testDefinitionByCode={testDefinitionByCode}
                        hplcAnalyteById={hplcAnalyteById}
                        icpElementById={icpElementById}
                        approvedNotApplicable={isRowApprovedNotApplicable(gradesOf(spec), spec.testCode, approvedNaRecords)}
                      />
                    </TableCell>
                    <TableCell>
                      <LimitTypeBadge type={spec.limitType ?? "CountTiered"} />
                    </TableCell>
                    <TableCell sx={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
                      {formatLimitCell(spec, t)}
                    </TableCell>
                    <TableCell sx={{ fontSize: 13 }}>{spec.unit || "—"}</TableCell>
                    <TableCell sx={{ fontSize: 13 }}>{spec.referenceStandard || "—"}</TableCell>
                    <TableCell align="right">
                      {isLocked ? (
                        <Box
                          sx={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 0.5,
                            px: 1,
                            py: 0.25,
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
                          sx={{ textTransform: "none", fontWeight: 600 }}
                        >
                          {t("itemsSpecs.reinstate")}
                        </Button>
                      ) : (
                        <Stack direction="row" spacing={0.75} sx={{ justifyContent: "flex-end" }}>
                          <Button
                            size="small"
                            variant="outlined"
                            aria-label={`${t("itemsSpecs.edit")}: ${rowName}`}
                            onClick={(e) => onEdit(spec, e.currentTarget)}
                            sx={{ textTransform: "none", fontWeight: 600 }}
                          >
                            {t("itemsSpecs.edit")}
                          </Button>
                          <Button
                            size="small"
                            variant="outlined"
                            color="error"
                            aria-label={`${t("itemsSpecs.retire")}: ${rowName}`}
                            onClick={(e) => onRetire(spec, e.currentTarget)}
                            sx={{ textTransform: "none", fontWeight: 600 }}
                          >
                            {t("itemsSpecs.retire")}
                          </Button>
                        </Stack>
                      )}
                    </TableCell>
                  </TableRow>
                  {isMultiStage &&
                    spec.stages?.map((stage, idx) => (
                      <TableRow key={`${spec.id ?? spec.testCode}-stage-${idx}`} sx={{ bgcolor: "action.hover" }}>
                        <TableCell sx={{ pl: 4 }}>
                          <Typography variant="caption" color="text.secondary">
                            ↳ {stage.stageLabel}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <LimitTypeBadge type="StageCriteria" />
                        </TableCell>
                        <TableCell sx={{ fontSize: 13 }}>{stage.acceptanceCriteriaText}</TableCell>
                        <TableCell sx={{ fontSize: 13 }}>{spec.unit || "—"}</TableCell>
                        <TableCell sx={{ fontSize: 13 }}>—</TableCell>
                        <TableCell />
                      </TableRow>
                    ))}
                </React.Fragment>
              );
            })
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

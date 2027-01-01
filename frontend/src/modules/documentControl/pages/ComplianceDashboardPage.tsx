import { useCallback, useEffect, useState } from "react";
import { Box, Button, CircularProgress, Link, Stack, Typography } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import { KpiStrip, LabPage, RegisterTable, type RegisterColumn } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { SectionTitle } from "../../../components/SectionTitle";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { phoneTarget } from "../documentControlStyles";
import { trainingMatrixService } from "../services/trainingMatrixService";
import type { ComplianceKpiSummaryDto, DepartmentComplianceKpiDto, TopOverdueDocumentKpiDto } from "../types/trainingMatrixTypes";

const MATRIX = "/document-control/training-matrix";
const rowLink = { fontWeight: 700, display: "inline-flex", alignItems: "center", minHeight: { xs: 44, sm: 24 } } as const;
// The server's figure with one decimal; nothing is recalculated here.
const percent = (value: number) => `${value.toFixed(1)} %`;

export function ComplianceDashboardPage() {
  const { t } = useTranslation("documentControl");
  const [kpis, setKpis] = useState<ComplianceKpiSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setKpis(await trainingMatrixService.getComplianceKpis());
    } catch (err: unknown) {
      setKpis(null);
      setError(serverMessage(err) ?? getErrorMessage(err, t("compliance.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const overdue = (count: number) => count > 0
    ? <Typography component="span" variant="body2" sx={{ color: "error.main", fontWeight: 700 }}>! {count}</Typography>
    : "0";

  const departmentLink = (d: DepartmentComplianceKpiDto) => (
    <Link component={RouterLink} to={`${MATRIX}?departmentId=${d.departmentId}`} sx={rowLink}>{d.departmentName}</Link>
  );
  const departmentColumns: RegisterColumn<DepartmentComplianceKpiDto>[] = [
    { key: "department", label: t("compliance.columns.department"), render: departmentLink },
    { key: "required", label: t("compliance.columns.required"), align: "right", render: (d) => d.requiredCount },
    { key: "qualified", label: t("compliance.columns.qualified"), align: "right", render: (d) => d.completedCount },
    { key: "overdue", label: t("compliance.columns.overdue"), align: "right", render: (d) => overdue(d.overdueCount) },
    { key: "rate", label: t("compliance.columns.rate"), align: "right", render: (d) => percent(d.complianceRatePercentage) }
  ];

  const documentLink = (d: TopOverdueDocumentKpiDto) => (
    <Box>
      <Link component={RouterLink} to={`/document-control/documents/${d.documentMasterId}`} sx={{ ...rowLink, fontFamily: monospaceFontFamily }}>
        {d.companyDocumentCode}
      </Link>
      <Typography variant="body2">{d.title}</Typography>
    </Box>
  );
  const overdueText = (d: TopOverdueDocumentKpiDto) => (
    <Typography variant="body2" sx={{ color: "error.main", fontWeight: 700 }}>! {t("compliance.overdueCount", { count: d.overdueCount })}</Typography>
  );
  const documentColumns: RegisterColumn<TopOverdueDocumentKpiDto>[] = [
    { key: "document", label: t("compliance.columns.document"), render: documentLink },
    { key: "overdue", label: t("compliance.columns.overdue"), align: "right", render: overdueText }
  ];

  return (
    <LabPage
      title={t("compliance.title")}
      subtitle={t("compliance.subtitle")}
      actions={
        <Stack direction="row" spacing={1}>
          <Button type="button" variant="outlined" onClick={() => void load()} disabled={loading} sx={phoneTarget}>{t("compliance.refresh")}</Button>
          <Button component={RouterLink} to={MATRIX} variant="contained" sx={phoneTarget}>{t("compliance.viewFullMatrix")}</Button>
        </Stack>
      }
    >
      {error && <LoadErrorAlert message={error} onRetry={() => void load()} />}
      {loading && !kpis && <Box sx={{ display: "flex", justifyContent: "center", py: 8 }}><CircularProgress aria-label={t("compliance.loading")} /></Box>}
      {kpis && (
        <>
          <KpiStrip
            columns={{ xs: 1, sm: 2, md: 4 }}
            noMargin
            tiles={[
              {
                id: "rate",
                label: t("compliance.kpis.rate"),
                value: percent(kpis.overallComplianceRatePercentage),
                footer: (
                  <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    {t("compliance.kpis.ofRequired", { completed: kpis.completedAssignments, total: kpis.totalRequiredAssignments })}
                  </Typography>
                )
              },
              {
                id: "qualified",
                label: t("compliance.kpis.qualified"),
                value: kpis.completedAssignments,
                to: `${MATRIX}?status=Qualified`,
                footer: (
                  <Typography component="span" variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    {t("compliance.kpis.peopleAndDocuments", { users: kpis.totalTrackedUsers, docs: kpis.totalEffectiveDocuments })}
                  </Typography>
                )
              },
              {
                id: "overdue",
                label: t("compliance.kpis.overdue"),
                value: kpis.overdueAssignments,
                tone: kpis.overdueAssignments > 0 ? "detected" : undefined,
                to: `${MATRIX}?status=Overdue`,
                footer: (
                  <Typography component="span" variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    {t("compliance.kpis.openInMatrix")}
                  </Typography>
                )
              },
              {
                id: "gaps",
                label: t("compliance.kpis.gaps"),
                value: kpis.supersededGapCount,
                to: `${MATRIX}?status=TrainedOnSupersededOnly`,
                footer: (
                  <Typography component="span" variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    {t("compliance.kpis.earlierOnly")}
                  </Typography>
                )
              }
            ]}
          />

          <Box component="section">
            <SectionTitle>{t("compliance.departments")}</SectionTitle>
            <RegisterTable
              columns={departmentColumns}
              rows={kpis.departmentCompliance}
              getRowId={(d) => d.departmentId}
              label={t("compliance.departments")}
              empty={{ title: t("compliance.departmentsEmpty") }}
              renderPhoneCard={(d) => (
                <Stack spacing={0.25}>
                  {departmentLink(d)}
                  <Typography variant="body2">{t("compliance.departmentLine", { required: d.requiredCount, qualified: d.completedCount, rate: percent(d.complianceRatePercentage) })}</Typography>
                  <Typography variant="body2">{t("compliance.columns.overdue")}: {overdue(d.overdueCount)}</Typography>
                </Stack>
              )}
            />
          </Box>

          <Box component="section">
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
              <SectionTitle>{t("compliance.topOverdue")}</SectionTitle>
              <Link component={RouterLink} to={`${MATRIX}?status=Overdue`} sx={rowLink}>{t("compliance.viewAll")}</Link>
            </Box>
            <RegisterTable
              columns={documentColumns}
              rows={kpis.topOverdueDocuments}
              getRowId={(d) => d.documentMasterId}
              label={t("compliance.topOverdue")}
              empty={{ title: t("compliance.topOverdueEmpty") }}
              renderPhoneCard={(d) => <Stack spacing={0.25}>{documentLink(d)}{overdueText(d)}</Stack>}
            />
          </Box>
        </>
      )}
    </LabPage>
  );
}

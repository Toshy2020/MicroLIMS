import { useEffect, useMemo, useState } from "react";
import { Button, Typography, Box, Tabs, Tab, CircularProgress, Alert, useTheme } from "@mui/material";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { DetailTable } from "../../../components/lab/DetailTable";
import { CompareResult } from "../types/reportingTypes";
import { ReportingService } from "../services/ReportingService";
import { useSearchAnswer } from "../services/useSearchAnswer";
import { useTranslation } from "../../../i18n";

interface CompareDialogProps {
  open: boolean;
  onClose: () => void;
  initialMode?: "products" | "locations";
  testCode: string;
  category: string;
  fromDate: string;
  toDate: string;
}

type CompareQuery = { testCode: string; category: string; fromDate: string; toDate: string };
const compare = (q: CompareQuery, signal: AbortSignal) =>
  ReportingService.getCompare(q.testCode, q.category, q.fromDate, q.toDate, signal);

// Real per-subject comparison for the currently-selected Test Code +
// Category + date range (the same criteria the Control Charts page itself
// uses) - one shared query (ReportingQueryService.GetCompareBySubjectAsync),
// not per-row mock data. "products" vs "locations" only changes the
// leading column's label: SubjectName plays the product/item role for flat
// categories and the location/point role for the three hierarchy
// categories (Water/EM/After Cleaning) - the underlying rows are identical
// either way, since a category only ever has one of those two identities.
export function CompareDialog({ open, onClose, initialMode = "products", testCode, category, fromDate, toDate }: CompareDialogProps) {
  const { t } = useTranslation("reports");
  const theme = useTheme();
  const [mode, setMode] = useState<"products" | "locations">(initialMode);
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode, open]);

  const query = useMemo<CompareQuery | null>(
    () => (open && testCode && category ? { testCode, category, fromDate, toDate } : null),
    [open, testCode, category, fromDate, toDate]
  );
  const { data: result, loading, failed } = useSearchAnswer(query, compare);

  const subjects = result?.subjects ?? [];
  const isNumeric = result?.isNumeric ?? true;

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title={
        <Box component="span" sx={{ display: "block" }}>
          <Typography component="span" sx={{ display: "block", fontSize: 16, fontWeight: 700, color: theme.palette.primary.main }}>
            {t("compare.title")}
          </Typography>
          <Typography component="span" sx={{ display: "block", fontSize: 12, color: "text.secondary" }}>
            {result ? t("compare.subtitleWithTest", { test: result.testDisplayName }) : t("compare.subtitleDefault")}
          </Typography>
        </Box>
      }
      subHeader={
        <Tabs
          value={mode}
          onChange={(_, v) => setMode(v)}
          sx={{ px: 3, minHeight: 36, "& .MuiTab-root": { minHeight: 36, py: 0.5 } }}
        >
          <Tab label={t("compare.tabProducts")} value="products" />
          <Tab label={t("compare.tabLocations")} value="locations" />
        </Tabs>
      }
      actions={<Button onClick={onClose}>{t("compare.close")}</Button>}
    >
      {loading && (
        <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
          <CircularProgress size={28} />
        </Box>
      )}
      {failed && <Alert severity="error">{t("compare.loadError")}</Alert>}
      {!loading && !failed && subjects.length === 0 && (
        <Alert severity="info">{t("compare.empty")}</Alert>
      )}
      {!loading && !failed && subjects.length > 0 && (
        <DetailTable
          label={t("compare.title")}
          rows={subjects}
          getRowId={(row) => row.subjectName}
          columns={[
            { key: "subject", label: mode === "products" ? t("compare.productItem") : t("compare.locationPoint"), rowHeader: true, render: (row) => row.subjectName },
            { key: "evaluated", label: t("compare.testsEvaluated"), numeric: true, render: (row) => row.testsEvaluated },
            {
              key: "mean",
              label: isNumeric ? t("compare.meanResult") : t("compare.percentDetected"),
              numeric: true,
              render: (row) => (
                <Box component="span" sx={{ fontWeight: 700 }}>
                  {isNumeric ? (row.meanValue ?? "—") : (row.percentDetected != null ? `${row.percentDetected}%` : "—")}
                </Box>
              )
            },
            {
              key: "alertAction",
              label: t("compare.alertAction"),
              numeric: true,
              render: (row) => (
                <Box component="span" sx={{ color: row.alertActionCount > 0 ? theme.custom.status.action.text : "inherit" }}>
                  {row.alertActionCount}
                </Box>
              )
            },
            {
              key: "oos",
              label: t("compare.oosCount"),
              numeric: true,
              render: (row) => (
                <Box component="span" sx={{ color: row.oosCount > 0 ? theme.custom.status.detected.text : "inherit", fontWeight: row.oosCount > 0 ? 700 : 400 }}>
                  {row.oosCount}
                </Box>
              )
            },
            {
              key: "compliance",
              label: isNumeric ? t("compare.percentWithinSpec") : t("compare.percentNotDetected"),
              numeric: true,
              render: (row) => (
                <Box component="span" sx={{ fontWeight: 700, color: row.compliancePercent >= 95 ? theme.custom.status.notDetected.text : theme.custom.status.action.text }}>
                  {row.compliancePercent}%
                </Box>
              )
            }
          ]}
        />
      )}
    </FloatingDialog>
  );
}

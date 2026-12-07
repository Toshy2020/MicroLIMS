import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  useTheme
} from "@mui/material";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import { CsvExportButton } from "../../components/lab/CsvExportButton";
import { TrendTable, type TrendColumn } from "../../components/lab/TrendTable";
import { useTranslation } from "../../i18n";
import {
  emAnalyticsService,
  type EmTrendBucket,
  type EmTrendGroup,
  type EmTrendPeriod,
  type EmTrendQuery
} from "../../services/emAnalyticsService";
import { getErrorMessage } from "../../utils/errorMessage";
import { EM_TEST_TYPES } from "../laboratoryConfiguration/environmentalMonitoring/emConfigTypes";

function defaultRange() {
  const now = new Date();
  const start = new Date(now);
  start.setDate(start.getDate() - 89);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { from: fmt(start), to: fmt(now) };
}

export function TrendsPage() {
  const { t } = useTranslation("emAnalytics");
  const theme = useTheme();
  const initial = useMemo(() => defaultRange(), []);

  const [groupBy, setGroupBy] = useState<EmTrendGroup>("Room");
  const [period, setPeriod] = useState<EmTrendPeriod>("Month");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [testType, setTestType] = useState<string>("");

  const [rows, setRows] = useState<EmTrendBucket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const query = useCallback(
    (): EmTrendQuery => ({
      groupBy,
      period,
      from,
      to,
      ...(testType ? { testType } : {})
    }),
    [groupBy, period, from, to, testType]
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    emAnalyticsService
      .getTrends(query(), controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setRows(res);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setRows([]);
        setError(getErrorMessage(e, t("trends.loadError")));
        setLoading(false);
      });
    return () => controller.abort();
  }, [query, attempt, t]);

  const chartData = useMemo(
    () =>
      rows.map((r) => ({
        label: r.season ? `${r.group} (${r.season} ${r.periodStart})` : `${r.group} (${r.periodStart})`,
        sampleCount: r.sampleCount,
        alertCount: r.alertCount,
        actionCount: r.actionCount,
        growthCount: r.growthCount
      })),
    [rows]
  );

  const columns: TrendColumn<EmTrendBucket>[] = [
    { key: "group", label: t("trends.columns.group"), render: (r) => r.group },
    {
      key: "periodStart",
      label: t("trends.columns.period"),
      render: (r) => (r.season ? `${r.season} (${r.periodStart})` : r.periodStart)
    },
    { key: "sampleCount", label: t("trends.columns.samples"), numeric: true, render: (r) => r.sampleCount },
    { key: "alertCount", label: t("trends.columns.alerts"), numeric: true, render: (r) => r.alertCount },
    { key: "actionCount", label: t("trends.columns.actions"), numeric: true, render: (r) => r.actionCount },
    { key: "growthCount", label: t("trends.columns.growth"), numeric: true, render: (r) => r.growthCount },
    {
      key: "recoveryRatePercent",
      label: t("trends.columns.recoveryRate"),
      numeric: true,
      render: (r) =>
        r.recoveryRatePercent == null
          ? t("trends.noData")
          : `${Number(r.recoveryRatePercent).toFixed(1)}%`
    }
  ];

  return (
    <Stack spacing={2}>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={1.5}
        useFlexGap
        sx={{ alignItems: { md: "center" }, flexWrap: "wrap", justifyContent: "space-between" }}
      >
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} useFlexGap sx={{ flexWrap: "wrap" }}>
          <FormControl size="small" sx={{ minWidth: 160 }}>
            <InputLabel id="em-trends-group-by">{t("trends.filters.groupBy")}</InputLabel>
            <Select
              labelId="em-trends-group-by"
              label={t("trends.filters.groupBy")}
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as EmTrendGroup)}
            >
              <MenuItem value="Room">{t("trends.groupBy.Room")}</MenuItem>
              <MenuItem value="Grade">{t("trends.groupBy.Grade")}</MenuItem>
              <MenuItem value="TestType">{t("trends.groupBy.TestType")}</MenuItem>
            </Select>
          </FormControl>

          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel id="em-trends-period">{t("trends.filters.period")}</InputLabel>
            <Select
              labelId="em-trends-period"
              label={t("trends.filters.period")}
              value={period}
              onChange={(e) => setPeriod(e.target.value as EmTrendPeriod)}
            >
              <MenuItem value="Month">{t("trends.periods.Month")}</MenuItem>
              <MenuItem value="Quarter">{t("trends.periods.Quarter")}</MenuItem>
              <MenuItem value="Season">{t("trends.periods.Season")}</MenuItem>
            </Select>
          </FormControl>

          <FormControl size="small" sx={{ minWidth: 180 }}>
            <InputLabel id="em-trends-test-type">{t("trends.filters.testType")}</InputLabel>
            <Select
              labelId="em-trends-test-type"
              label={t("trends.filters.testType")}
              value={testType}
              onChange={(e) => setTestType(e.target.value)}
            >
              <MenuItem value="">{t("trends.filters.allTestTypes")}</MenuItem>
              {EM_TEST_TYPES.map((tt) => (
                <MenuItem key={tt.value} value={tt.value}>
                  {t(`testTypes.${tt.value}`, { defaultValue: tt.label })}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <TextField
            size="small"
            type="date"
            label={t("filters.from")}
            slotProps={{ inputLabel: { shrink: true } }}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <TextField
            size="small"
            type="date"
            label={t("filters.to")}
            slotProps={{ inputLabel: { shrink: true } }}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Stack>

        <CsvExportButton
          loading={loading}
          exportCsv={() => emAnalyticsService.exportTrends(query())}
        />
      </Stack>

      {error ? (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => setAttempt((n) => n + 1)}>
              {t("common.retry")}
            </Button>
          }
        >
          {error}
        </Alert>
      ) : (
        <>
          {chartData.length > 0 && (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Box sx={{ width: "100%", height: 300 }}>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={chartData}>
                    <CartesianGrid stroke={theme.palette.divider} />
                    <XAxis dataKey="label" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Legend />
                    <Bar
                      dataKey="sampleCount"
                      name={t("trends.columns.samples")}
                      fill={theme.custom.chartPalette[0]}
                    />
                    <Bar
                      dataKey="alertCount"
                      name={t("trends.columns.alerts")}
                      fill={theme.custom.status.inconclusive.text}
                    />
                    <Bar
                      dataKey="actionCount"
                      name={t("trends.columns.actions")}
                      fill={theme.custom.status.detected.text}
                    />
                    <Bar
                      dataKey="growthCount"
                      name={t("trends.columns.growth")}
                      fill={theme.custom.status.info.text}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </Box>
            </Paper>
          )}

          <TrendTable
            label={t("trends.tableAria")}
            columns={columns}
            rows={rows}
            getRowId={(r) => `${r.groupKey}:${r.periodStart}:${r.seasonId ?? "none"}`}
            loading={loading}
            emptyTitle={t("trends.empty")}
          />
        </>
      )}
    </Stack>
  );
}

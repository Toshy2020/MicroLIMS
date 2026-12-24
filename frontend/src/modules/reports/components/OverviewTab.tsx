import { useEffect, useState } from "react";
import { Grid, Paper, Typography, Box, Stack, Button, Table, TableHead, TableRow, TableCell, TableBody, Chip, useTheme, TableContainer } from "@mui/material";
import { KpiStrip, type SummaryTile } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import SearchIcon from "@mui/icons-material/Search";
import ShowChartIcon from "@mui/icons-material/ShowChart";
import AssessmentIcon from "@mui/icons-material/Assessment";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlined";
import HourglassEmptyIcon from "@mui/icons-material/HourglassEmpty";
import VerifiedUserIcon from "@mui/icons-material/VerifiedUser";
import { ResponsiveContainer, PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, Tooltip as RechartsTooltip, LabelList } from "recharts";
import { OverviewDashboardData, OverviewKpiCardData } from "../types/reportingTypes";
import { OverviewService } from "../services/OverviewService";
import { brandColors } from "../../../theme";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../i18n";
import { Ltr } from "../../../components/Ltr";
import { formatCount } from "../../../utils/formatCount";
import { getErrorMessage } from "../../../utils/errorMessage";
import { useFocusPageHeading } from "../../../hooks/useFocusHeading";

// "Results by Test" y-axis ticks.
//
// The axis was 80px wide, so Recharts word-wrapped names like "Total Aerobic
// Microbial Count" onto three lines. The card is a fixed 340px and the server
// caps the chart at ten tests, which leaves roughly 25px per band - a
// three-line 11px label is ~39px tall, so neighbouring labels collided.
//
// One line per tick, truncated to what the axis can actually show, with the
// full name still available on hover (SVG <title> here, and the chart tooltip
// on the bar itself).
const TEST_AXIS_WIDTH = 156;
const TEST_TICK_FONT_SIZE = 12;
// Roughly half the font size per character for this weight - close enough to
// pick a cut point, and the <title> covers whatever gets cut.
const TEST_TICK_MAX_CHARS = Math.floor((TEST_AXIS_WIDTH - 10) / (TEST_TICK_FONT_SIZE * 0.52));

function truncateTestName(name: string) {
  if (name.length <= TEST_TICK_MAX_CHARS) return name;
  return `${name.slice(0, TEST_TICK_MAX_CHARS - 1).trimEnd()}\u2026`;
}

interface TestNameTickProps {
  x?: number | string;
  y?: number | string;
  payload?: { value?: string | number };
  fill?: string;
}

function TestNameTick({ x, y, payload, fill }: TestNameTickProps) {
  const fullName = String(payload?.value ?? "");
  return (
    <g transform={`translate(${x},${y})`}>
      <title>{fullName}</title>
      <text x={0} y={0} dy={4} textAnchor="end" fontSize={TEST_TICK_FONT_SIZE} fill={fill}>
        {truncateTestName(fullName)}
      </text>
    </g>
  );
}

interface OverviewTabProps {
  fromDate?: string;
  toDate?: string;
  onNavigateTab: (tabIndex: number) => void;
  canViewKpi?: boolean;
}

type KpiSlot = "totalTests" | "approvedResults" | "pendingReview" | "pendingApproval" | "outOfSpec" | "alertActionLevel";

const KPI_SLOTS: KpiSlot[] = [
  "totalTests",
  "approvedResults",
  "pendingReview",
  "pendingApproval",
  "outOfSpec",
  "alertActionLevel"
];

const LOADING_TILES: SummaryTile[] = KPI_SLOTS.map((slot) => ({
  id: slot,
  label: "",
  value: null
}));

function buildOverviewTile(
  data: OverviewKpiCardData,
  slot: KpiSlot,
  t: (key: string) => string
): SummaryTile {
  const isError = data.variant === "error";
  const isWarning = data.variant === "warning";

  return {
    id: slot,
    label: t(`overview.kpi.${slot}`),
    value: data.value,
    tone: isError ? "detected" : isWarning ? "inconclusive" : undefined,
    alarm: isError || isWarning,
    tooltip: data.tooltip ? (slot === "outOfSpec" ? t("overview.kpi.outOfSpecTooltip") : data.tooltip) : undefined,
    delta: (
      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
        {data.caption ? (
          <Trans
            i18nKey={`overview.kpi.caption.${data.caption.key}`}
            ns="reports"
            values={{ approved: formatCount(data.caption.approved ?? 0), total: formatCount(data.caption.total ?? 0) }}
            components={{ ltr: <Ltr>{null}</Ltr> }}
          />
        ) : (
          data.comparisonLabel
        )}
      </Typography>
    )
  };
}

export function OverviewTab({ fromDate, toDate, onNavigateTab, canViewKpi = false }: OverviewTabProps) {
  const { t } = useTranslation("reports");
  const theme = useTheme();
  const chartPalette = theme.custom.chartPalette;
  const rangeKey = `${fromDate ?? ""}|${toDate ?? ""}`;
  const [result, setResult] = useState<{ key: string; data: OverviewDashboardData } | null>(null);
  const [errorState, setErrorState] = useState<{ key: string; err: unknown } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const data = result !== null && result.key === rangeKey ? result.data : null;
  const hasError = errorState !== null && errorState.key === rangeKey;
  const isLoading = !hasError && data === null;

  const readyKey = isLoading ? "loading" : hasError ? `error:${rangeKey}:${reloadKey}` : `ready:${rangeKey}:${reloadKey}`;
  const requestFocusHeading = useFocusPageHeading(readyKey);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    OverviewService.getOverviewData(fromDate, toDate, chartPalette, controller.signal)
      .then((nextData) => {
        if (!active || controller.signal.aborted) return;
        setResult({ key: rangeKey, data: nextData });
        setErrorState(null);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setResult(null);
        setErrorState({ key: rangeKey, err });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [fromDate, toDate, chartPalette, reloadKey, rangeKey]);

  const handleRetry = () => {
    requestFocusHeading();
    setResult(null);
    setErrorState(null);
    setReloadKey((k) => k + 1);
  };

  if (isLoading) {
    return (
      <Box sx={{ pb: 3 }}>
        <KpiStrip loading columns={{ xs: 1, sm: 2, md: 6 }} tiles={LOADING_TILES} />
      </Box>
    );
  }

  if (hasError) {
    return (
      <Box sx={{ pb: 3 }}>
        <LoadErrorAlert message={getErrorMessage(errorState.err, t("overview.loadError"))} onRetry={handleRetry} />
      </Box>
    );
  }

  if (!data) return null;

  const hasOutOfSpec = data.qualitySignals.outOfSpecCount > 0;

  return (
    <Box sx={{ pb: 3 }}>
      {/* Live Data Header */}
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 2, flexWrap: "wrap", gap: 1 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <VerifiedUserIcon sx={{ color: theme.custom.status.notDetected.text, fontSize: 18 }} />
          <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: "text.secondary" }}>
            {t("overview.operationalMetrics")}
          </Typography>
        </Box>
        <Chip
          size="small"
          label={t("overview.liveDatabaseData")}
          sx={{ bgcolor: theme.custom.status.notDetected.bg, color: theme.custom.status.notDetected.text, fontSize: 12, fontWeight: 700 }}
        />
      </Box>

      {/* Top 6 KPI Cards */}
      <KpiStrip
        columns={{ xs: 1, sm: 2, md: 6 }}
        tiles={KPI_SLOTS.map((slot) => buildOverviewTile(data[slot], slot, t))}
      />

      {/* Middle Row: 3 Visualizations */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        {/* Results by Category */}
        <Grid
          size={{
            xs: 12,
            md: 4
          }}>
          <Paper sx={{ p: 2.5, height: 340, display: "flex", flexDirection: "column" }}>
            <Typography sx={{ fontSize: 14, fontWeight: 700, color: theme.palette.primary.main, mb: 1 }}>
              {t("overview.resultsByCategory")}
            </Typography>
            {data.categoryDistribution.length === 0 ? (
              <Box sx={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Typography sx={{ fontSize: 13, color: "text.disabled" }}>{t("overview.noMatchingRecords")}</Typography>
              </Box>
            ) : (
              <Box sx={{ display: "flex", alignItems: "center", flex: 1 }}>
                <Box sx={{ width: "50%", height: 220, position: "relative" }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={data.categoryDistribution}
                        dataKey="count"
                        nameKey="label"
                        innerRadius={55}
                        outerRadius={80}
                        paddingAngle={2}
                      >
                        {data.categoryDistribution.map((entry, idx) => (
                          <Cell key={idx} fill={entry.color} />
                        ))}
                      </Pie>
                      <RechartsTooltip />
                    </PieChart>
                  </ResponsiveContainer>
                  <Box
                    sx={{
                      position: "absolute",
                      top: "50%",
                      left: "50%",
                      transform: "translate(-50%, -50%)",
                      textAlign: "center"
                    }}
                  >
                    <Typography sx={{ fontSize: 18, fontWeight: 800, color: "text.primary", lineHeight: 1 }}>
                      {data.totalTests.value}
                    </Typography>
                    <Typography sx={{ fontSize: 12, color: "text.secondary", fontWeight: 600 }}>
                      {t("overview.totalUpper")}
                    </Typography>
                  </Box>
                </Box>
                <Box sx={{ width: "50%", pl: 1 }}>
                  <Stack spacing={0.75}>
                    {data.categoryDistribution.map((cat) => (
                      <Box key={cat.category} sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                          <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: cat.color }} />
                          <Typography sx={{ fontSize: 12, color: "text.secondary" }} noWrap>
                            {cat.label}
                          </Typography>
                        </Box>
                        <Typography sx={{ fontSize: 12, fontWeight: 700 }}>
                          {cat.percentage}%
                        </Typography>
                      </Box>
                    ))}
                  </Stack>
                </Box>
              </Box>
            )}
          </Paper>
        </Grid>

        {/* Results by Test */}
        <Grid
          size={{
            xs: 12,
            md: 4
          }}>
          <Paper sx={{ p: 2.5, height: 340, display: "flex", flexDirection: "column" }}>
            <Typography sx={{ fontSize: 14, fontWeight: 700, color: theme.palette.primary.main, mb: 1 }}>
              {t("overview.resultsByTest")}
            </Typography>
            <Box sx={{ flex: 1, minHeight: 0 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.testDistribution}
                  layout="vertical"
                  margin={{ top: 4, right: 40, left: 0, bottom: 4 }}
                >
                  {/* No gridlines: the value axis is hidden and every bar is
                      directly labelled, so a grid would only add noise (and the
                      dashed rule it replaced reads as a threshold it never was). */}
                  <XAxis type="number" hide />
                  <YAxis
                    type="category"
                    dataKey="testName"
                    width={TEST_AXIS_WIDTH}
                    interval={0}
                    tickLine={false}
                    axisLine={false}
                    tick={<TestNameTick fill={theme.palette.text.secondary} />}
                  />
                  <RechartsTooltip
                    cursor={{ fill: theme.palette.action.hover }}
                    formatter={(val: unknown) => [t("overview.tooltipTests", { value: val }), t("overview.tooltipVolume")]}
                  />
                  <Bar dataKey="count" fill={theme.palette.primary.main} radius={[0, 4, 4, 0]} barSize={14}>
                    <LabelList
                      dataKey="count"
                      position="right"
                      offset={8}
                      style={{ fontSize: 12, fontWeight: 700, fill: theme.palette.text.secondary }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Paper>
        </Grid>

        {/* Results by Location / Point */}
        <Grid
          size={{
            xs: 12,
            md: 4
          }}>
          <Paper sx={{ p: 2.5, height: 340, display: "flex", flexDirection: "column" }}>
            <Typography sx={{ fontSize: 14, fontWeight: 700, color: theme.palette.primary.main, mb: 1 }}>
              {t("overview.resultsByLocation")}
            </Typography>
            <Box sx={{ display: "flex", alignItems: "center", flex: 1 }}>
              <Box sx={{ width: "50%", height: 220, position: "relative" }}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.locationDistribution}
                      dataKey="count"
                      nameKey="location"
                      innerRadius={55}
                      outerRadius={80}
                      paddingAngle={2}
                    >
                      {data.locationDistribution.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} />
                      ))}
                    </Pie>
                    <RechartsTooltip formatter={(val: unknown, name: unknown) => [t("overview.tooltipTests", { value: val }), String(name)]} />
                  </PieChart>
                </ResponsiveContainer>
                <Box sx={{
                  position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)",
                  textAlign: "center", pointerEvents: "none"
                }}>
                  <Typography sx={{ fontSize: 16, fontWeight: 800, color: theme.palette.primary.main, lineHeight: 1 }}>
                    {formatCount(data.locationDistribution.reduce((acc, x) => acc + x.count, 0))}
                  </Typography>
                  <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("overview.total")}</Typography>
                </Box>
              </Box>

              <Box sx={{ width: "50%", pl: 1 }}>
                <Stack spacing={1}>
                  {data.locationDistribution.map((item, idx) => (
                    <Box key={idx} sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12 }}>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, minWidth: 0 }}>
                        <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: item.color, flexShrink: 0 }} />
                        <Typography sx={{ fontSize: 12, color: "text.secondary" }} noWrap>{item.location}</Typography>
                      </Box>
                      <Typography sx={{ fontSize: 12, fontWeight: 600 }}>
                        {item.percentage}% ({item.count})
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              </Box>
            </Box>
          </Paper>
        </Grid>
      </Grid>

      {/* Bottom Row: Recent Results, Quality Signals, Quick Actions */}
      <Grid container spacing={2}>
        {/* Recent Results */}
        <Grid
          size={{
            xs: 12,
            md: 6
          }}>
          <Paper sx={{ p: 2.5, height: "100%" }}>
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1.5 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 700, color: theme.palette.primary.main }}>
                {t("overview.recentResults")}
              </Typography>
              <Button size="small" onClick={() => onNavigateTab(1)}>{t("overview.viewInSearch")}</Button>
            </Box>
            <TableContainer>
              <Table size="small" sx={{ "& th": { fontWeight: 700, fontSize: 12 }, "& td": { fontSize: 12 } }}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t("overview.subjectRef")}</TableCell>
                    <TableCell>{t("overview.test")}</TableCell>
                    <TableCell>{t("overview.dateEntered")}</TableCell>
                    <TableCell>{t("overview.enteredBy")}</TableCell>
                    <TableCell>{t("overview.status")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.recentResults.map((r) => (
                    <TableRow key={r.id} hover sx={{ cursor: "pointer" }} onClick={() => onNavigateTab(1)}>
                      <TableCell sx={{ fontWeight: 600, color: theme.palette.primary.main }}>
                        {r.subjectName}
                        <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontSize: 12 }}>
                          {r.referenceNumber}
                        </Typography>
                      </TableCell>
                      <TableCell>{r.testDisplayName}</TableCell>
                      <TableCell sx={{ color: "text.secondary" }}>{r.dateEntered}</TableCell>
                      <TableCell>{r.enteredBy}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={r.approvalStatus}
                          color={
                            r.approvalStatus === "Approved"
                              ? "success"
                              : r.approvalStatus === "Rejected"
                              ? "error"
                              : "warning"
                          }
                          sx={{ fontSize: 12, height: 20, fontWeight: 700 }}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        </Grid>

        {/* Quality Signals */}
        <Grid
          size={{
            xs: 12,
            md: 3
          }}>
          <Paper sx={{ p: 2.5, height: "100%" }}>
            <Typography sx={{ fontSize: 14, fontWeight: 700, color: theme.palette.primary.main, mb: 1.5 }}>
              {t("overview.qualitySignals")}
            </Typography>
            <Stack spacing={1.5}>
              <Box
                sx={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  p: 1,
                  bgcolor: hasOutOfSpec ? theme.custom.status.detected.bg : "action.hover",
                  borderRadius: 1
                }}
              >
                <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                  <ErrorOutlineIcon sx={{ color: hasOutOfSpec ? brandColors.err : theme.palette.text.secondary, fontSize: 18 }} />
                  <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: hasOutOfSpec ? theme.custom.status.detected.text : "text.secondary" }}>
                    {t("overview.outOfSpec")}
                  </Typography>
                </Box>
                <Typography sx={{ fontSize: 16, fontWeight: 800, color: hasOutOfSpec ? brandColors.err : "text.secondary" }}>
                  {data.qualitySignals.outOfSpecCount}
                </Typography>
              </Box>

              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", p: 1, bgcolor: theme.custom.status.inconclusive.bg, borderRadius: 1 }}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                  <WarningAmberIcon sx={{ color: brandColors.badgePM, fontSize: 18 }} />
                  <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: theme.custom.status.inconclusive.text }}>{t("overview.alertActionLevel")}</Typography>
                </Box>
                <Typography sx={{ fontSize: 16, fontWeight: 800, color: brandColors.badgePM }}>
                  {data.qualitySignals.alertActionCount}
                </Typography>
              </Box>

              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", p: 1, bgcolor: theme.custom.status.purple.bg, borderRadius: 1 }}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                  <HourglassEmptyIcon sx={{ color: theme.palette.primary.main, fontSize: 18 }} />
                  <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: theme.custom.status.purple.text }}>{t("overview.pendingReview")}</Typography>
                </Box>
                <Typography sx={{ fontSize: 16, fontWeight: 800, color: theme.palette.primary.main }}>
                  {data.qualitySignals.pendingReviewCount}
                </Typography>
              </Box>

              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", p: 1, bgcolor: theme.custom.status.notDetected.bg, borderRadius: 1 }}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                  <VerifiedUserIcon sx={{ color: brandColors.ok, fontSize: 18 }} />
                  <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: theme.custom.status.notDetected.text }}>{t("overview.pendingApproval")}</Typography>
                </Box>
                <Typography sx={{ fontSize: 16, fontWeight: 800, color: brandColors.ok }}>
                  {data.qualitySignals.pendingApprovalCount}
                </Typography>
              </Box>
            </Stack>
          </Paper>
        </Grid>

        {/* Quick Actions */}
        <Grid
          size={{
            xs: 12,
            md: 3
          }}>
          <Paper sx={{ p: 2.5, height: "100%" }}>
            <Typography sx={{ fontSize: 14, fontWeight: 700, color: theme.palette.primary.main, mb: 1.5 }}>
              {t("overview.quickActions")}
            </Typography>
            <Stack spacing={1.25}>
              <Button
                variant="outlined"
                fullWidth
                startIcon={<SearchIcon />}
                onClick={() => onNavigateTab(1)}
                sx={{ justifyContent: "flex-start", py: 1 }}
              >
                {t("overview.searchRecords")}
              </Button>
              <Button
                variant="outlined"
                fullWidth
                startIcon={<ShowChartIcon />}
                onClick={() => onNavigateTab(4)}
                sx={{ justifyContent: "flex-start", py: 1 }}
              >
                {t("overview.trendingControlCharts")}
              </Button>
              {canViewKpi && (
              <Button
                variant="outlined"
                fullWidth
                startIcon={<AssessmentIcon />}
                onClick={() => onNavigateTab(5)}
                sx={{ justifyContent: "flex-start", py: 1 }}
              >
                {t("overview.kpiPerformance")}
              </Button>
              )}
            </Stack>
          </Paper>
        </Grid>
      </Grid>

      <Typography variant="caption" sx={{ display: "block", color: "text.secondary", mt: 2 }}>
        {t("overview.sourceFootnote")}
      </Typography>
    </Box>
  );
}

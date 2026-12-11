import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { MyReportsPage } from "../modules/reports/builder/MyReportsPage";
import { ReportBuilderPage } from "../modules/reports/builder/ReportBuilderPage";
import { Tabs, Tab, Box } from "@mui/material";
import { useTranslation } from "../i18n";
import { PageHeader } from "../components/PageHeader";
import { useHasPermission } from "../contexts/AuthContext";
import { usePersistedTab } from "../hooks/usePersistedTab";
import { PERMISSIONS } from "../routes/routes";
import { QuickPeriodSelector } from "../modules/reports/components/QuickPeriodSelector";
import { OverviewTab } from "../modules/reports/components/OverviewTab";
import { RecordSearchTab } from "../modules/reports/RecordSearchTab";
import { MediaGptReportTab } from "../modules/reports/MediaGptReportTab";
import { ReferenceStrainReportTab } from "../modules/reports/ReferenceStrainReportTab";
import { ControlChartTab, presetControlChart } from "../modules/reports/components/controlChart/ControlChartTab";
import { KpiPerformanceTab } from "../modules/kpi/components/KpiPerformanceTab";
import { QuickPeriod, computeQuickPeriodRange, toDateInputValue } from "../modules/reports/utils/dateRange";
import { SampleCategory } from "../modules/reports/types/reportingTypes";

const TAB_KEYS = ["overview", "search", "media-gpt", "reference-strains", "control-charts", "performance"] as const;

// KPI and Builder own their filters.
const PERFORMANCE_TAB = 5;
const CONTROL_CHARTS_TAB = 4;

export function ReportsPage() {
  // Without Kpi.View the KPI tab is dropped from both lists, so a link to
  // ?tab=performance falls back to Overview. The server enforces the permission too.
  const canViewKpi = useHasPermission(PERMISSIONS.KPI_VIEW);
  const canBuild = useHasPermission(PERMISSIONS.REPORTS_BUILD);
  const { t } = useTranslation("reports");
  const tabKeys = useMemo<readonly string[]>(
    () => {
      const keys = canViewKpi ? TAB_KEYS : TAB_KEYS.slice(0, PERFORMANCE_TAB);
      return canBuild ? [...keys, "builder", "my-reports"] : keys;
    },
    [canBuild, canViewKpi]
  );

  // The address wins, then the tab used last time. Trending was merged into
  // Control Charts; old links still land there.
  const [tabKey, setTabKey] = usePersistedTab<string>("reports", tabKeys, "tab", { trending: "control-charts" });
  const tab = Math.max(0, tabKeys.indexOf(tabKey));
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    // Make the remembered Builder selection explicit before it receives edits.
    if (tabKey === "builder" && params.get("tab")?.toLowerCase() !== "builder") {
      const next = new URLSearchParams(params);
      next.set("tab", "builder");
      setParams(next, { replace: true });
    }
  }, [params, setParams, tabKey]);

  const handleTabChange = (newTab: number) => {
    const safeTab = Math.max(0, Math.min(newTab, tabKeys.length - 1));
    setTabKey(tabKeys[safeTab]);
  };

  const [period, setPeriod] = useState<QuickPeriod>("30d");
  const [customFrom, setCustomFrom] = useState(toDateInputValue(new Date(Date.now() - 30 * 86400000)));
  const [customTo, setCustomTo] = useState(toDateInputValue(new Date()));

  const range = useMemo(() => {
    if (period === "custom") {
      return { fromDate: customFrom ? `${customFrom}T00:00:00.000Z` : undefined, toDate: customTo ? `${customTo}T23:59:59.999Z` : undefined };
    }
    return computeQuickPeriodRange(period);
  }, [period, customFrom, customTo]);

  const handleAnalyzeTrend = (testCode: string, subjectName: string, category: SampleCategory) => {
    presetControlChart({ category, testCode, subjectName });
    handleTabChange(CONTROL_CHARTS_TAB);
  };

  return (
    <>
      <PageHeader title={t("page.title")} subtitle={t("page.subtitle")} />

      {tabKey !== "performance" && tabKey !== "builder" && tabKey !== "my-reports" && (
        <QuickPeriodSelector
          period={period}
          customFrom={customFrom}
          customTo={customTo}
          onPeriodChange={setPeriod}
          onCustomChange={(from, to) => { setCustomFrom(from); setCustomTo(to); }}
        />
      )}

      <Box sx={{ borderBottom: 1, borderColor: "divider", mb: 2 }}>
        <Tabs
          value={tab}
          onChange={(_, v) => handleTabChange(v)}
          variant="scrollable"
          scrollButtons="auto"
          aria-label={t("page.tabsLabel")}
          sx={{ "& .Mui-selected": { fontWeight: 700 } }}
        >
          {tabKeys.map((key, idx) => (
            <Tab
              key={key}
              label={t(`page.tabs.${key}`)}
              id={`reports-tab-${idx}`}
              aria-controls={`reports-tabpanel-${idx}`}
            />
          ))}
        </Tabs>
      </Box>

      <Box
        role="tabpanel"
        id={`reports-tabpanel-${tab}`}
        aria-labelledby={`reports-tab-${tab}`}
      >
        {tab === 0 && (
          <OverviewTab
            fromDate={range.fromDate}
            toDate={range.toDate}
            onNavigateTab={handleTabChange}
            canViewKpi={canViewKpi}
          />
        )}

        {tab === 1 && (
          <RecordSearchTab
            fromDate={range.fromDate}
            toDate={range.toDate}
            onAnalyzeTrend={handleAnalyzeTrend}
            onNavigateTab={handleTabChange}
          />
        )}

        {tab === 2 && (
          <MediaGptReportTab
            fromDate={range.fromDate}
            toDate={range.toDate}
          />
        )}

        {tab === 3 && (
          <ReferenceStrainReportTab />
        )}

        {tab === CONTROL_CHARTS_TAB && (
          <ControlChartTab />
        )}

        {tabKey === "performance" && canViewKpi && (
          <KpiPerformanceTab />
        )}

        {tabKey === "builder" && <ReportBuilderPage />}
        {tabKey === "my-reports" && <MyReportsPage />}
      </Box>
    </>
  );
}

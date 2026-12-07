import { useEffect, useState } from "react";
import { Alert, Button, Stack, Tab, Tabs } from "@mui/material";
import { useSearchParams } from "react-router-dom";
import { LabPage } from "../../components/lab/LabPage";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { emAnalyticsService, type EmGradeMappingStatus } from "../../services/emAnalyticsService";
import { FloorPlanPage } from "./FloorPlanPage";
import { FloraPage } from "./FloraPage";
import { GradesTab } from "./GradeMappingDialog";
import { RulesPage } from "./RulesPage";
import { TrendsPage } from "./TrendsPage";

type EmTab = "floor-plans" | "trends" | "flora" | "rules" | "grades";

export function EmAnalyticsPage() {
  const { t } = useTranslation("emAnalytics");
  const { permissions } = useAuth();
  const canConfigure = permissions.includes(PERMISSIONS.EM_ANALYTICS_CONFIGURE);
  const [searchParams, setSearchParams] = useSearchParams();

  const requestedTab = searchParams.get("tab") as EmTab | null;
  const availableTabs: EmTab[] = canConfigure
    ? ["floor-plans", "trends", "flora", "rules", "grades"]
    : ["floor-plans", "trends", "flora"];
  const activeTab: EmTab =
    requestedTab && availableTabs.includes(requestedTab) ? requestedTab : "floor-plans";

  const [mappingStatus, setMappingStatus] = useState<EmGradeMappingStatus | null>(null);
  const [mappingOpenRequest, setMappingOpenRequest] = useState(0);
  const [mappingTick, setMappingTick] = useState(0);

  useEffect(() => {
    if (!canConfigure) {
      setMappingStatus(null);
      return;
    }
    const controller = new AbortController();
    emAnalyticsService
      .getGradeMapping(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setMappingStatus(res);
      })
      .catch(() => {
        // Individual tabs surface errors if needed.
      });
    return () => controller.abort();
  }, [canConfigure, mappingTick]);

  const handleTabChange = (_event: React.SyntheticEvent, next: EmTab) => {
    if (next !== "grades") setMappingOpenRequest(0);
    setSearchParams(next === "floor-plans" ? {} : { tab: next });
  };

  const jumpToMapping = () => {
    setMappingOpenRequest((n) => n + 1);
    setSearchParams({ tab: "grades" });
  };

  return (
    <LabPage title={t("hub.title")} subtitle={t("hub.subtitle")}>
      {canConfigure && mappingStatus && !mappingStatus.isComplete && (
        <Alert
          severity="warning"
          action={
            <Button color="inherit" size="small" onClick={jumpToMapping}>
              {t("hub.openGradeMapping")}
            </Button>
          }
        >
          {t("hub.incompleteMappingBanner", { count: mappingStatus.unmappedTexts.length })}
        </Alert>
      )}

      <Stack spacing={2}>
        <Tabs
          value={activeTab}
          onChange={handleTabChange}
          variant="scrollable"
          scrollButtons="auto"
          aria-label={t("hub.tabsAria")}
        >
          <Tab value="floor-plans" label={t("tabs.floorPlans")} />
          <Tab value="trends" label={t("tabs.trends")} />
          <Tab value="flora" label={t("tabs.flora")} />
          {canConfigure && <Tab value="rules" label={t("tabs.rulesAndSeasons")} />}
          {canConfigure && <Tab value="grades" label={t("tabs.grades")} />}
        </Tabs>

        {activeTab === "floor-plans" && <FloorPlanPage />}
        {activeTab === "trends" && <TrendsPage />}
        {activeTab === "flora" && <FloraPage />}
        {activeTab === "rules" && canConfigure && <RulesPage />}
        {activeTab === "grades" && canConfigure && (
          <GradesTab
            openMappingRequest={mappingOpenRequest}
            onMappingUpdated={() => setMappingTick((n) => n + 1)}
          />
        )}
      </Stack>
    </LabPage>
  );
}

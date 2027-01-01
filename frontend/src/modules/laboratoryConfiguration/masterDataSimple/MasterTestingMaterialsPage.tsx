import { Button, Stack, Tab, Tabs, Typography } from "@mui/material";
import { Link as RouterLink, useSearchParams } from "react-router-dom";
import { PageHeader } from "../../../components/PageHeader";
import { useTranslation } from "../../../i18n";
import { MaterialMasterPage } from "./MaterialMasterPage";
import { MediaConfigurationPage } from "../media/MediaConfigurationPage";
import { WorkingStandardCatalogSection } from "./WorkingStandardCatalogSection";
import type { MaterialMasterCategory } from "./services/MaterialMasterService";

export const MASTER_TESTING_MATERIALS_TABS = ["reagents", "standards", "media", "organisms", "other"] as const;
export type MasterTestingMaterialsTab = (typeof MASTER_TESTING_MATERIALS_TABS)[number];

const TAB_LABELS: Record<MasterTestingMaterialsTab, string> = {
  reagents: "Reagents & Indicators",
  standards: "Reference & Primary Standards",
  media: "Culture Media",
  organisms: "Reference Organisms",
  other: "Other Materials"
};

// Declared once so each tab keeps a stable array (the master page memoizes on it).
const REAGENT_CATEGORIES: MaterialMasterCategory[] = ["Reagent", "Indicator"];
const STANDARD_CATEGORIES: MaterialMasterCategory[] = ["ReferenceStandard", "PrimaryStandard"];
const OTHER_CATEGORIES: MaterialMasterCategory[] = ["Other"];

// Species and strains are kept on the organisms page; this tab only leads there.
function ReferenceOrganismsTab() {
  const { t } = useTranslation("masterData");
  const link = { fontWeight: 600, textTransform: "none", minHeight: { xs: 44, sm: undefined } } as const;
  return (
    <Stack spacing={2} sx={{ alignItems: "flex-start" }}>
      <Typography variant="body2">{t("masterTestingMaterials.organismsNote")}</Typography>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
        <Button component={RouterLink} to="/laboratory-configuration/organisms?tab=strains" variant="contained" sx={link}>
          {t("masterTestingMaterials.strainsButton")}
        </Button>
        <Button component={RouterLink} to="/laboratory-configuration/organisms" variant="outlined" sx={link}>
          {t("masterTestingMaterials.speciesListButton")}
        </Button>
      </Stack>
    </Stack>
  );
}

// Every material the labs receive into stock, defined in one place: the five groups are the existing
// master screens hosted as tabs. The selected tab lives in the URL (?tab=) so the old pages can redirect to it.
export function MasterTestingMaterialsPage() {
  const { t } = useTranslation("masterData");
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab");
  const tab: MasterTestingMaterialsTab = MASTER_TESTING_MATERIALS_TABS.find((tKey) => tKey === requested) ?? "reagents";

  return (
    <Stack spacing={2}>
      <PageHeader
        title={t("masterTestingMaterials.title")}
        subtitle={t("masterTestingMaterials.subtitle")}
      />
      <Tabs
        value={tab}
        onChange={(_, v: MasterTestingMaterialsTab) => setSearchParams({ tab: v }, { replace: true })}
        variant="scrollable"
        scrollButtons="auto"
      >
        {MASTER_TESTING_MATERIALS_TABS.map((tKey) => (
          <Tab key={tKey} value={tKey} label={t(`masterTestingMaterials.tabs.${tKey}`, { defaultValue: TAB_LABELS[tKey] })} />
        ))}
      </Tabs>

      {tab === "reagents" && <MaterialMasterPage categories={REAGENT_CATEGORIES} embedded />}
      {tab === "standards" && (
        <>
          <MaterialMasterPage categories={STANDARD_CATEGORIES} embedded />
          <WorkingStandardCatalogSection />
        </>
      )}
      {tab === "media" && <MediaConfigurationPage embedded />}
      {tab === "organisms" && <ReferenceOrganismsTab />}
      {tab === "other" && <MaterialMasterPage categories={OTHER_CATEGORIES} embedded />}
    </Stack>
  );
}

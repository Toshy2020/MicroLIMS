import type { RefObject } from "react";
import {
  Box,
  FormControl,
  MenuItem,
  Select,
  Skeleton,
  Stack,
  Tab,
  Tabs,
  ToggleButton,
  ToggleButtonGroup
} from "@mui/material";
import { useTranslation } from "../../../../i18n";
import type { PageArea } from "../testMasterArea";
import type { TestStatusTab } from "./testMasterRegisterHelpers";

interface TestMasterTabsProps {
  showAreas: boolean;
  area: PageArea;
  onAreaChange: (next: PageArea) => void;
  statusTab: TestStatusTab;
  counts: Record<TestStatusTab, number>;
  isPhone: boolean;
  loading: boolean;
  hideTabs: boolean;
  tabsRef?: RefObject<HTMLDivElement | null>;
  onStatusChange: (next: TestStatusTab) => void;
}

export function TestMasterTabs({
  showAreas,
  area,
  onAreaChange,
  statusTab,
  counts,
  isPhone,
  loading,
  hideTabs,
  tabsRef,
  onStatusChange
}: TestMasterTabsProps) {
  const { t } = useTranslation("masterData");
  const statusItems: { value: TestStatusTab; label: string; count: number }[] = [
    { value: "all", label: t("testMastersRegister.tabs.all"), count: counts.all },
    { value: "active", label: t("testMastersRegister.tabs.active"), count: counts.active },
    { value: "frozen", label: t("testMastersRegister.tabs.frozen"), count: counts.frozen }
  ];

  return (
    <Stack spacing={1.5}>
      {showAreas && (
        <Box sx={{ borderBottom: 1, borderColor: "divider" }}>
          <Tabs
            value={area}
            onChange={(_, next: PageArea) => onAreaChange(next)}
            aria-label={t("testMastersRegister.areaTabsAria")}
          >
            <Tab
              value="fp"
              label={t("testMastersRegister.areaFp")}
              sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}
            />
            <Tab
              value="rmpm"
              label={t("testMastersRegister.areaRmPm")}
              sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}
            />
          </Tabs>
        </Box>
      )}
      {!hideTabs && (
        loading ? (
          <Skeleton variant="rounded" height={38} sx={{ maxWidth: 360 }} />
        ) : isPhone ? (
          <FormControl ref={tabsRef} fullWidth size="small">
            <Select<TestStatusTab>
              value={statusTab}
              onChange={(e) => onStatusChange(e.target.value as TestStatusTab)}
              inputProps={{ "aria-label": t("testMastersRegister.statusSelectLabel") }}
              renderValue={(val) => {
                const match = statusItems.find((item) => item.value === val) ?? statusItems[0];
                return t("testMastersRegister.statusSelectValue", { label: match.label, count: match.count });
              }}
              sx={{ minHeight: 44 }}
            >
              {statusItems.map((item) => (
                <MenuItem key={item.value} value={item.value} sx={{ minHeight: 44 }}>
                  {item.label} ({item.count})
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        ) : (
          <Box sx={{ overflowX: "auto", maxWidth: "100%" }}>
            <ToggleButtonGroup
              ref={tabsRef}
              size="small"
              exclusive
              value={statusTab}
              aria-label={t("testMastersRegister.statusFilterAria")}
              onChange={(_, next: TestStatusTab | null) => {
                if (next) onStatusChange(next);
              }}
              sx={{
                bgcolor: "background.paper",
                "& .MuiToggleButton-root.Mui-selected": { fontWeight: 700, color: "primary.main" }
              }}
            >
              {statusItems.map((item) => (
                <ToggleButton key={item.value} value={item.value} sx={{ textTransform: "none", whiteSpace: "nowrap", px: 1.75 }}>
                  {item.label}{" "}
                  <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>
                    {item.count}
                  </Box>
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
        )
      )}
    </Stack>
  );
}
